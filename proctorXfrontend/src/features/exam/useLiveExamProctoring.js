import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Client from "../../shared/api/Client";
import { clearExamSecurityStorage } from "../proctoring/ProctoringOverlay";
import { releaseGlobalActiveExamLock } from "./ActiveExamGuard";

/**
 * Shared live-exam proctoring & session lifecycle hook used by both MCQ (StartExam)
 * and Coding (CodingExam) live assessments so both share identical hold, messaging,
 * offline-redirect, tab-token validation, 3-strike sync, and termination=auto-submit behavior.
 */
export default function useLiveExamProctoring({
  exam,
  examId,
  isVirtual = false,
  onBeforeOfflineExit = null,
  onClearExamCache = null
}) {
  const navigate = useNavigate();

  const [tabToken, setTabTokenState] = useState(null);
  const tabTokenRef = useRef(null);
  const [strikeCount, setStrikeCount] = useState(0);
  const [disconnectCount, setDisconnectCount] = useState(0);
  const [maxDisconnects, setMaxDisconnects] = useState(3);
  const [remainingSeconds, setRemainingSeconds] = useState(null);

  const [coordinatorHold, setCoordinatorHold] = useState(false);
  const [holdMessage, setHoldMessage] = useState("");
  const [coordinatorMessage, setCoordinatorMessage] = useState(null);
  const [terminatedInfo, setTerminatedInfo] = useState(null);
  const [sessionReplaced, setSessionReplaced] = useState(false);

  const terminatedRef = useRef(false);
  const offlineRedirectedRef = useRef(false);
  const consecutiveNetErrorsRef = useRef(0);
  const onBeforeOfflineExitRef = useRef(onBeforeOfflineExit);
  const onClearExamCacheRef = useRef(onClearExamCache);

  useEffect(() => {
    onBeforeOfflineExitRef.current = onBeforeOfflineExit;
    onClearExamCacheRef.current = onClearExamCache;
  }, [onBeforeOfflineExit, onClearExamCache]);

  const setTabToken = useCallback((token) => {
    tabTokenRef.current = token || null;
    setTabTokenState(token || null);
  }, []);

  const getTabHeaders = useCallback(() => {
    return tabTokenRef.current ? { "X-Exam-Tab-Token": tabTokenRef.current } : {};
  }, []);

  const cleanupAndExitFullscreen = useCallback(async (id) => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (err) {
        console.warn("Fullscreen exit notice:", err);
      }
    }
    if (id != null) {
      clearExamSecurityStorage(id);
    }
    if (onClearExamCacheRef.current) {
      try {
        onClearExamCacheRef.current();
      } catch (err) {
        console.warn("Cache clear notice:", err);
      }
    }
    releaseGlobalActiveExamLock();
  }, []);

  const finalizeAsTerminated = useCallback(
    async ({ reason, score = null, totalMarks = null }) => {
      if (terminatedRef.current) return;
      terminatedRef.current = true;
      const targetId = exam?.id || examId;
      await cleanupAndExitFullscreen(targetId);
      setCoordinatorHold(false);
      setTerminatedInfo({
        reason: reason || "Exam Terminated & Auto-Submitted due to proctoring policy enforcement.",
        score,
        totalMarks: totalMarks ?? exam?.totalMarks ?? null
      });
    },
    [cleanupAndExitFullscreen, exam, examId]
  );

  const pushOfflineToDashboard = useCallback(async () => {
    if (isVirtual || terminatedRef.current || offlineRedirectedRef.current) return;
    offlineRedirectedRef.current = true;

    if (onBeforeOfflineExitRef.current) {
      try {
        onBeforeOfflineExitRef.current();
      } catch (err) {
        console.warn("Offline draft save notice:", err);
      }
    }
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch (err) {
        console.warn("Fullscreen exit notice:", err);
      }
    }
    releaseGlobalActiveExamLock();

    const id = exam?.id || examId;
    const titleParam = encodeURIComponent(exam?.title || "Live Examination");
    navigate(
      `/dashboard?offline=true&examId=${id}&title=${titleParam}&disconnects=${disconnectCount}&maxDisconnects=${maxDisconnects}`
    );
  }, [disconnectCount, exam, examId, isVirtual, maxDisconnects, navigate]);

  // 1. Browser Offline Monitor (pushes student safely to Dashboard with saved progress)
  useEffect(() => {
    if (!exam || isVirtual) return;

    const handleOffline = () => {
      pushOfflineToDashboard();
    };

    if (!navigator.onLine) {
      handleOffline();
    }

    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("offline", handleOffline);
    };
  }, [exam, isVirtual, pushOfflineToDashboard]);

  // 2. Anti-Cheat Copy / Paste / Context Menu Restriction
  useEffect(() => {
    if (!exam || isVirtual) return;

    function logEvent(event) {
      Client.post(`/student/exams/${exam.id}/malpractice`, null, {
        params: { event }
      }).catch(() => {});
    }

    const onCopy = (e) => {
      e.preventDefault();
      logEvent("COPY");
    };
    const onPaste = (e) => {
      e.preventDefault();
      logEvent("PASTE");
    };
    const onContextMenu = (e) => {
      e.preventDefault();
      logEvent("RIGHT_CLICK");
    };

    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("contextmenu", onContextMenu);

    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onContextMenu);
    };
  }, [exam, isVirtual]);

  // 3. Unified 5-Second Heartbeat Poller (Hold, Warning Message, Termination, Multi-Tab, Offline)
  useEffect(() => {
    if (!exam || isVirtual || terminatedInfo || sessionReplaced) return;

    const sendHeartbeat = () => {
      if (terminatedRef.current || offlineRedirectedRef.current) return;
      if (!navigator.onLine) {
        pushOfflineToDashboard();
        return;
      }

      Client.post(`/student/exams/${exam.id}/heartbeat`, null, {
        headers: getTabHeaders()
      })
        .then((res) => {
          consecutiveNetErrorsRef.current = 0;
          const data = res.data || {};

          if (typeof data.remainingSeconds === "number") {
            setRemainingSeconds(data.remainingSeconds);
          }
          if (typeof data.strikeCount === "number") {
            setStrikeCount((prev) => Math.max(prev, data.strikeCount));
          }
          if (typeof data.disconnectCount === "number") {
            setDisconnectCount(data.disconnectCount);
          }

          if (data.status === "HOLD") {
            setCoordinatorHold(true);
            setHoldMessage(data.message || "Your examination has been placed on hold by the coordinator.");
            return;
          }

          if (coordinatorHold) {
            setCoordinatorHold(false);
            setHoldMessage("");
          }

          if (data.warning || res.headers["x-exam-warning"]) {
            const rawMsg = data.warning || data.message;
            const safeMsg = typeof rawMsg === "string" ? rawMsg : "Warning issued by exam coordinator.";
            setCoordinatorMessage(safeMsg);
          }
        })
        .catch(async (error) => {
          if (!error.response || error.isOffline) {
            consecutiveNetErrorsRef.current += 1;
            if (!navigator.onLine || consecutiveNetErrorsRef.current >= 2) {
              pushOfflineToDashboard();
            }
            return;
          }

          consecutiveNetErrorsRef.current = 0;
          const payload = error.response?.data;
          const code = typeof payload === "string" ? payload : payload?.code;

          if (code === "SESSION_ACTIVE_IN_OTHER_TAB") {
            releaseGlobalActiveExamLock();
            setSessionReplaced(true);
          } else if (code === "SESSION_WAITING") {
            setCoordinatorHold(true);
            setHoldMessage(payload?.message || "Your examination has been placed on hold by the coordinator.");
          } else if (code === "EXAM_TERMINATED_BY_COORDINATOR" || code === "SESSION_TERMINATED") {
            await finalizeAsTerminated({
              reason: payload?.message || "Your exam was terminated and auto-submitted by the coordinator.",
              score: payload?.score ?? null,
              totalMarks: payload?.totalMarks ?? exam?.totalMarks ?? null
            });
          } else if (code === "EXAM_TIME_OVER_SUBMITTED") {
            await finalizeAsTerminated({
              reason: "Examination time ended. Your saved progress has been automatically submitted.",
              score: payload?.score ?? null,
              totalMarks: exam?.totalMarks ?? null
            });
          } else if (code === "EXAM_INACTIVE_SUBMITTED") {
            await finalizeAsTerminated({
              reason: "Your session exceeded the 10-minute inactivity limit. Your saved progress has been automatically submitted.",
              score: payload?.score ?? null,
              totalMarks: exam?.totalMarks ?? null
            });
          } else if (error.response?.status === 403) {
            await finalizeAsTerminated({
              reason: "Your examination session was closed by the institution administrator.",
              score: null,
              totalMarks: exam?.totalMarks ?? null
            });
          }
        });
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 5000);
    return () => clearInterval(interval);
  }, [
    coordinatorHold,
    exam,
    finalizeAsTerminated,
    getTabHeaders,
    isVirtual,
    pushOfflineToDashboard,
    sessionReplaced,
    terminatedInfo
  ]);

  const syncFromStartResponse = useCallback(
    (data) => {
      if (!data) return;
      if (typeof data.remainingSeconds === "number") {
        setRemainingSeconds(data.remainingSeconds);
      }
      if (typeof data.strikeCount === "number") {
        setStrikeCount(data.strikeCount);
      }
      if (typeof data.disconnectCount === "number") {
        setDisconnectCount(data.disconnectCount);
      }
      if (typeof data.maxDisconnects === "number") {
        setMaxDisconnects(data.maxDisconnects);
      }
      if (data.tabToken) {
        setTabToken(data.tabToken);
      }
    },
    [setTabToken]
  );

  return {
    tabToken,
    getTabHeaders,
    strikeCount,
    setStrikeCount,
    disconnectCount,
    maxDisconnects,
    remainingSeconds,
    setRemainingSeconds,
    coordinatorHold,
    holdMessage,
    coordinatorMessage,
    setCoordinatorMessage,
    terminatedInfo,
    sessionReplaced,
    syncFromStartResponse,
    finalizeAsTerminated,
    cleanupAndExitFullscreen
  };
}
