import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import Editor from "@monaco-editor/react";
import Client from "../../shared/api/Client";
import CountDownTimer from "./CountDownTimer";
import { executeWasmOrFallback, warmupWasmRuntimes } from "./wasm/wasmRunner";
import { isWasmCached, precacheLanguage, getDetailedCacheStats, clearWasmCache } from "./wasm/wasmCacheService";
import ResizableTestcaseSplitter from "./components/ResizableTestcaseSplitter";
import { clearExamSecurityStorage } from "../proctoring/ProctoringOverlay";
import ActiveExamGuard, { releaseGlobalActiveExamLock } from "./ActiveExamGuard";
import Logo from "../../shared/components/Logo";
import AdaptiveOfflineScreen from "../adaptive/components/AdaptiveOfflineScreen";
import "../adaptive/adaptive.css";
import "../../App.css";

const ProctoringOverlay = lazy(() => import("../proctoring/ProctoringOverlay"));

function getDraftCodeKey(examId, qId) {
  return `proctorx_coding_${examId}_${qId}_code`;
}

function getDraftLangKey(examId, qId) {
  return `proctorx_coding_${examId}_${qId}_lang`;
}

function getDraftResultsKey(examId, qId) {
  return `proctorx_coding_${examId}_${qId}_results`;
}

function clearCodingExamCache(examId, questions = []) {
  if (!examId || typeof window === "undefined") return;
  try {
    clearExamSecurityStorage(examId);
    (questions || []).forEach((q) => {
      localStorage.removeItem(getDraftCodeKey(examId, q.id));
      localStorage.removeItem(getDraftLangKey(examId, q.id));
      localStorage.removeItem(getDraftResultsKey(examId, q.id));
    });
    const prefix = `proctorx_coding_${examId}_`;
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch (err) {
    console.warn("Storage cleanup notice:", err);
  }
}

const BOILERPLATES = {
  java: `import java.util.*;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);

        // ===== 1. READ INPUT FROM STDIN =====
        // Examples:
        // if (!sc.hasNext()) return;
        // int n = sc.nextInt();
        // String line = sc.hasNextLine() ? sc.nextLine() : "";

        // ===== 2. YOUR SOLUTION LOGIC =====


        // ===== 3. PRINT OUTPUT TO STDOUT =====

        sc.close();
    }
}
`,
  cpp: `#include <iostream>
#include <vector>
#include <string>
#include <algorithm>
using namespace std;

int main() {
    // Fast I/O
    ios_base::sync_with_stdio(false);
    cin.tie(NULL);

    // ===== 1. READ INPUT FROM STDIN =====


    // ===== 2. YOUR SOLUTION LOGIC =====


    // ===== 3. PRINT OUTPUT TO STDOUT =====

    return 0;
}
`,
  c: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main() {
    // ===== 1. READ INPUT FROM STDIN =====


    // ===== 2. YOUR SOLUTION LOGIC =====


    // ===== 3. PRINT OUTPUT TO STDOUT =====

    return 0;
}
`,
  python: `import sys

def main():
    # ===== 1. READ INPUT FROM STDIN =====
    # raw_input = sys.stdin.read().split()
    # if not raw_input:
    #     return

    # ===== 2. YOUR SOLUTION LOGIC =====


    # ===== 3. PRINT OUTPUT TO STDOUT =====
    pass

if __name__ == '__main__':
    main()
`
};

export default function CodingExam() {
  const autoSubmittedRef = useRef(false);
  const scoreRef = useRef(0);
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const isVirtual = searchParams.get("virtual") === "true";

  const navigate = useNavigate();

  const [language, setLanguage] = useState("java"); // "java", "cpp", "c", "python"
  const [questions, setQuestions] = useState([]);
  const [exam, setExam] = useState(null);
  const [current, setCurrent] = useState(0);
  const codeRef = useRef(BOILERPLATES.java);
  const [results, setResults] = useState([]);
  const [score, setScore] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(null);
  const [virtualResult, setVirtualResult] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);
  const [resultsPanelHeight, setResultsPanelHeight] = useState(240);

  // WASM Multi-Language In-Browser Cache States
  const [wasmReady, setWasmReady] = useState(false);
  const [wasmProgress, setWasmProgress] = useState(0);
  const [wasmStats, setWasmStats] = useState(null);
  const [wasmMessage, setWasmMessage] = useState("Checking in-browser WASM compilers...");

  // High-Resilience Proctoring & Live State Management
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [coordinatorMessage, setCoordinatorMessage] = useState(null);
  const [coordinatorHold, setCoordinatorHold] = useState(false);
  const [terminatedReason, setTerminatedReason] = useState(null);
  const [timeSpentPerQuestion, setTimeSpentPerQuestion] = useState({});
  const [totalSessionSeconds, setTotalSessionSeconds] = useState(0);

  const q = questions[current] || null;

  function formatTimer(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function formatTestCaseInputPreview(input) {
    if (input == null || input === "") return "(empty)";
    const str = String(input);
    if (str.length > 120) {
      return str.substring(0, 120).replace(/\n/g, " \n ") + `\n... [Scale Stress Vector — ${str.length.toLocaleString()} chars]`;
    }
    return str;
  }

  // Network Offline / Online Monitor & Safe Local-Cache
  useEffect(() => {
    function handleOfflineDrop() {
      if (q) {
        try {
          localStorage.setItem(getDraftCodeKey(examId, q.id), codeRef.current || "");
          localStorage.setItem(getDraftLangKey(examId, q.id), language);
        } catch {}
      }
      setIsOffline(true);
    }

    function handleOnlineRestore() {
      setIsOffline(false);
    }

    window.addEventListener("offline", handleOfflineDrop);
    window.addEventListener("online", handleOnlineRestore);

    return () => {
      window.removeEventListener("offline", handleOfflineDrop);
      window.removeEventListener("online", handleOnlineRestore);
    };
  }, [q, examId, language]);

  // Per-Question Live Timer & Session Clock (Ticks ONLY when active, unheld, and online)
  useEffect(() => {
    if (!q || isOffline || coordinatorHold || terminatedReason || virtualResult || submissionResult) return;
    const interval = setInterval(() => {
      setTimeSpentPerQuestion((prev) => ({
        ...prev,
        [q.id]: (prev[q.id] || 0) + 1
      }));
      setTotalSessionSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [q, isOffline, coordinatorHold, terminatedReason, virtualResult, submissionResult]);

  // WASM Runtime Init & Warming
  useEffect(() => {
    async function initWasm() {
      try {
        const cached = await isWasmCached("all");
        const stats = await getDetailedCacheStats();
        setWasmStats(stats);
        if (cached && stats.python.isCached && stats.java.isCached && stats.cpp.isCached) {
          setWasmReady(true);
          setWasmProgress(100);
          setWasmMessage(`✓ In-Browser Compilers Active (Total: ${stats.total.sizeMB} Cached Locally)`);
        } else {
          setWasmMessage("⚡ Downloading & Pre-caching In-Browser Compilers (Python ~15MB, Java ~22MB, C++ ~20MB)...");
          await precacheLanguage("all", (percent, msg) => {
            setWasmProgress(percent);
            setWasmMessage(msg);
            if (percent === 100) setWasmReady(true);
          });
          const finalStats = await getDetailedCacheStats();
          setWasmStats(finalStats);
        }
        warmupWasmRuntimes().catch(() => {});
      } catch (err) {
        console.warn("WASM init note:", err);
      }
    }
    initWasm();
  }, []);

  async function handleManualPrecache() {
    setWasmReady(false);
    setWasmProgress(0);
    setWasmMessage("Downloading all compiler packages to local cache (~57MB)...");
    await precacheLanguage("all", (percent, msg) => {
      setWasmProgress(percent);
      setWasmMessage(msg);
      if (percent === 100) setWasmReady(true);
    });
    const finalStats = await getDetailedCacheStats();
    setWasmStats(finalStats);
    warmupWasmRuntimes().catch(() => {});
  }

  const submitExam = useCallback(async () => {
    if (submitting) return;

    try {
      setSubmitting(true);

      // Cleanly exit fullscreen if active to prevent black screen freeze
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch (_) {}
      }

      if (isVirtual) {
        const res = await Client.post(`/student/exams/${examId}/virtual-submit`, {
          score: scoreRef.current
        });
        clearCodingExamCache(examId, questions);
        releaseGlobalActiveExamLock();
        setVirtualResult(res.data);
      } else {
        const res = await Client.post(`/student/exams/${examId}/coding-submit`, {
          score: scoreRef.current
        });
        clearCodingExamCache(examId, questions);
        releaseGlobalActiveExamLock();
        const finalScore = res.data?.score != null ? res.data.score : scoreRef.current;
        const totalPossible = exam?.totalMarks || 100;
        const pct = Math.round((finalScore / Math.max(1, totalPossible)) * 100);
        setSubmissionResult({
          score: finalScore,
          totalMarks: totalPossible,
          percentage: pct,
          isPass: pct >= 40,
          message: "Assessment evaluation complete! Your solution was processed by the native sandbox execution engine, and an official score evaluation has been archived."
        });
      }
    } catch (error) {
      console.error(error);
      alert("Unable to submit coding exam. Please verify your connection.");
    } finally {
      setSubmitting(false);
    }
  }, [examId, submitting, isVirtual, questions, exam]);

  const handleSelectQuestion = useCallback((targetIdx) => {
    if (targetIdx === current || !questions[targetIdx]) return;

    // 1. Save current question state
    const currentQ = questions[current];
    if (currentQ) {
      try {
        localStorage.setItem(getDraftCodeKey(examId, currentQ.id), codeRef.current || "");
        localStorage.setItem(getDraftLangKey(examId, currentQ.id), language);
        if (results && results.length > 0) {
          localStorage.setItem(getDraftResultsKey(examId, currentQ.id), JSON.stringify(results));
        }
      } catch {}
    }

    // 2. Load target question state
    const targetQ = questions[targetIdx];
    const targetLang = localStorage.getItem(getDraftLangKey(examId, targetQ.id)) || "java";
    const targetCode = localStorage.getItem(getDraftCodeKey(examId, targetQ.id));
    const targetResults = localStorage.getItem(getDraftResultsKey(examId, targetQ.id));

    setLanguage(targetLang);
    codeRef.current = targetCode != null ? targetCode : (BOILERPLATES[targetLang] || BOILERPLATES.java);

    if (targetResults) {
      try {
        setResults(JSON.parse(targetResults));
      } catch {
        setResults([]);
      }
    } else {
      setResults([]);
    }

    setCurrent(targetIdx);
  }, [current, examId, language, questions, results]);

  // Sync score state with backend telemetry
  useEffect(() => {
    scoreRef.current = score;
    if (exam && !isVirtual) {
      Client.post(`/student/exams/${examId}/coding-progress`, { score }).catch(() => {});
    }
  }, [exam, examId, score, isVirtual]);

  // Load Exam and Questions
  useEffect(() => {
    warmupWasmRuntimes().catch(() => {});
    async function startCodingExam() {
      try {
        let qList = [];
        if (isVirtual) {
          const startResponse = await Client.get(`/student/exams/${examId}/virtual-start`);
          const questionsResponse = await Client.get(`/student/exams/${examId}/coding-questions?virtual=true`);
          qList = questionsResponse.data || [];
          setExam(startResponse.data.exam);
          setRemainingSeconds(startResponse.data.remainingSeconds);
          setQuestions(qList);
        } else {
          const startResponse = await Client.get(`/student/exams/${examId}/start`);
          const questionsResponse = await Client.get(`/student/exams/${examId}/coding-questions`);
          qList = questionsResponse.data || [];
          setExam(startResponse.data.exam);
          setRemainingSeconds(startResponse.data.remainingSeconds);
          setQuestions(qList);
        }

        // Restore first question draft if cached
        if (qList.length > 0) {
          const firstQ = qList[0];
          const cachedLang = localStorage.getItem(getDraftLangKey(examId, firstQ.id));
          const cachedCode = localStorage.getItem(getDraftCodeKey(examId, firstQ.id));
          const cachedResults = localStorage.getItem(getDraftResultsKey(examId, firstQ.id));
          if (cachedLang) setLanguage(cachedLang);
          if (cachedCode != null) {
            codeRef.current = cachedCode;
          } else {
            codeRef.current = BOILERPLATES[cachedLang || "java"] || BOILERPLATES.java;
          }
          if (cachedResults) {
            try { setResults(JSON.parse(cachedResults)); } catch {}
          }
        }
      } catch (error) {
        console.error(error);
        if (error.response?.data === "SESSION_WAITING") {
          setCoordinatorHold(true);
        } else if (error.response?.data === "EXAM_TERMINATED_BY_COORDINATOR") {
          setTerminatedReason("Your exam was terminated by the coordinator.");
        } else if (
          error.response?.data === "EXAM_INACTIVE_SUBMITTED" ||
          error.response?.data === "EXAM_TIME_OVER_SUBMITTED"
        ) {
          alert("Your exam has already been submitted using your saved progress.");
          navigate("/dashboard");
        } else {
          alert("Unable to start coding exam. Please verify your connection.");
          navigate("/dashboard");
        }
      }
    }

    startCodingExam();
  }, [examId, navigate, isVirtual]);

  // Anti-Cheat Right-Click / Copy / Paste Restrictions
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
    const onContextMenu = (event) => {
      event.preventDefault();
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

  // Heartbeat Poller with In-App Alerts & Hold State Management (Zero browser alerts!)
  useEffect(() => {
    if (!exam || isVirtual || terminatedReason) return;

    const sendHeartbeat = () => {
      if (isOffline) return;

      Client.post(`/student/exams/${exam.id}/heartbeat`)
        .then((response) => {
          if (coordinatorHold) {
            setCoordinatorHold(false);
          }
          if (response.data && typeof response.data.remainingSeconds === "number") {
            setRemainingSeconds(response.data.remainingSeconds);
          }
          // In-App Toast: Does NOT drop fullscreen or trigger violations
          if (response.headers["x-exam-warning"]) {
            setCoordinatorMessage(response.data?.message || response.data || "Warning issued by exam coordinator.");
          }
        })
        .catch((error) => {
          if (!error.response) {
            // Transient offline drop or network blip: DO NOT clear cache!
            setIsOffline(true);
            return;
          }

          if (error.response?.data === "SESSION_WAITING") {
            // Coordinator placed student on hold: lock in-place without kicking to dashboard!
            setCoordinatorHold(true);
          } else if (
            error.response?.data === "EXAM_TERMINATED_BY_COORDINATOR" ||
            error.response?.data === "SESSION_TERMINATED"
          ) {
            clearCodingExamCache(exam.id, questions);
            releaseGlobalActiveExamLock();
            setTerminatedReason("Exam terminated by coordinator: Malpractice action flagged.");
          } else if (
            error.response?.data === "EXAM_TIME_OVER_SUBMITTED" &&
            !autoSubmittedRef.current
          ) {
            autoSubmittedRef.current = true;
            clearCodingExamCache(exam.id, questions);
            releaseGlobalActiveExamLock();
            submitExam();
          } else if (error.response?.data === "EXAM_INACTIVE_SUBMITTED") {
            clearCodingExamCache(exam.id, questions);
            releaseGlobalActiveExamLock();
            setTerminatedReason("Your session was inactive over the 10-minute limit. Your saved progress has been submitted.");
          } else if (error.response?.status === 403) {
            clearCodingExamCache(exam.id, questions);
            releaseGlobalActiveExamLock();
            setTerminatedReason("Your exam session was stopped by the institution administrator.");
          }
        });
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 5000);
    return () => clearInterval(interval);
  }, [exam, submitExam, isVirtual, questions, isOffline, coordinatorHold, terminatedReason]);

  // Handle language switch
  function handleLanguageChange(newLang) {
    setLanguage(newLang);
    const newCode = BOILERPLATES[newLang] || BOILERPLATES.java;
    codeRef.current = newCode;
    setResults([]);
    if (q) {
      try {
        localStorage.setItem(getDraftLangKey(examId, q.id), newLang);
        localStorage.setItem(getDraftCodeKey(examId, q.id), newCode);
        localStorage.removeItem(getDraftResultsKey(examId, q.id));
      } catch {}
    }
  }

  function normalizeInputString(str) {
    if (str == null) return "";
    return String(str)
      .replace(/\\r\\n/g, "\n")
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t");
  }

  function normalizeOutputForComparison(str) {
    if (str == null) return "";
    return String(str)
      .replace(/\\r\\n/g, "\n")
      .replace(/\\n/g, "\n")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .trim();
  }

  async function runCode(input) {
    const cleanedCode = (codeRef.current || "").trim();
    const normalizedStdin = normalizeInputString(input);
    return await executeWasmOrFallback(cleanedCode, normalizedStdin, language);
  }

  async function runTests() {
    if (!q || !q.testCases || q.testCases.length === 0) {
      alert("No test cases defined for this problem.");
      return;
    }

    try {
      setExecuting(true);
      let passed = 0;
      let res = [];

      for (let i = 0; i < q.testCases.length; i++) {
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 150));
        }

        const t = q.testCases[i];
        const rawInputVal = t.input != null ? t.input : "";
        const inputVal = normalizeInputString(rawInputVal);
        const expectedVal = normalizeOutputForComparison(t.expectedOutput || t.output || "");

        try {
          const execData = await runCode(inputVal);
          const rawStdout = execData?.stdout || execData?.output || "";
          const rawError = execData?.error || "";
          const statusCode = String(execData?.statusCode || "200");
          const actualVal = normalizeOutputForComparison(rawStdout);

          const hasFatalError =
            rawError &&
            (rawError.toLowerCase().includes("error") ||
             rawError.toLowerCase().includes("exception") ||
             rawError.toLowerCase().includes("fatal"));

          // Detect compilation or runtime errors
          const isCrash =
            statusCode !== "200" ||
            rawStdout.includes("Exception in thread") ||
            rawStdout.includes("NoSuchElementException") ||
            rawStdout.includes("NullPointerException") ||
            rawStdout.includes("Traceback (most recent call last)") ||
            rawStdout.includes("Segmentation fault") ||
            rawStdout.includes("core dumped") ||
            (hasFatalError && expectedVal !== "" && !actualVal);

          const ok = !isCrash && actualVal === expectedVal;
          if (ok) passed++;

          let statusType = "PASS";
          if (isCrash) {
            statusType = "RUNTIME_ERROR";
          } else if (!ok) {
            statusType = "WRONG_ANSWER";
          }

          res.push({
            caseNum: i + 1,
            isSample: t.sample !== false,
            input: inputVal,
            expected: expectedVal !== "" ? expectedVal : "(empty)",
            actual: isCrash ? (rawStdout || rawError || "Runtime Error (Crash)") : (actualVal !== "" ? actualVal : "(empty)"),
            status: statusType,
            passed: ok,
            provider: execData?.providerUsed || ""
          });
        } catch (err) {
          const errMsg = err?.response?.data?.message || err?.userMessage || err?.message || "Execution / Compilation Error";
          const isRateLimit = String(errMsg).includes("429") || String(errMsg).toLowerCase().includes("limit");
          res.push({
            caseNum: i + 1,
            isSample: t.sample !== false,
            input: inputVal,
            expected: expectedVal !== "" ? expectedVal : "(empty)",
            actual: isRateLimit ? "⚠️ Daily API Limit Reached (429)" : errMsg,
            status: "ERROR",
            passed: false
          });
        }
      }

      setResults(res);
      if (q) {
        try {
          localStorage.setItem(getDraftResultsKey(examId, q.id), JSON.stringify(res));
        } catch {}
      }

      if (passed === q.testCases.length) {
        setScore((prev) => prev + (q.marks || 0));
      }
    } catch (err) {
      console.error("Test execution failed", err);
    } finally {
      setExecuting(false);
    }
  }

  function nextQuestion() {
    handleSelectQuestion(current + 1);
  }

  if (!q || !exam) {
    return (
      <div className="page">
        <div className="card loading-card" style={{ maxWidth: 480, width: "100%", textAlign: "center" }}>
          <div className="hero-badge">IDE Environment Setup</div>
          <h2>{isVirtual ? "Loading Virtual Contest IDE..." : "Loading Coding Assessment..."}</h2>
          <p className="subtitle">Syncing multi-language execution engine and testcase suites.</p>
          <div className="skeleton-card" />
        </div>
      </div>
    );
  }

  const passedCount = results.filter((r) => r.passed).length;
  const monacoLang = language === "cpp" ? "cpp" : language === "c" ? "c" : language === "python" ? "python" : "java";

  return (
    <ActiveExamGuard examId={exam?.id || examId} examType="CODING_EXAM" title={exam?.title || "Coding Exam"}>
      <div className="adaptive-session-view" style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>

        {/* Offline Protection Screen (Keeps editor & code safe!) */}
        {isOffline && (
          <AdaptiveOfflineScreen
            sessionData={{ title: exam.title, reconnectCount: 1, maxReconnects: 3 }}
            currentQuestionNumber={current + 1}
            onReconnect={async () => {
              setIsOffline(false);
            }}
            onExitToHub={() => navigate("/dashboard")}
          />
        )}

        {/* In-App Coordinator Warning Banner (Preserves Fullscreen!) */}
        {coordinatorMessage && (
          <div
            style={{
              position: "fixed",
              top: 20,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 99999,
              background: "linear-gradient(135deg, rgba(245, 158, 11, 0.98), rgba(217, 119, 6, 0.98))",
              color: "#FFFFFF",
              padding: "12px 24px",
              borderRadius: "12px",
              boxShadow: "0 12px 36px rgba(245, 158, 11, 0.5)",
              display: "flex",
              alignItems: "center",
              gap: "16px",
              maxWidth: "90%",
              border: "1px solid rgba(255, 255, 255, 0.35)",
              backdropFilter: "blur(8px)"
            }}
          >
            <span style={{ fontSize: "1.4rem" }}>⚠️</span>
            <div>
              <strong style={{ display: "block", fontSize: "0.9rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Instruction / Warning from Coordinator
              </strong>
              <span style={{ fontSize: "0.92rem", fontWeight: 600 }}>{coordinatorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setCoordinatorMessage(null)}
              style={{
                background: "rgba(0, 0, 0, 0.35)",
                border: "1px solid rgba(255, 255, 255, 0.4)",
                color: "#FFFFFF",
                borderRadius: "6px",
                padding: "6px 14px",
                cursor: "pointer",
                fontWeight: 700,
                fontSize: "12px"
              }}
            >
              Acknowledge
            </button>
          </div>
        )}

        {/* In-App Coordinator Hold / Waiting Overlay (Resumes In-Place!) */}
        {coordinatorHold && (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(10, 15, 29, 0.95)",
              backdropFilter: "blur(12px)",
              zIndex: 99998,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "24px",
              textAlign: "center"
            }}
          >
            <div
              className="card"
              style={{
                maxWidth: "520px",
                padding: "36px 32px",
                background: "rgba(15, 23, 42, 0.95)",
                border: "1px solid rgba(255, 255, 255, 0.15)",
                borderRadius: "16px",
                boxShadow: "0 24px 60px rgba(0, 0, 0, 0.8)"
              }}
            >
              <div style={{ fontSize: "3rem", marginBottom: "12px" }}>⏸️</div>
              <h2 style={{ color: "#F8FAFC", marginBottom: "8px", fontSize: "1.5rem" }}>
                Session Paused by Coordinator
              </h2>
              <p style={{ color: "#94A3B8", fontSize: "0.9rem", lineHeight: "1.6", marginBottom: "24px" }}>
                Your coordinator has temporarily placed your examination session on hold. Please remain on this screen.
                Your editor is securely locked and your timer is paused. The session will automatically resume as soon as the coordinator releases the hold.
              </p>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "8px 16px",
                  borderRadius: "20px",
                  background: "rgba(255, 255, 255, 0.08)",
                  fontSize: "12px",
                  color: "#CBD5E1"
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#FBBF24" }} />
                Listening for coordinator resume signal...
              </div>
            </div>
          </div>
        )}

        {/* In-App Coordinator Terminated Disqualification Modal */}
        {terminatedReason && (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(10, 15, 29, 0.97)",
              backdropFilter: "blur(12px)",
              zIndex: 99999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "24px",
              textAlign: "center"
            }}
          >
            <div
              className="card"
              style={{
                maxWidth: "520px",
                padding: "40px 32px",
                background: "rgba(15, 23, 42, 0.95)",
                border: "1px solid rgba(239, 68, 68, 0.4)",
                borderRadius: "16px",
                boxShadow: "0 24px 60px rgba(0, 0, 0, 0.8)"
              }}
            >
              <div style={{ fontSize: "3.2rem", marginBottom: "12px" }}>🚫</div>
              <div className="hero-badge" style={{ color: "#F87171", borderColor: "rgba(239, 68, 68, 0.4)", marginBottom: "12px" }}>
                Examination Disqualified
              </div>
              <h2 style={{ color: "#F8FAFC", marginBottom: "10px", fontSize: "1.6rem" }}>
                Session Revoked
              </h2>
              <p style={{ color: "#94A3B8", fontSize: "0.92rem", lineHeight: "1.6", marginBottom: "28px" }}>
                {terminatedReason}
              </p>
              <button
                type="button"
                className="primary-btn"
                onClick={() => navigate("/dashboard")}
                style={{ padding: "10px 26px", fontSize: "0.95rem" }}
              >
                Return to Dashboard
              </button>
            </div>
          </div>
        )}

        {/* Background AI Proctoring Overlay */}
        <Suspense fallback={null}>
          <ProctoringOverlay
            examId={exam.id}
            onTerminate={() => {
              clearCodingExamCache(exam.id, questions);
              releaseGlobalActiveExamLock();
              setTerminatedReason("Exam terminated due to exceeding proctoring violation limits.");
            }}
          />
        </Suspense>

        {/* Modern Platinum Starlight Header Bar */}
        <div className="session-header-bar">
          <div className="session-header-left">
            <Link to="/dashboard" style={{ display: "flex", alignItems: "center", textDecoration: "none" }}>
              <Logo size={28} />
            </Link>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <h2 className="session-title">
                  {exam.title}
                </h2>
                {isVirtual ? (
                  <span className="adaptive-badge-ai" style={{ background: "rgba(99, 102, 241, 0.2)", color: "#818CF8", borderColor: "#6366F1" }}>
                    🚀 Virtual Contest
                  </span>
                ) : (
                  <span className="adaptive-badge-ai">Institutional Exam</span>
                )}
              </div>
              <span style={{ fontSize: "11px", color: "#94A3B8" }}>
                Problem {current + 1} of {questions.length} · Score: {score} Marks
              </span>
            </div>
          </div>

          {/* Problem Navigation Switcher Pills */}
          <div className="session-step-tabs">
            {questions.map((item, idx) => {
              const isSelected = idx === current;
              const hasResults = results && current === idx && results.length > 0;
              const curPassed = hasResults ? results.filter((r) => r.passed).length : 0;
              const totalCount = (item.testCases || []).length || 5;

              return (
                <button
                  key={idx}
                  type="button"
                  className={`step-tab-btn ${isSelected ? "active" : ""}`}
                  onClick={() => handleSelectQuestion(idx)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px"
                  }}
                >
                  Problem {idx + 1}
                  {hasResults ? (
                    <span style={{ fontSize: "10px", fontWeight: "700", color: curPassed === totalCount ? "#34D399" : "#FBBF24" }}>
                      ({curPassed}/{totalCount})
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Live Per-Question & Remaining Timers */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              background: "rgba(15, 23, 42, 0.75)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: "10px",
              padding: "6px 14px",
              fontSize: "12px",
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace"
            }}
          >
            <span style={{ color: "#A78BFA", fontWeight: "700" }}>
              ⏱️ Q{current + 1}: {formatTimer(timeSpentPerQuestion[q?.id] || 0)}
            </span>
            <span style={{ color: "rgba(255, 255, 255, 0.2)" }}>|</span>
            <span style={{ color: "#94A3B8" }}>
              ⌛ Elapsed: {formatTimer(totalSessionSeconds)}
            </span>
            <span style={{ color: "rgba(255, 255, 255, 0.2)" }}>|</span>
            <span style={{ color: remainingSeconds != null && remainingSeconds <= 300 ? "#EF4444" : "#FBBF24", fontWeight: "600" }}>
              ⏳ Left: {formatTimer(remainingSeconds != null ? remainingSeconds : (exam.duration * 60 - totalSessionSeconds))}
            </span>
          </div>

          <button
            className="btn-primary-gradient"
            style={{ padding: "8px 20px", fontSize: "13px", fontWeight: 700 }}
            onClick={submitExam}
            disabled={submitting}
          >
            {submitting ? "Submitting..." : isVirtual ? "🚀 Finish Virtual Contest" : "🚀 Submit Exam"}
          </button>
        </div>

        {/* WASM In-Browser Compiler Status Banner */}
        <div
          style={{
            background: wasmReady ? "rgba(16, 185, 129, 0.08)" : "rgba(99, 102, 241, 0.12)",
            borderBottom: `1px solid ${wasmReady ? "rgba(16, 185, 129, 0.25)" : "rgba(99, 102, 241, 0.3)"}`,
            padding: "6px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "12px",
            color: wasmReady ? "#34D399" : "#E2E8F0"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span>{wasmReady ? "⚡" : "📦"}</span>
            <span>{wasmMessage}</span>
            {wasmStats && (
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.python?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.python?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                  🐍 Python {wasmStats.python?.isCached ? `(${wasmStats.python.sizeMB})` : "(~15MB)"}
                </span>
                <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.java?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.java?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                  ☕ Java {wasmStats.java?.isCached ? `(${wasmStats.java.sizeMB})` : "(~22MB)"}
                </span>
                <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.cpp?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.cpp?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                  ⚡ C++ {wasmStats.cpp?.isCached ? `(${wasmStats.cpp.sizeMB})` : "(~20MB)"}
                </span>
              </div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            {!wasmReady && (
              <span style={{ fontFamily: "monospace", color: "#818CF8", fontWeight: "700" }}>
                {wasmProgress}%
              </span>
            )}
            <button
              type="button"
              onClick={handleManualPrecache}
              style={{
                background: "rgba(255, 255, 255, 0.08)",
                border: "1px solid rgba(255, 255, 255, 0.15)",
                color: "#CBD5E1",
                borderRadius: "4px",
                padding: "3px 10px",
                fontSize: "11px",
                cursor: "pointer",
                fontWeight: 600
              }}
            >
              {wasmReady ? "🔄 Re-download All (~57MB)" : "⚡ Download All (~57MB)"}
            </button>
          </div>
        </div>

        {/* Main Split Layout: Left Problem Pane, Right Editor Pane */}
        {q && (
          <div className="session-main-split">
            {/* Left Problem Pane */}
            <div className="session-problem-pane">
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px", flexWrap: "wrap" }}>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: "700",
                    padding: "4px 10px",
                    borderRadius: "6px",
                    background: "rgba(16, 185, 129, 0.15)",
                    border: "1px solid rgba(16, 185, 129, 0.4)",
                    color: "#34D399",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px"
                  }}
                >
                  Problem {current + 1} of {questions.length}
                </span>

                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: "700",
                    padding: "3px 8px",
                    borderRadius: "6px",
                    background: "rgba(124, 58, 237, 0.15)",
                    color: "#A78BFA"
                  }}
                >
                  Worth: {q.marks || 100} Marks
                </span>

                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: "600",
                    padding: "3px 8px",
                    borderRadius: "6px",
                    background: "rgba(99, 102, 241, 0.15)",
                    color: "#818CF8"
                  }}
                >
                  Difficulty: {q.difficulty || "MEDIUM"}
                </span>

                {q.pattern && (
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: "600",
                      padding: "3px 8px",
                      borderRadius: "6px",
                      background: "rgba(245, 158, 11, 0.15)",
                      color: "#FBBF24"
                    }}
                  >
                    {q.pattern}
                  </span>
                )}
              </div>

              <h2 style={{ fontSize: "20px", fontWeight: "700", margin: "0 0 16px", color: "#F8FAFC" }}>
                {q.title}
              </h2>

              <div
                style={{
                  fontSize: "14px",
                  lineHeight: "1.7",
                  color: "#CBD5E1",
                  whiteSpace: "pre-wrap",
                  marginBottom: "24px"
                }}
              >
                {(q.description || "")
                  .replace(/\\r\\n/g, "\n")
                  .replace(/\\n/g, "\n")
                  .replace(/\\t/g, "    ")}
              </div>

              {/* Test Cases Overview Suite */}
              <div style={{ marginTop: "24px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                  <h4 style={{ fontSize: "14px", color: "#94A3B8", margin: 0, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    TEST CASES ({(q.testCases || []).length} TOTAL)
                  </h4>
                  <span style={{ fontSize: "11px", color: "#64748B" }}>5-Case Calibrated Suite</span>
                </div>

                {(q.testCases || []).map((tc, idx) => {
                  const cat = (tc.category || "").toUpperCase();
                  const isStress = cat === "STRESS" || cat === "SCALE_STRESS";
                  const isTrap = cat === "DEFECT_TRAP";
                  const isBoundary = cat === "BOUNDARY";

                  return (
                    <div
                      key={idx}
                      style={{
                        background: "rgba(30, 41, 59, 0.7)",
                        border: `1px solid ${isStress ? "rgba(245, 158, 11, 0.3)" : isTrap ? "rgba(239, 68, 68, 0.3)" : "rgba(255, 255, 255, 0.08)"}`,
                        borderRadius: "10px",
                        padding: "12px 16px",
                        marginBottom: "10px",
                        fontSize: "12px"
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                        <span style={{ fontWeight: "700", color: "#E2E8F0" }}>
                          Test Case {idx + 1}
                          {cat && (
                            <span
                              style={{
                                marginLeft: "8px",
                                fontSize: "10px",
                                padding: "2px 6px",
                                borderRadius: "4px",
                                fontWeight: 700,
                                background: isStress
                                  ? "rgba(245, 158, 11, 0.2)"
                                  : isTrap
                                  ? "rgba(239, 68, 68, 0.2)"
                                  : isBoundary
                                  ? "rgba(168, 85, 247, 0.2)"
                                  : "rgba(16, 185, 129, 0.2)",
                                color: isStress
                                  ? "#FBBF24"
                                  : isTrap
                                  ? "#F87171"
                                  : isBoundary
                                  ? "#C084FC"
                                  : "#34D399"
                              }}
                            >
                              {cat}
                            </span>
                          )}
                        </span>
                        <span style={{ color: tc.sample !== false ? "#10B981" : "#A78BFA", fontSize: "11px" }}>
                          {tc.sample !== false ? "Sample" : "Hidden Evaluation"}
                        </span>
                      </div>

                      <div style={{ marginTop: "6px" }}>
                        <div style={{ fontSize: "11px", fontWeight: "700", color: "#94A3B8", textTransform: "uppercase", marginBottom: "2px" }}>
                          INPUT:
                        </div>
                        <pre
                          style={{
                            margin: "0 0 6px",
                            padding: "6px 10px",
                            background: "rgba(0, 0, 0, 0.4)",
                            borderRadius: "6px",
                            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                            whiteSpace: "pre-wrap",
                            wordBreak: "break-all",
                            fontSize: "12px",
                            color: "#E2E8F0",
                            maxHeight: "100px",
                            overflowY: "auto"
                          }}
                        >
                          {formatTestCaseInputPreview(tc.input)}
                        </pre>

                        <div style={{ fontSize: "11px", fontWeight: "700", color: "#94A3B8", textTransform: "uppercase", marginBottom: "2px" }}>
                          EXPECTED OUTPUT:
                        </div>
                        <pre
                          style={{
                            margin: "0",
                            padding: "6px 10px",
                            background: "rgba(0, 0, 0, 0.4)",
                            borderRadius: "6px",
                            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                            whiteSpace: "pre-wrap",
                            wordBreak: "break-all",
                            fontSize: "12px",
                            color: "#34D399",
                            maxHeight: "100px",
                            overflowY: "auto"
                          }}
                        >
                          {tc.expectedOutput || tc.output || "(empty)"}
                        </pre>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Editor Pane */}
            <div className="session-editor-pane">
              {/* Editor Top Toolbar */}
              <div className="editor-toolbar">
                <select
                  value={language}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  className="language-selector"
                >
                  <option value="java">Java 17 (OpenJDK)</option>
                  <option value="python">Python 3.11 (Pyodide WASM)</option>
                  <option value="cpp">C++ (GCC/Clang)</option>
                  <option value="c">C (GCC)</option>
                </select>

                <div className="editor-actions" style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn-run-code"
                    onClick={runTests}
                    disabled={executing}
                  >
                    {executing ? "Compiling & Running..." : <><span>▶</span> Run Code</>}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (q) {
                        try {
                          localStorage.setItem(getDraftCodeKey(examId, q.id), codeRef.current || "");
                          localStorage.setItem(getDraftLangKey(examId, q.id), language);
                          alert("✓ Answer saved successfully for Problem " + (current + 1));
                        } catch {}
                      }
                    }}
                    disabled={executing}
                    style={{
                      background: "rgba(255, 255, 255, 0.08)",
                      color: "#E2E8F0",
                      border: "1px solid rgba(255, 255, 255, 0.15)",
                      borderRadius: "8px",
                      padding: "6px 14px",
                      fontSize: "12px",
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "6px"
                    }}
                  >
                    <span>💾</span> Save Answer
                  </button>
                </div>
              </div>

              {/* Monaco Code Editor */}
              <div style={{ flex: 1, minHeight: "360px" }}>
                <Editor
                  key={`${current}-${language}`}
                  height="100%"
                  language={monacoLang}
                  defaultValue={codeRef.current}
                  theme="vs-dark"
                  options={{
                    fontSize: 14,
                    fontFamily: "var(--font-mono, monospace)",
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    lineNumbers: "on",
                    wordWrap: "on",
                    wrappingIndent: "indent",
                    tabSize: 4
                  }}
                  onChange={(v) => {
                    const val = v || "";
                    codeRef.current = val;
                    if (q) {
                      try {
                        localStorage.setItem(getDraftCodeKey(examId, q.id), val);
                      } catch {}
                    }
                  }}
                />
              </div>

              {/* Resizable Test Case Splitter & Output Console */}
              <ResizableTestcaseSplitter
                height={resultsPanelHeight}
                onHeightChange={setResultsPanelHeight}
                minHeight={140}
                maxHeight={560}
                label={`Execution Results (${(q?.testCases || []).length || 5} Test Cases)`}
              />

              <div
                className="test-results-panel"
                style={{
                  height: `${resultsPanelHeight}px`,
                  maxHeight: `${resultsPanelHeight}px`,
                  overflowY: "auto"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                  <span style={{ fontSize: "12px", fontWeight: "700", color: "#94A3B8", textTransform: "uppercase" }}>
                    EXECUTION RESULTS {results.length > 0 && `(${passedCount}/${results.length} Passed)`}
                  </span>
                  {results.length > 0 && passedCount === results.length && (
                    <span style={{ fontSize: "12px", color: "#34D399", fontWeight: "700" }}>
                      ✓ All {results.length} Test Cases Passed!
                    </span>
                  )}
                </div>

                {results.length === 0 ? (
                  <div style={{ color: "#64748B", fontSize: "12px", padding: "10px 0" }}>
                    Click <strong>Run Code</strong> to execute and save your solution against all 5 calibrated test cases (including scale stress).
                  </div>
                ) : (
                  results.map((r, i) => {
                    const isTle = r.status === "TIME_LIMIT_EXCEEDED";
                    const tcItem = (q?.testCases || [])[i] || {};
                    const cat = (tcItem.category || "").toUpperCase();
                    const isStress = cat === "STRESS";
                    const isTrap = cat === "DEFECT_TRAP";
                    const isBoundary = cat === "BOUNDARY";

                    return (
                      <div
                        key={i}
                        className={`testcase-card ${r.passed ? "passed" : "failed"}`}
                        style={{
                          borderColor: isTle ? "rgba(245, 158, 11, 0.5)" : undefined,
                          background: isTle ? "rgba(245, 158, 11, 0.08)" : undefined
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontWeight: "700", color: isTle ? "#FBBF24" : (r.passed ? "#34D399" : "#F43F5E") }}>
                              {r.passed ? `✓ Test Case ${i + 1} Passed` : isTle ? `⏳ Test Case ${i + 1} TLE` : `✕ Test Case ${i + 1} Failed`}
                            </span>
                            {cat && (
                              <span
                                style={{
                                  fontSize: "10px",
                                  padding: "2px 6px",
                                  borderRadius: "4px",
                                  fontWeight: "700",
                                  background: isStress ? "rgba(245, 158, 11, 0.2)" : (isTrap ? "rgba(239, 68, 68, 0.2)" : (isBoundary ? "rgba(168, 85, 247, 0.2)" : "rgba(16, 185, 129, 0.2)")),
                                  color: isStress ? "#FBBF24" : (isTrap ? "#F87171" : (isBoundary ? "#C084FC" : "#34D399"))
                                }}
                              >
                                {cat}
                              </span>
                            )}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11px", color: "#94A3B8" }}>
                            {r.duration != null && <span>⚡ {r.duration}ms</span>}
                            <span>{tcItem.sample !== false ? "Sample" : "Hidden"}</span>
                          </div>
                        </div>
                        <div style={{ fontFamily: "monospace", color: "#CBD5E1", fontSize: "11px", display: "flex", flexDirection: "column", gap: "4px" }}>
                          {tcItem.input && (
                            <div>
                              <strong style={{ color: "#94A3B8" }}>Input:</strong>{" "}
                              <span>{formatTestCaseInputPreview(tcItem.input)}</span>
                            </div>
                          )}
                          <div>
                            <strong style={{ color: "#94A3B8" }}>Expected:</strong>{" "}
                            <span style={{ color: "#34D399" }}>{tcItem.expectedOutput || tcItem.output || "(empty)"}</span>
                          </div>
                          {r.output != null && (
                            <div>
                              <strong style={{ color: "#94A3B8" }}>Actual:</strong>{" "}
                              <span style={{ color: r.passed ? "#34D399" : "#F87171" }}>{r.output}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Floating Next Problem Switcher Button */}
              {current < questions.length - 1 && (
                <button
                  type="button"
                  onClick={() => handleSelectQuestion(current + 1)}
                  style={{
                    position: "fixed",
                    bottom: "24px",
                    right: "260px",
                    zIndex: 900,
                    background: "rgba(15, 23, 42, 0.9)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    borderRadius: "8px",
                    color: "#F8FAFC",
                    padding: "8px 16px",
                    fontSize: "12px",
                    fontWeight: 700,
                    cursor: "pointer",
                    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px"
                  }}
                >
                  Next Problem →
                </button>
              )}

              {/* Bottom Problem Progression Bar */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 20px",
                  background: "rgba(15, 23, 42, 0.8)",
                  borderTop: "1px solid rgba(255, 255, 255, 0.08)"
                }}
              >
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => handleSelectQuestion(Math.max(0, current - 1))}
                  disabled={current === 0}
                  style={{ padding: "8px 18px", fontSize: "0.85rem" }}
                >
                  ← Previous Problem
                </button>

                <div style={{ display: "flex", gap: "10px" }}>
                  {current < questions.length - 1 ? (
                    <button
                      type="button"
                      className="primary-btn"
                      onClick={nextQuestion}
                      style={{ padding: "8px 20px", fontSize: "0.85rem", background: "linear-gradient(135deg, #4F46E5, #6366F1)", border: "none" }}
                    >
                      Next Problem ({current + 2} of {questions.length}) →
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary-gradient"
                      onClick={submitExam}
                      disabled={submitting}
                      style={{ padding: "8px 24px", fontSize: "0.88rem" }}
                    >
                      {submitting ? "Evaluating Final Submission..." : "🚀 Submit Entire Examination"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Examination Result Modal */}
        {(virtualResult || submissionResult) && (() => {
          const activeRes = submissionResult || virtualResult;
          return (
            <div className="proctor-violation-modal" style={{ background: "rgba(10, 15, 29, 0.94)", backdropFilter: "blur(12px)", zIndex: 99999 }}>
              <div className="card" style={{ maxWidth: 540, width: "100%", padding: 36, textAlign: "center", border: "1px solid rgba(255, 255, 255, 0.15)", background: "rgba(15, 23, 42, 0.95)" }}>
                <div style={{ fontSize: "3.2rem", marginBottom: 10 }}>
                  {activeRes.isPass ? "🎉" : "💻"}
                </div>
                <div className="hero-badge" style={{ color: activeRes.isPass ? "#34D399" : "#FBBF24", borderColor: activeRes.isPass ? "rgba(52, 211, 153, 0.3)" : "rgba(251, 191, 36, 0.3)", marginBottom: 12 }}>
                  {submissionResult ? "Official Examination Complete" : "Virtual Coding Contest Complete"}
                </div>
                <h2 style={{ fontSize: "1.6rem", color: "#F8FAFC", marginBottom: 6 }}>
                  {activeRes.isPass ? "Examination Passed!" : "Submission Evaluated"}
                </h2>
                <p style={{ fontSize: "0.88rem", color: "#94A3B8", marginBottom: 24, lineHeight: "1.5" }}>
                  {activeRes.message}
                </p>

                <div
                  className="monitor-summary-grid"
                  style={{ gridTemplateColumns: "repeat(3, 1fr)", marginBottom: 24, textAlign: "center", background: "rgba(0,0,0,0.3)", padding: "14px", borderRadius: "10px" }}
                >
                  <div className="monitor-stat">
                    <span style={{ fontSize: "11px", color: "#64748B", textTransform: "uppercase" }}>Score</span>
                    <strong style={{ fontSize: "1.25rem", color: "#F8FAFC" }}>{activeRes.score} / {activeRes.totalMarks}</strong>
                  </div>
                  <div className="monitor-stat">
                    <span style={{ fontSize: "11px", color: "#64748B", textTransform: "uppercase" }}>Percentage</span>
                    <strong style={{ fontSize: "1.25rem", color: activeRes.isPass ? "#34D399" : "#F87171" }}>
                      {activeRes.percentage}%
                    </strong>
                  </div>
                  <div className="monitor-stat">
                    <span style={{ fontSize: "11px", color: "#64748B", textTransform: "uppercase" }}>Standing</span>
                    <strong style={{ fontSize: "1.25rem", color: activeRes.isPass ? "#34D399" : "#F87171" }}>
                      {activeRes.isPass ? "Passed" : "Needs Practice"}
                    </strong>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => navigate("/results")}
                    style={{ padding: "10px 22px", fontWeight: 700 }}
                  >
                    View Performance Transcript
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => navigate("/dashboard")}
                    style={{ padding: "10px 22px" }}
                  >
                    Dashboard
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </ActiveExamGuard>
  );
}
