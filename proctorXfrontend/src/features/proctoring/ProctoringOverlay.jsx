import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import Client from "../../shared/api/Client";
import useYoloDetector from "./useYoloDetector";
import useFaceVerifier from "./useFaceVerifier";
import { COCO_CELL_PHONE, COCO_PERSON } from "./yoloUtils";
import "./proctoring.css";

const isAdaptiveExamId = (id) => String(id ?? "").startsWith("adaptive_");

export default function ProctoringOverlay({
  examId,
  onTerminate,
  onViolation,
  paused = false,
  isVirtual = false,
  initialStrikes = 0,
  tabToken = null,
  getLatestSubmissionData = null,
  onStrikeUpdate = null
}) {
  const navigate = useNavigate();
  const auth = useSelector((state) => state.auth);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const multiplePersonCount = useRef(0);
  const phoneCount = useRef(0);
  const fullscreenExitCount = useRef(0);
  const tabSwitchCount = useRef(0);
  const noPersonCount = useRef(0);
  const faceMismatchCount = useRef(0);
  const consecutiveMismatches = useRef(0);
  const sent = useRef({ camera: false });
  const terminatedRef = useRef(false);

  const examIdRef = useRef(examId);
  examIdRef.current = examId;
  const onViolationRef = useRef(onViolation);
  onViolationRef.current = onViolation;
  const onTerminateRef = useRef(onTerminate);
  onTerminateRef.current = onTerminate;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const isVirtualRef = useRef(isVirtual);
  isVirtualRef.current = isVirtual;
  const tabTokenRef = useRef(tabToken);
  tabTokenRef.current = tabToken;
  const getLatestSubmissionDataRef = useRef(getLatestSubmissionData);
  getLatestSubmissionDataRef.current = getLatestSubmissionData;
  const onStrikeUpdateRef = useRef(onStrikeUpdate);
  onStrikeUpdateRef.current = onStrikeUpdate;
  const lastLeaveStrikeAtRef = useRef(0);
  const recoveringCameraRef = useRef(false);
  const tabAwayRef = useRef(false);
  const fsAwayRef = useRef(false);

  const [status, setStatus] = useState("Initializing camera stream...");

  // Duplicate tab detection & lock - uses sessionStorage to survive page reloads in the same tab
  const [duplicateTabDetected, setDuplicateTabDetected] = useState(false);
  const duplicateTabDetectedRef = useRef(false);
  const getTabId = () => {
    try {
      const stored = sessionStorage.getItem(`proctorx_tab_id_${examId}`);
      if (stored) return stored;
      const created = `tab_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      sessionStorage.setItem(`proctorx_tab_id_${examId}`, created);
      return created;
    } catch {
      return `tab_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }
  };
  const tabIdRef = useRef(getTabId());

  // Persistent strike count (Adaptive uses localStorage; Live exams sync with server)
  const [totalStrikes, setTotalStrikes] = useState(() => {
    if (!isAdaptiveExamId(examId)) {
      return Number(initialStrikes || 0);
    }
    try {
      return parseInt(localStorage.getItem(`proctorx_strikes_${examId}`) || "0", 10);
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    if (!isAdaptiveExamId(examId) && !isVirtual && typeof initialStrikes === "number") {
      setTotalStrikes((prev) => Math.max(prev, initialStrikes));
    }
  }, [examId, isVirtual, initialStrikes]);

  const [isTerminated, setIsTerminated] = useState(false);
  const isTerminatedRef = useRef(false);
  const consecutiveNormalPeopleRef = useRef(0);
  const consecutiveMatchesRef = useRef(0);
  const yoloTimerRef = useRef(null);
  const faceTimerRef = useRef(null);
  const fsPollerRef = useRef(null);

  // Violation & Countdown States
  const [fullscreenViolation, setFullscreenViolation] = useState(false);
  const [fullscreenSecondsLeft, setFullscreenSecondsLeft] = useState(60);

  const [tabSwitchViolation, setTabSwitchViolation] = useState(false);
  const [tabSwitchSecondsLeft, setTabSwitchSecondsLeft] = useState(30);

  const [multiplePersonViolation, setMultiplePersonViolation] = useState(false);
  const [multiplePersonSecondsLeft, setMultiplePersonSecondsLeft] = useState(15);

  const [phoneViolation, setPhoneViolation] = useState(false);
  const [phoneSecondsLeft, setPhoneSecondsLeft] = useState(10);

  const [noPersonViolation, setNoPersonViolation] = useState(false);
  const [noPersonSecondsLeft, setNoPersonSecondsLeft] = useState(60);

  const [faceMismatchViolation, setFaceMismatchViolation] = useState(false);
  const [faceMismatchSecondsLeft, setFaceMismatchSecondsLeft] = useState(15);

  const [biometricScore, setBiometricScore] = useState(null);
  const [yoloTelemetry, setYoloTelemetry] = useState({ message: "Initializing...", isWarning: false });
  const [faceTelemetry, setFaceTelemetry] = useState({ message: "Calibrating...", score: null, isMismatch: false, isWarning: false });

  // Draggable floating window coordinates
  const [position, setPosition] = useState({
    x: Math.max(16, (typeof window !== "undefined" ? window.innerWidth : 1200) - 220),
    y: Math.max(16, (typeof window !== "undefined" ? window.innerHeight : 800) - 190)
  });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, posX: 0, posY: 0 });

  const handleDragStart = (e) => {
    const clientX = e.clientX ?? (e.touches && e.touches[0].clientX);
    const clientY = e.clientY ?? (e.touches && e.touches[0].clientY);
    if (clientX == null || clientY == null) return;

    setIsDragging(true);
    dragStartRef.current = {
      mouseX: clientX,
      mouseY: clientY,
      posX: position.x,
      posY: position.y
    };
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleDragMove = (e) => {
      const clientX = e.clientX ?? (e.touches && e.touches[0].clientX);
      const clientY = e.clientY ?? (e.touches && e.touches[0].clientY);
      if (clientX == null || clientY == null) return;

      const deltaX = clientX - dragStartRef.current.mouseX;
      const deltaY = clientY - dragStartRef.current.mouseY;

      const newX = Math.max(10, Math.min(window.innerWidth - 210, dragStartRef.current.posX + deltaX));
      const newY = Math.max(10, Math.min(window.innerHeight - 180, dragStartRef.current.posY + deltaY));

      setPosition({ x: newX, y: newY });
    };

    const handleDragEnd = () => {
      setIsDragging(false);
    };

    window.addEventListener("mousemove", handleDragMove);
    window.addEventListener("mouseup", handleDragEnd);
    window.addEventListener("touchmove", handleDragMove);
    window.addEventListener("touchend", handleDragEnd);

    return () => {
      window.removeEventListener("mousemove", handleDragMove);
      window.removeEventListener("mouseup", handleDragEnd);
      window.removeEventListener("touchmove", handleDragMove);
      window.removeEventListener("touchend", handleDragEnd);
    };
  }, [isDragging]);

  const { detect, loadModel, loading, error } = useYoloDetector();
  const { verifyLiveFace, getEnrolledEmbedding } = useFaceVerifier();
  const authoritativeEmbeddingRef = useRef(null);

  // Stable logEvent function using refs
  const logEvent = useCallback((event, count = 1) => {
    try {
      if (onViolationRef.current) onViolationRef.current(event, count);
      const currentId = examIdRef.current;
      if (currentId != null && !isAdaptiveExamId(currentId) && !isVirtualRef.current) {
        Client.post(`/student/exams/${currentId}/malpractice`, null, {
          params: { event, count }
        }).catch(() => {});
      }
    } catch (err) {
      console.warn("logEvent notice:", err);
    }
  }, []);

  const lastTabEventRef = useRef(0);

  const getStrikesKey = useCallback(() => `proctorx_strikes_${examIdRef.current || "current"}`, []);

  // Stop all camera media tracks thoroughly
  const stopAllMediaTracks = useCallback(() => {
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          track.stop();
          track.enabled = false;
        });
        streamRef.current = null;
      }
      if (videoRef.current) {
        if (videoRef.current.srcObject) {
          const s = videoRef.current.srcObject;
          if (s.getTracks) {
            s.getTracks().forEach((t) => {
              t.stop();
              t.enabled = false;
            });
          }
          videoRef.current.srcObject = null;
        }
      }
    } catch (e) {
      console.warn("Track stop error:", e);
    }
  }, []);

  // Stable terminateExam function using refs
  const terminateExam = useCallback(async (reason, preTerminatedData = null) => {
    if (terminatedRef.current || isTerminatedRef.current) return;
    terminatedRef.current = true;
    isTerminatedRef.current = true;
    setIsTerminated(true);

    // Stop media tracks immediately
    stopAllMediaTracks();

    // Clear all recurring timers immediately
    if (yoloTimerRef.current) clearTimeout(yoloTimerRef.current);
    if (faceTimerRef.current) clearTimeout(faceTimerRef.current);
    if (fsPollerRef.current) clearInterval(fsPollerRef.current);

    fullscreenDeadlineRef.current = null;
    tabSwitchDeadlineRef.current = null;
    multiplePersonDeadlineRef.current = null;
    phoneDeadlineRef.current = null;
    noPersonDeadlineRef.current = null;
    faceMismatchDeadlineRef.current = null;

    const currentId = examIdRef.current;
    const adaptiveMode = isAdaptiveExamId(currentId);

    if (currentId != null) {
      try {
        if (adaptiveMode) {
          localStorage.setItem(`proctorx_exam_finalized_${currentId}`, "FINALIZED");
        }
        localStorage.removeItem(`proctorx_active_tab_${currentId}`);
      } catch {}
    }

    let serverTerminationData = preTerminatedData;
    if (!serverTerminationData && currentId != null && !adaptiveMode && !isVirtualRef.current) {
      try {
        const latestPayload = getLatestSubmissionDataRef.current ? getLatestSubmissionDataRef.current() : {};
        const headers = tabTokenRef.current ? { "X-Exam-Tab-Token": tabTokenRef.current } : {};
        const res = await Client.post(
          `/student/exams/${currentId}/halt`,
          { reason, ...(latestPayload || {}) },
          { params: { reason }, headers }
        );
        serverTerminationData = res.data;
      } catch (err) {
        console.warn("Halt request notice:", err);
      }
    }

    if (onTerminateRef.current) {
      onTerminateRef.current(reason, serverTerminationData);
    } else {
      navigate(adaptiveMode ? "/adaptive-coach" : "/results");
    }
  }, [navigate, stopAllMediaTracks]);

  // Persistent 3-strike handler (Adaptive uses localStorage; Live exams persist atomically on backend)
  const recordStrike = useCallback(async (eventType) => {
    if (terminatedRef.current || isTerminatedRef.current || pausedRef.current) return;

    const currentId = examIdRef.current;
    const adaptiveMode = isAdaptiveExamId(currentId);

    if (adaptiveMode) {
      let current = 0;
      try {
        current = parseInt(localStorage.getItem(getStrikesKey()) || "0", 10);
      } catch {}
      const nextStrikes = current + 1;
      try {
        localStorage.setItem(getStrikesKey(), String(nextStrikes));
      } catch {}
      setTotalStrikes(nextStrikes);
      logEvent(eventType, nextStrikes);

      if (nextStrikes >= 3) {
        terminateExam(`Exam Terminated: Security violations limit reached (3 strikes recorded for ${eventType.replace(/_/g, " ")}).`);
      }
      return;
    }

    if (isVirtualRef.current || currentId == null) {
      setTotalStrikes((prev) => {
        const next = prev + 1;
        if (onStrikeUpdateRef.current) onStrikeUpdateRef.current(next);
        if (next >= 3) {
          terminateExam(`Virtual Contest Concluded: Security violations limit reached (3 strikes recorded for ${eventType.replace(/_/g, " ")}).`);
        }
        return next;
      });
      return;
    }

    const reasonText = `Exam Terminated & Auto-Submitted: Security violations limit reached (3 strikes recorded for ${eventType.replace(/_/g, " ")}).`;

    setTotalStrikes((prev) => {
      const optimistic = Math.min(3, prev + 1);
      if (onStrikeUpdateRef.current) onStrikeUpdateRef.current(optimistic);
      return optimistic;
    });

    try {
      const latestPayload = getLatestSubmissionDataRef.current ? getLatestSubmissionDataRef.current() : {};
      const headers = tabTokenRef.current ? { "X-Exam-Tab-Token": tabTokenRef.current } : {};
      const res = await Client.post(
        `/student/exams/${currentId}/strike`,
        {
          event: eventType,
          reason: reasonText,
          ...(latestPayload || {})
        },
        { headers }
      );
      const data = res.data || {};
      if (typeof data.strikeCount === "number") {
        setTotalStrikes(data.strikeCount);
        if (onStrikeUpdateRef.current) onStrikeUpdateRef.current(data.strikeCount);
      }
      if (data.terminated) {
        terminateExam(data.reason || reasonText, data);
      }
    } catch (err) {
      if (err?.response?.data === "SESSION_ACTIVE_IN_OTHER_TAB") {
        duplicateTabDetectedRef.current = true;
        setDuplicateTabDetected(true);
        stopAllMediaTracks();
      } else {
        console.warn("Server strike record notice:", err);
      }
    }
  }, [getStrikesKey, logEvent, stopAllMediaTracks, terminateExam]);

  // Multi-Tab Single-Session Lock via LocalStorage Heartbeat & BroadcastChannel
  useEffect(() => {
    const currentExamId = examIdRef.current;
    if (!currentExamId || typeof window === "undefined") return;

    // 1. Check if adaptive exam is already finalized / terminated
    if (isAdaptiveExamId(currentExamId)) {
      try {
        const finalized = localStorage.getItem(`proctorx_exam_finalized_${currentExamId}`);
        if (finalized) {
          duplicateTabDetectedRef.current = true;
          setDuplicateTabDetected(true);
          return;
        }
      } catch {}
    }

    // 2. Check active tab heartbeat in localStorage
    const lockKey = `proctorx_active_tab_${currentExamId}`;
    try {
      const rawLock = localStorage.getItem(lockKey);
      if (rawLock) {
        const lock = JSON.parse(rawLock);
        if (lock && lock.tabId !== tabIdRef.current && Date.now() - (lock.lastPing || 0) < 3500) {
          duplicateTabDetectedRef.current = true;
          setDuplicateTabDetected(true);
          return;
        }
      }
      localStorage.setItem(lockKey, JSON.stringify({ tabId: tabIdRef.current, lastPing: Date.now() }));
    } catch {}

    // 3. Heartbeat keeping active tab lease fresh
    const heartbeatTimer = setInterval(() => {
      if (duplicateTabDetectedRef.current || terminatedRef.current) return;
      try {
        localStorage.setItem(lockKey, JSON.stringify({ tabId: tabIdRef.current, lastPing: Date.now() }));
      } catch {}
    }, 1000);

    // 4. BroadcastChannel instant duplicate notification
    let channel = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(`proctorx_exam_lock_${currentExamId}`);
        channel.postMessage({ type: "CHECK_TAB", tabId: tabIdRef.current, examId: currentExamId });

        channel.onmessage = (event) => {
          const data = event.data;
          if (!data || data.examId !== currentExamId) return;

          if (data.type === "CHECK_TAB" && data.tabId !== tabIdRef.current) {
            channel.postMessage({ type: "TAB_ACTIVE", tabId: tabIdRef.current, examId: currentExamId });
          } else if (data.type === "TAB_ACTIVE" && data.tabId !== tabIdRef.current) {
            duplicateTabDetectedRef.current = true;
            setDuplicateTabDetected(true);
            streamRef.current?.getTracks().forEach((track) => track.stop());
            logEvent("DUPLICATE_TAB_BLOCKED", 1);
          }
        };
      } catch (e) {
        console.warn("BroadcastChannel notice:", e);
      }
    }

    return () => {
      clearInterval(heartbeatTimer);
      channel?.close();
      try {
        const rawLock = localStorage.getItem(lockKey);
        if (rawLock) {
          const lock = JSON.parse(rawLock);
          if (lock && lock.tabId === tabIdRef.current) {
            localStorage.removeItem(lockKey);
          }
        }
      } catch {}
    };
  }, [examId, logEvent]);

  const noPersonViolationRef = useRef(false);
  const multiplePersonViolationRef = useRef(false);
  const phoneViolationRef = useRef(false);
  const faceMismatchViolationRef = useRef(false);
  const biometricScoreRef = useRef(98);

  const fullscreenDeadlineRef = useRef(null);
  const tabSwitchDeadlineRef = useRef(null);
  const multiplePersonDeadlineRef = useRef(null);
  const phoneDeadlineRef = useRef(null);
  const noPersonDeadlineRef = useRef(null);
  const faceMismatchDeadlineRef = useRef(null);

  // 1. Fullscreen Violation Countdown (60s) - Wall-clock based
  useEffect(() => {
    if (!fullscreenViolation || paused) {
      fullscreenDeadlineRef.current = null;
      if (!fullscreenViolation) setFullscreenSecondsLeft(60);
      return;
    }

    if (!fullscreenDeadlineRef.current) {
      fullscreenDeadlineRef.current = Date.now() + 60000;
    }

    const interval = setInterval(() => {
      if (!fullscreenDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((fullscreenDeadlineRef.current - Date.now()) / 1000));
      setFullscreenSecondsLeft(left);
      if (left <= 0) {
        fullscreenDeadlineRef.current = null;
        clearInterval(interval);
        terminateExam("Exam Terminated: Fullscreen mode was not re-entered within 60 seconds.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [fullscreenViolation, paused, terminateExam]);

  // 2. Tab Switch / Window Blur Countdown (30s) - Wall-clock based
  useEffect(() => {
    if (!tabSwitchViolation || paused) {
      tabSwitchDeadlineRef.current = null;
      if (!tabSwitchViolation) setTabSwitchSecondsLeft(30);
      return;
    }

    if (!tabSwitchDeadlineRef.current) {
      tabSwitchDeadlineRef.current = Date.now() + 30000;
    }

    const interval = setInterval(() => {
      if (!tabSwitchDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((tabSwitchDeadlineRef.current - Date.now()) / 1000));
      setTabSwitchSecondsLeft(left);
      if (left <= 0) {
        tabSwitchDeadlineRef.current = null;
        clearInterval(interval);
        terminateExam("Exam Terminated: Tab switch / browser window defocus active for over 30 seconds.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [tabSwitchViolation, paused, terminateExam]);

  // 3. Multi-Person Detected Countdown (15s) - Wall-clock based
  useEffect(() => {
    if (!multiplePersonViolation || paused) {
      multiplePersonDeadlineRef.current = null;
      if (!multiplePersonViolation) setMultiplePersonSecondsLeft(15);
      return;
    }

    if (!multiplePersonDeadlineRef.current) {
      multiplePersonDeadlineRef.current = Date.now() + 15000;
    }

    const interval = setInterval(() => {
      if (!multiplePersonDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((multiplePersonDeadlineRef.current - Date.now()) / 1000));
      setMultiplePersonSecondsLeft(left);
      if (left <= 0) {
        multiplePersonDeadlineRef.current = null;
        clearInterval(interval);
        logEvent("MULTIPLE_PERSON", 15);
        terminateExam("Exam Terminated: Multiple people detected in front of the webcam for over 15 seconds. Unauthorized collaboration violation.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [multiplePersonViolation, paused, logEvent, terminateExam]);

  // 4. Mobile Phone Detected Countdown (10s) - Wall-clock based
  useEffect(() => {
    if (!phoneViolation || paused) {
      phoneDeadlineRef.current = null;
      if (!phoneViolation) setPhoneSecondsLeft(10);
      return;
    }

    if (!phoneDeadlineRef.current) {
      phoneDeadlineRef.current = Date.now() + 10000;
    }

    const interval = setInterval(() => {
      if (!phoneDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((phoneDeadlineRef.current - Date.now()) / 1000));
      setPhoneSecondsLeft(left);
      if (left <= 0) {
        phoneDeadlineRef.current = null;
        clearInterval(interval);
        logEvent("MOBILE_PHONE", 10);
        terminateExam("Exam Terminated: Mobile phone detected in camera view for over 10 seconds. Electronic device prohibited.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [phoneViolation, paused, logEvent, terminateExam]);

  // 5. No Person Detected Countdown (60s) - Wall-clock based
  useEffect(() => {
    if (!noPersonViolation || paused) {
      noPersonDeadlineRef.current = null;
      if (!noPersonViolation) setNoPersonSecondsLeft(60);
      return;
    }

    if (!noPersonDeadlineRef.current) {
      noPersonDeadlineRef.current = Date.now() + 60000;
    }

    const interval = setInterval(() => {
      if (!noPersonDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((noPersonDeadlineRef.current - Date.now()) / 1000));
      setNoPersonSecondsLeft(left);
      if (left <= 0) {
        noPersonDeadlineRef.current = null;
        clearInterval(interval);
        logEvent("NO_PERSON", 60);
        terminateExam("Exam Terminated: No candidate was detected in front of the webcam for over 1 minute.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [noPersonViolation, paused, logEvent, terminateExam]);

  // 6. Face Mismatch / Unrecognized Countdown (15s) - Wall-clock based
  useEffect(() => {
    if (!faceMismatchViolation || paused) {
      faceMismatchDeadlineRef.current = null;
      if (!faceMismatchViolation) setFaceMismatchSecondsLeft(15);
      return;
    }

    if (!faceMismatchDeadlineRef.current) {
      faceMismatchDeadlineRef.current = Date.now() + 15000;
    }

    const interval = setInterval(() => {
      if (!faceMismatchDeadlineRef.current || pausedRef.current) return;
      const left = Math.max(0, Math.ceil((faceMismatchDeadlineRef.current - Date.now()) / 1000));
      setFaceMismatchSecondsLeft(left);
      if (left <= 0) {
        faceMismatchDeadlineRef.current = null;
        clearInterval(interval);
        faceMismatchCount.current += 1;
        logEvent("FACE_MISMATCH", faceMismatchCount.current);
        terminateExam("Exam Terminated: Continuous face biometric mismatch or unrecognized face detected for over 15 seconds. Proxy candidate identified.");
      }
    }, 500);

    return () => clearInterval(interval);
  }, [faceMismatchViolation, paused, logEvent, terminateExam]);

  // Pre-load Authoritative Biometric Identity Reference for this exam session
  useEffect(() => {
    async function loadBiometricRef() {
      const currentExamId = examIdRef.current;
      if (currentExamId != null && !isAdaptiveExamId(currentExamId)) {
        try {
          const res = await Client.get(`/student/exams/${currentExamId}/biometric-reference`);
          if (res.data?.faceEmbedding) {
            const vec = typeof res.data.faceEmbedding === "string" ? JSON.parse(res.data.faceEmbedding) : res.data.faceEmbedding;
            authoritativeEmbeddingRef.current = vec;
            sessionStorage.setItem(`proctorx_face_ref_${currentExamId}`, JSON.stringify(vec));
            return;
          }
        } catch {}
      }

      if (auth?.faceEmbedding) {
        try {
          const vec = typeof auth.faceEmbedding === "string" ? JSON.parse(auth.faceEmbedding) : auth.faceEmbedding;
          authoritativeEmbeddingRef.current = vec;
          if (currentExamId) {
            sessionStorage.setItem(`proctorx_face_ref_${currentExamId}`, JSON.stringify(vec));
          }
          return;
        } catch {}
      }

      const sessionRef = sessionStorage.getItem(`proctorx_face_ref_${currentExamId}`) || sessionStorage.getItem("proctorx_user_face_ref");
      if (sessionRef) {
        try {
          authoritativeEmbeddingRef.current = JSON.parse(sessionRef);
        } catch {}
      }
    }
    loadBiometricRef();
  }, [examId, auth]);

  const detectRef = useRef(detect);
  detectRef.current = detect;
  const loadModelRef = useRef(loadModel);
  loadModelRef.current = loadModel;
  const verifyLiveFaceRef = useRef(verifyLiveFace);
  verifyLiveFaceRef.current = verifyLiveFace;
  const getEnrolledEmbeddingRef = useRef(getEnrolledEmbedding);
  getEnrolledEmbeddingRef.current = getEnrolledEmbedding;
  const authRef = useRef(auth);
  authRef.current = auth;
  const logEventRef = useRef(logEvent);
  logEventRef.current = logEvent;
  const terminateExamRef = useRef(terminateExam);
  terminateExamRef.current = terminateExam;
  const recordStrikeRef = useRef(recordStrike);
  recordStrikeRef.current = recordStrike;

  // Camera, YOLO & Biometric Face Inference Loop (Runs ONCE on mount)
  useEffect(() => {
    let cancelled = false;

    async function attachStreamWithWatchdog() {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } },
        audio: false
      });
      if (cancelled || isTerminatedRef.current || terminatedRef.current) {
        stream.getTracks().forEach((track) => {
          track.stop();
          track.enabled = false;
        });
        return null;
      }
      streamRef.current = stream;
      stream.getVideoTracks().forEach((track) => {
        track.onended = () => {
          if (!cancelled && !isTerminatedRef.current && !terminatedRef.current) {
            recoverCameraStream();
          }
        };
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      return stream;
    }

    async function recoverCameraStream() {
      if (recoveringCameraRef.current || cancelled || isTerminatedRef.current || terminatedRef.current) return;
      recoveringCameraRef.current = true;
      try {
        stopAllMediaTracks();
        const recovered = await attachStreamWithWatchdog();
        if (recovered) {
          setStatus("AI Proctor Active · Recovered");
        }
      } catch (err) {
        console.warn("Camera recovery notice:", err);
      } finally {
        recoveringCameraRef.current = false;
      }
    }

    async function ensureVideoAlive() {
      if (cancelled || isTerminatedRef.current || terminatedRef.current) return false;
      const tracks = streamRef.current ? streamRef.current.getVideoTracks() : [];
      const hasLiveTrack = tracks.some((t) => t.readyState === "live" && t.enabled);
      if (!hasLiveTrack) {
        await recoverCameraStream();
        return false;
      }
      if (videoRef.current && videoRef.current.paused) {
        await videoRef.current.play().catch(() => {});
      }
      return Boolean(videoRef.current && videoRef.current.readyState >= 2);
    }

    async function startCameraAndModel() {
      try {
        if (isTerminatedRef.current || terminatedRef.current) return;
        const stream = await attachStreamWithWatchdog();
        if (!stream) return;

        const modelReady = await loadModelRef.current();
        if (!modelReady || cancelled || isTerminatedRef.current || terminatedRef.current) return;
        setStatus("AI Proctor Active · Verified");
        setYoloTelemetry({ message: "● 1 Candidate Active", isWarning: false });

        // 1. YOLO Object Inference Loop (~every 1.8s)
        const processYoloFrame = async () => {
          if (cancelled || terminatedRef.current || isTerminatedRef.current) return;
          try {
            await ensureVideoAlive();
            if (pausedRef.current) {
              setYoloTelemetry({ message: "⏸️ Paused by Coordinator", isWarning: false });
            } else {
              const detections = await detectRef.current(videoRef.current);
              const people = detections.filter((item) => item.classId === COCO_PERSON).length;
              const hasPhone = detections.some((item) => item.classId === COCO_CELL_PHONE);
              const adaptiveMode = isAdaptiveExamId(examIdRef.current);

              if (people === 0) {
                consecutiveNormalPeopleRef.current = 0;
                if (multiplePersonViolationRef.current) {
                  multiplePersonViolationRef.current = false;
                  setMultiplePersonViolation(false);
                  multiplePersonDeadlineRef.current = null;
                  if (adaptiveMode) recordStrikeRef.current("MULTIPLE_PERSON");
                }
                if (phoneViolationRef.current) {
                  phoneViolationRef.current = false;
                  setPhoneViolation(false);
                  phoneDeadlineRef.current = null;
                  if (adaptiveMode) recordStrikeRef.current("MOBILE_PHONE");
                }
                noPersonCount.current += 1;
                noPersonViolationRef.current = true;
                setNoPersonViolation(true);
                setYoloTelemetry({ message: "⚠️ No person in frame", isWarning: true });
                if (noPersonCount.current % 5 === 0) {
                  logEventRef.current("NO_PERSON", noPersonCount.current);
                }
              } else if (people > 1) {
                consecutiveNormalPeopleRef.current = 0;
                if (noPersonViolationRef.current) {
                  noPersonViolationRef.current = false;
                  setNoPersonViolation(false);
                  noPersonDeadlineRef.current = null;
                  if (adaptiveMode) recordStrikeRef.current("NO_PERSON");
                }
                multiplePersonCount.current += 1;
                multiplePersonViolationRef.current = true;
                setMultiplePersonViolation(true);
                phoneViolationRef.current = hasPhone;
                setPhoneViolation(hasPhone);
                setYoloTelemetry({ message: `⚠️ ${people} People Detected`, isWarning: true });
                if (multiplePersonCount.current % 3 === 0) {
                  logEventRef.current("MULTIPLE_PERSON", multiplePersonCount.current);
                }
              } else {
                // Exactly 1 candidate
                consecutiveNormalPeopleRef.current += 1;
                if (consecutiveNormalPeopleRef.current >= 2) {
                  if (noPersonViolationRef.current) {
                    noPersonViolationRef.current = false;
                    setNoPersonViolation(false);
                    noPersonDeadlineRef.current = null;
                    if (adaptiveMode) recordStrikeRef.current("NO_PERSON");
                  }
                  if (multiplePersonViolationRef.current) {
                    multiplePersonViolationRef.current = false;
                    setMultiplePersonViolation(false);
                    multiplePersonDeadlineRef.current = null;
                    if (adaptiveMode) recordStrikeRef.current("MULTIPLE_PERSON");
                  }
                  noPersonCount.current = 0;
                  multiplePersonCount.current = 0;
                }

                if (hasPhone) {
                  phoneCount.current += 1;
                  phoneViolationRef.current = true;
                  setPhoneViolation(true);
                  setYoloTelemetry({ message: "⚠️ Mobile phone detected", isWarning: true });
                  if (phoneCount.current % 3 === 0) {
                    logEventRef.current("MOBILE_PHONE", phoneCount.current);
                  }
                } else {
                  if (phoneViolationRef.current && consecutiveNormalPeopleRef.current >= 2) {
                    phoneViolationRef.current = false;
                    setPhoneViolation(false);
                    phoneDeadlineRef.current = null;
                    if (adaptiveMode) recordStrikeRef.current("MOBILE_PHONE");
                    phoneCount.current = 0;
                  }
                  setYoloTelemetry({ message: "● 1 Candidate Active", isWarning: false });
                }
              }
            }
          } catch {
            setYoloTelemetry({ message: "Retrying YOLO scan...", isWarning: false });
          }

          if (!cancelled && !terminatedRef.current && !isTerminatedRef.current) {
            yoloTimerRef.current = setTimeout(processYoloFrame, 1800);
          }
        };

        // 2. Biometric Face Verification Loop (Sampling every ~2.0s)
        const processFaceVerification = async () => {
          if (cancelled || terminatedRef.current || isTerminatedRef.current) return;
          try {
            if (!pausedRef.current && videoRef.current && !noPersonViolationRef.current) {
              const currentId = examIdRef.current;
              const adaptiveMode = isAdaptiveExamId(currentId);
              let refEmbedding = authoritativeEmbeddingRef.current;
              if (!refEmbedding && typeof getEnrolledEmbeddingRef.current === "function") {
                refEmbedding = getEnrolledEmbeddingRef.current(currentId);
              }
              if (!refEmbedding && authRef.current?.faceEmbedding) {
                try {
                  refEmbedding = typeof authRef.current.faceEmbedding === "string" ? JSON.parse(authRef.current.faceEmbedding) : authRef.current.faceEmbedding;
                } catch {}
              }
              if (!refEmbedding) {
                const raw = sessionStorage.getItem(`proctorx_face_ref_${currentId}`) || sessionStorage.getItem("proctorx_user_face_ref");
                if (raw) {
                  try { refEmbedding = JSON.parse(raw); } catch {}
                }
              }

              const res = await verifyLiveFaceRef.current(videoRef.current, refEmbedding, 0.363);

              if (res && res.confidencePercent !== undefined) {
                biometricScoreRef.current = res.confidencePercent;
                setBiometricScore(res.confidencePercent);
              }

              if (res && res.isMatch === false) {
                consecutiveMatchesRef.current = 0;
                consecutiveMismatches.current += 1;
                
                let failLabel = "⚠️ Mismatch";
                if (res.reason === "FACE_COVERED_OR_BLANK" || res.reason === "NO_FACE_DETECTED" || res.reason === "ALIGNMENT_FAILED") {
                  failLabel = "⚠️ Face Obstructed";
                } else if (res.reason === "VIDEO_TOO_DARK") {
                  failLabel = "⚠️ Room Too Dark";
                } else if (res.reason === "MULTIPLE_FACES") {
                  failLabel = "⚠️ Multiple Faces";
                }

                setFaceTelemetry({
                  message: failLabel,
                  score: res.confidencePercent ?? 0,
                  isMismatch: true,
                  isWarning: true
                });

                faceMismatchViolationRef.current = true;
                setFaceMismatchViolation(true);
              } else if (res && res.isMatch === true) {
                consecutiveMatchesRef.current += 1;
                if (consecutiveMatchesRef.current >= 2) {
                  if (faceMismatchViolationRef.current) {
                    faceMismatchViolationRef.current = false;
                    setFaceMismatchViolation(false);
                    faceMismatchDeadlineRef.current = null;
                    if (adaptiveMode) recordStrikeRef.current("FACE_MISMATCH");
                  }
                  consecutiveMismatches.current = 0;
                }
                setFaceTelemetry({
                  message: "● Verified",
                  score: res.confidencePercent ?? 95,
                  isMismatch: false,
                  isWarning: false
                });
              }
            }
          } catch (faceErr) {
            console.warn("Face verification sample notice:", faceErr);
          }

          if (!cancelled && !terminatedRef.current && !isTerminatedRef.current) {
            faceTimerRef.current = setTimeout(processFaceVerification, 2000);
          }
        };

        processYoloFrame();
        faceTimerRef.current = setTimeout(processFaceVerification, 2000);
      } catch (err) {
        console.error("Camera access failed in exam", err);
        if (!sent.current.camera) {
          sent.current.camera = true;
          logEventRef.current("CAMERA_UNAVAILABLE");
        }
        setStatus("Camera stream unavailable");
      }
    }

    const mountedAt = Date.now();

    const triggerLiveLeaveStrike = (eventType) => {
      const now = Date.now();
      // Coalesce simultaneous blur + fullscreenchange from a single Alt+Tab into 1 strike
      if (now - lastLeaveStrikeAtRef.current < 600) {
        return;
      }
      lastLeaveStrikeAtRef.current = now;
      recordStrikeRef.current(eventType);
    };

    const checkFullscreenState = () => {
      if (cancelled || duplicateTabDetectedRef.current || terminatedRef.current || isTerminatedRef.current || pausedRef.current) return;
      if (Date.now() - mountedAt < 3000) return;

      const adaptiveMode = isAdaptiveExamId(examIdRef.current);
      const isFs = Boolean(document.fullscreenElement) ||
        (window.innerHeight >= screen.height - 5 && window.innerWidth >= screen.width - 5);

      if (!isFs) {
        if (!fsAwayRef.current) {
          fsAwayRef.current = true;
          setFullscreenViolation(true);
          if (!adaptiveMode) {
            fullscreenExitCount.current += 1;
            triggerLiveLeaveStrike("FULLSCREEN_EXIT");
          }
        }
      } else {
        if (fsAwayRef.current) {
          fsAwayRef.current = false;
          setFullscreenViolation(false);
          fullscreenDeadlineRef.current = null;
          if (adaptiveMode) {
            fullscreenExitCount.current += 1;
            recordStrikeRef.current("FULLSCREEN_EXIT");
          }
        }
      }
    };

    const onFullscreenChange = () => {
      checkFullscreenState();
    };

    fsPollerRef.current = setInterval(checkFullscreenState, 1000);

    const onWindowLeave = () => {
      if (cancelled || duplicateTabDetectedRef.current || terminatedRef.current || isTerminatedRef.current || pausedRef.current) return;
      if (Date.now() - mountedAt < 3000) return;

      const adaptiveMode = isAdaptiveExamId(examIdRef.current);
      if (!tabAwayRef.current) {
        tabAwayRef.current = true;
        setTabSwitchViolation(true);
        if (!adaptiveMode) {
          tabSwitchCount.current += 1;
          triggerLiveLeaveStrike("TAB_SWITCH");
        }
      }
    };

    const onWindowReturn = () => {
      if (cancelled || duplicateTabDetectedRef.current || terminatedRef.current || isTerminatedRef.current) return;
      const adaptiveMode = isAdaptiveExamId(examIdRef.current);
      if (tabAwayRef.current && !document.hidden) {
        tabAwayRef.current = false;
        setTabSwitchViolation(false);
        tabSwitchDeadlineRef.current = null;
        if (adaptiveMode) {
          tabSwitchCount.current += 1;
          recordStrikeRef.current("TAB_SWITCH");
        }
        checkFullscreenState();
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        onWindowLeave();
      } else {
        onWindowReturn();
      }
    };

    const onWindowBlur = () => {
      onWindowLeave();
    };

    const onWindowFocus = () => {
      onWindowReturn();
    };

    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("resize", checkFullscreenState);
    startCameraAndModel();

    return () => {
      cancelled = true;
      if (fsPollerRef.current) clearInterval(fsPollerRef.current);
      if (yoloTimerRef.current) clearTimeout(yoloTimerRef.current);
      if (faceTimerRef.current) clearTimeout(faceTimerRef.current);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("resize", checkFullscreenState);
      stopAllMediaTracks();
    };
  }, [stopAllMediaTracks]);

  async function handleReenterFullscreen() {
    try {
      await document.documentElement.requestFullscreen();
      setFullscreenViolation(false);
      fullscreenDeadlineRef.current = null;
    } catch (err) {
      console.warn("Fullscreen request error:", err);
      alert("Could not restore fullscreen automatically. Please press F11 or allow fullscreen permissions.");
    }
  }

  if (isTerminated) {
    return null;
  }

  return (
    <>
      {/* 0. Duplicate Tab Blocking Modal */}
      {duplicateTabDetected && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(10, 12, 16, 0.98)",
            zIndex: 999999,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
            textAlign: "center"
          }}
        >
          <div style={{ fontSize: "56px", marginBottom: "16px" }}>🚫</div>
          <h2 style={{ color: "#EF4444", fontSize: "1.8rem", fontWeight: "800", marginBottom: "12px" }}>
            Multiple Exam Tabs Detected
          </h2>
          <p style={{ color: "#E2E8F0", maxWidth: "540px", lineHeight: "1.6", fontSize: "1.05rem", marginBottom: "20px" }}>
            You are only permitted to have a single active examination tab open. This duplicate tab has been blocked and disabled to preserve test integrity.
          </p>
          <p style={{ color: "#94A3B8", fontSize: "0.9rem" }}>
            Please close this tab and return to your original active examination window.
          </p>
        </div>
      )}

      {/* 1. Combined Fullscreen & Tab Switch Violation */}
      {!paused && fullscreenViolation && tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(220, 38, 38, 0.98)", zIndex: 10000, boxShadow: "0 0 25px rgba(239, 68, 68, 0.8)" }}>
          <span>⚠️ FULLSCREEN EXITED & TAB SWITCH DETECTED! (Strike {Math.min(3, totalStrikes)}/3)</span>
          <span style={{ fontWeight: 800 }}>Terminating in {Math.min(fullscreenSecondsLeft, tabSwitchSecondsLeft)}s</span>
          <div style={{ display: "flex", gap: "6px" }}>
            <button
              type="button"
              onClick={handleReenterFullscreen}
              style={{
                background: "#FFFFFF",
                color: "#DC2626",
                border: "none",
                borderRadius: "4px",
                padding: "4px 12px",
                fontWeight: 800,
                fontSize: "12px",
                cursor: "pointer"
              }}
            >
              Re-enter Fullscreen
            </button>
            <button
              type="button"
              onClick={() => {
                if (!document.hidden && document.hasFocus()) {
                  tabAwayRef.current = false;
                  setTabSwitchViolation(false);
                  tabSwitchDeadlineRef.current = null;
                }
              }}
              style={{
                background: "rgba(255,255,255,0.2)",
                color: "#FFFFFF",
                border: "1px solid #FFFFFF",
                borderRadius: "4px",
                padding: "4px 10px",
                fontWeight: 700,
                fontSize: "12px",
                cursor: "pointer"
              }}
            >
              Dismiss Defocus
            </button>
          </div>
        </div>
      )}

      {/* 2. Tab Switch / Defocus Warning Banner */}
      {!paused && !fullscreenViolation && tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(239, 68, 68, 0.98)", zIndex: 10000, boxShadow: "0 0 25px rgba(239, 68, 68, 0.8)" }}>
          <span>⚠️ TAB SWITCH / WINDOW DEFOCUS DETECTED! (Strike {Math.min(3, totalStrikes)}/3)</span>
          <span style={{ fontWeight: 800 }}>Terminating in {tabSwitchSecondsLeft}s</span>
          <button
            type="button"
            onClick={() => {
              if (!document.hidden && document.hasFocus()) {
                tabAwayRef.current = false;
                setTabSwitchViolation(false);
                tabSwitchDeadlineRef.current = null;
              }
            }}
            style={{
              background: "#FFFFFF",
              color: "#DC2626",
              border: "none",
              borderRadius: "4px",
              padding: "4px 12px",
              fontWeight: 800,
              fontSize: "12px",
              cursor: "pointer",
              marginLeft: "6px"
            }}
          >
            I am back
          </button>
        </div>
      )}

      {/* 3. Fullscreen Warning Banner (Non-blocking / No screen blackout) */}
      {!paused && fullscreenViolation && !tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(220, 38, 38, 0.98)", zIndex: 9999 }}>
          <span>⚠️ FULLSCREEN EXITED: Return to fullscreen immediately! (Strike {Math.min(3, totalStrikes)}/3)</span>
          <span style={{ fontWeight: 800 }}>Terminating in {fullscreenSecondsLeft}s</span>
          <button
            type="button"
            onClick={handleReenterFullscreen}
            style={{
              background: "#FFFFFF",
              color: "#DC2626",
              border: "none",
              borderRadius: "4px",
              padding: "4px 12px",
              fontWeight: 800,
              fontSize: "12px",
              cursor: "pointer",
              marginLeft: "6px"
            }}
          >
            Re-enter Fullscreen
          </button>
        </div>
      )}

      {/* 3. Multi-Person Detected Warning Banner (YOLO Model) */}
      {!paused && multiplePersonViolation && !fullscreenViolation && !tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(220, 38, 38, 0.98)", zIndex: 9999, boxShadow: "0 0 25px rgba(220, 38, 68, 0.8)" }}>
          <span>⚠️ WARNING: MULTIPLE PEOPLE DETECTED IN CAMERA! Only 1 candidate is permitted in frame.</span>
          <span style={{ fontWeight: 800 }}>Auto-Terminating in {multiplePersonSecondsLeft}s</span>
        </div>
      )}

      {/* 4. Mobile Phone Detected Warning Banner */}
      {!paused && phoneViolation && !multiplePersonViolation && !fullscreenViolation && !tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(220, 38, 38, 0.98)", zIndex: 9999, boxShadow: "0 0 25px rgba(220, 38, 38, 0.8)" }}>
          <span>⚠️ WARNING: MOBILE PHONE DETECTED! Unauthorized electronic devices are strictly prohibited.</span>
          <span style={{ fontWeight: 800 }}>Auto-Terminating in {phoneSecondsLeft}s</span>
        </div>
      )}

      {/* 5. No Person Detected Floating Alert Banner */}
      {!paused && noPersonViolation && !multiplePersonViolation && !fullscreenViolation && !tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ zIndex: 9999 }}>
          <span>⚠️ WARNING: Sit directly in front of the webcam. No candidate detected!</span>
          <span style={{ fontWeight: 800 }}>Auto-Terminating in {noPersonSecondsLeft}s</span>
        </div>
      )}

      {/* 6. Biometric Face Mismatch / Unrecognized Alert Banner */}
      {!paused && faceMismatchViolation && !noPersonViolation && !multiplePersonViolation && !fullscreenViolation && !tabSwitchViolation && (
        <div className="proctor-warning-banner" style={{ background: "rgba(220, 38, 38, 0.95)", zIndex: 9999 }}>
          <span>⚠️ WARNING: Biometric Face Mismatch or Face Unrecognized! Ensure your face is clearly visible.</span>
          <span style={{ fontWeight: 800 }}>Auto-Terminating in {faceMismatchSecondsLeft}s</span>
        </div>
      )}

      {/* Floating Draggable Picture-in-Picture Proctor View */}
      <aside
        className="proctor-overlay"
        aria-label="Proctoring Camera Feed"
        style={{
          position: "fixed",
          left: `${position.x}px`,
          top: `${position.y}px`,
          bottom: "auto",
          right: "auto",
          cursor: isDragging ? "grabbing" : "default",
          boxShadow: isDragging ? "0 12px 36px rgba(0, 0, 0, 0.8), 0 0 20px var(--primary)" : undefined,
          userSelect: "none",
          zIndex: 1000
        }}
      >
        <div
          onMouseDown={handleDragStart}
          onTouchStart={handleDragStart}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "4px 8px",
            background: "#0B0E17",
            borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
            fontSize: "10px",
            fontWeight: 700,
            color: isDragging ? "#A78BFA" : "#94A3B8",
            cursor: "grab",
            userSelect: "none"
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span>⠿</span> YOLO AI Cam
          </span>
          <span style={{ fontSize: "9px", color: isDragging ? "#FFFFFF" : "#A78BFA" }}>
            {isDragging ? "Moving..." : "Drag Anywhere"}
          </span>
        </div>
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          onMouseDown={handleDragStart}
          onTouchStart={handleDragStart}
          style={{ cursor: "grab" }}
        />
        
        {/* Dedicated Dual Telemetry Panel */}
        <div className="proctor-telemetry-box">
          <div className="proctor-metric-row">
            <span className="proctor-metric-icon">🤖</span>
            <span className="proctor-metric-label">YOLO:</span>
            <span className={`proctor-metric-val ${yoloTelemetry.isWarning ? "warn" : "ok"}`}>
              {error || (loading ? "Loading AI..." : yoloTelemetry.message)}
              {multiplePersonViolation ? ` (${multiplePersonSecondsLeft}s)` : ""}
              {phoneViolation && !multiplePersonViolation ? ` (${phoneSecondsLeft}s)` : ""}
              {noPersonViolation ? ` (${noPersonSecondsLeft}s)` : ""}
            </span>
          </div>
          <div className="proctor-metric-row">
            <span className="proctor-metric-icon">👤</span>
            <span className="proctor-metric-label">Face ID:</span>
            <span className={`proctor-metric-val ${faceTelemetry.isMismatch ? "danger" : (faceTelemetry.isWarning ? "warn" : "ok")}`}>
              {faceTelemetry.message} {faceTelemetry.score != null ? `(${faceTelemetry.score}%)` : ""}
              {faceMismatchViolation ? ` · ${faceMismatchSecondsLeft}s` : ""}
            </span>
          </div>
        </div>
      </aside>
    </>
  );
}

export function clearExamSecurityStorage(examId) {
  if (!examId || typeof window === "undefined") return;
  try {
    localStorage.removeItem(`proctorx_strikes_${examId}`);
    localStorage.removeItem(`proctorx_tab_heartbeat_${examId}`);
    localStorage.removeItem(`proctorx_active_tab_${examId}`);
    localStorage.removeItem(`proctorx_exam_finalized_${examId}`);
    sessionStorage.removeItem(`proctorx_face_ref_${examId}`);
  } catch (e) {
    console.warn("Storage cleanup notice:", e);
  }
}
