import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import Editor from "@monaco-editor/react";
import Client from "../../shared/api/Client";
import { executeWasmOrFallback, warmupWasmRuntimes } from "./wasm/wasmRunner";
import { isWasmCached, precacheLanguage, getDetailedCacheStats } from "./wasm/wasmCacheService";
import ResizableTestcaseSplitter from "./components/ResizableTestcaseSplitter";
import { clearExamSecurityStorage } from "../proctoring/ProctoringOverlay";
import ActiveExamGuard, { releaseGlobalActiveExamLock } from "./ActiveExamGuard";
import useLiveExamProctoring from "./useLiveExamProctoring";
import LiveExamOverlays from "./LiveExamOverlays";
import Logo from "../../shared/components/Logo";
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

const PROVIDER_LABELS = {
  "local-sandbox": "Local Server Sandbox",
  "wasm-local": "Browser WASM Engine",
  "transpiler-local": "Browser JS Transpiler",
  onecompiler: "OneCompiler Cloud",
  jdoodle: "JDoodle Cloud"
};

export default function CodingExam() {
  const autoSubmittedRef = useRef(false);
  const scoreRef = useRef(0);
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const isVirtual = searchParams.get("virtual") === "true";

  const navigate = useNavigate();

  const [language, setLanguage] = useState("java");
  const [questions, setQuestions] = useState([]);
  const [exam, setExam] = useState(null);
  const [current, setCurrent] = useState(0);
  const [codePerQuestion, setCodePerQuestion] = useState({});
  const [langPerQuestion, setLangPerQuestion] = useState({});
  const [resultsPerQuestion, setResultsPerQuestion] = useState({});
  const [savedPerQuestion, setSavedPerQuestion] = useState({});
  const codeRef = useRef(BOILERPLATES.java);
  const [score, setScore] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [virtualResult, setVirtualResult] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);
  const [resultsPanelHeight, setResultsPanelHeight] = useState(240);

  // Admin Primary Compiler Priority Chain
  const [primaryProvider, setPrimaryProvider] = useState("local-sandbox");
  const [priorityChain, setPriorityChain] = useState(["local-sandbox", "wasm-local", "transpiler-local", "onecompiler", "jdoodle"]);

  // WASM Multi-Language In-Browser Cache States
  const [wasmReady, setWasmReady] = useState(false);
  const [wasmProgress, setWasmProgress] = useState(0);
  const [wasmStats, setWasmStats] = useState(null);
  const [wasmMessage, setWasmMessage] = useState("Checking in-browser WASM compilers...");

  // Live Timing States
  const [timeSpentPerQuestion, setTimeSpentPerQuestion] = useState({});
  const [totalSessionSeconds, setTotalSessionSeconds] = useState(0);

  const q = questions[current] || null;
  const currentCode = q ? (codePerQuestion[q.id] ?? BOILERPLATES[language]) : "";
  const results = q ? (resultsPerQuestion[q.id] || []) : [];

  const saveCurrentDraftLocally = useCallback(() => {
    if (!q) return;
    try {
      localStorage.setItem(getDraftCodeKey(examId, q.id), codeRef.current || "");
      localStorage.setItem(getDraftLangKey(examId, q.id), language);
    } catch (err) {
      console.warn("Draft save notice:", err);
    }
  }, [examId, language, q]);

  const clearAllLocalDrafts = useCallback(() => {
    clearCodingExamCache(examId, questions);
  }, [examId, questions]);

  const {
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
    finalizeAsTerminated
  } = useLiveExamProctoring({
    exam,
    examId,
    isVirtual,
    onBeforeOfflineExit: saveCurrentDraftLocally,
    onClearExamCache: clearAllLocalDrafts
  });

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

  // Per-Question Live Timer & Session Clock (Ticks ONLY when active, unheld, and not concluded)
  useEffect(() => {
    if (!q || coordinatorHold || terminatedInfo || virtualResult || submissionResult || sessionReplaced) return;
    const interval = setInterval(() => {
      setTimeSpentPerQuestion((prev) => ({
        ...prev,
        [q.id]: (prev[q.id] || 0) + 1
      }));
      setTotalSessionSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [q, coordinatorHold, terminatedInfo, virtualResult, submissionResult, sessionReplaced]);

  // Fetch Admin-Configured Primary Compiler & Priority Chain
  useEffect(() => {
    async function loadCompilerConfig() {
      try {
        const res = await Client.get("/code-execution/priority-chain");
        if (res.data?.primaryProvider) {
          setPrimaryProvider(res.data.primaryProvider);
        }
        if (Array.isArray(res.data?.priorityChain) && res.data.priorityChain.length > 0) {
          setPriorityChain(res.data.priorityChain);
        }
      } catch (err) {
        console.warn("Compiler priority fetch fallback to default:", err?.message);
      }
    }
    loadCompilerConfig();
  }, []);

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

  const submitExam = useCallback(
    async (terminationReason = null) => {
      if (submitting || terminatedInfo) return;

      try {
        setSubmitting(true);

        if (document.fullscreenElement) {
          try {
            await document.exitFullscreen();
          } catch (err) {
            console.warn("Fullscreen exit notice:", err);
          }
        }

        if (isVirtual) {
          const res = await Client.post(`/student/exams/${examId}/virtual-submit`, {
            score: scoreRef.current
          });
          clearCodingExamCache(examId, questions);
          releaseGlobalActiveExamLock();
          setVirtualResult(res.data);
        } else {
          const res = await Client.post(
            `/student/exams/${examId}/coding-submit`,
            { score: scoreRef.current },
            { headers: getTabHeaders() }
          );

          if (res.data?.terminated || terminationReason) {
            await finalizeAsTerminated({
              reason: terminationReason || res.data?.message || "Exam Terminated & Auto-Submitted.",
              score: res.data?.score ?? scoreRef.current,
              totalMarks: exam?.totalMarks ?? 100
            });
            return;
          }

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
            isTerminated: false,
            message:
              "Assessment evaluation complete! Your solution was processed using the configured compiler engine, and an official score evaluation has been archived."
          });
        }
      } catch (error) {
        console.error(error);
        if (terminationReason) {
          await finalizeAsTerminated({
            reason: terminationReason,
            score: scoreRef.current,
            totalMarks: exam?.totalMarks ?? 100
          });
        } else {
          alert("Unable to submit coding exam. Please verify your connection.");
        }
      } finally {
        setSubmitting(false);
      }
    },
    [exam, examId, finalizeAsTerminated, getTabHeaders, isVirtual, questions, submitting, terminatedInfo]
  );

  // Sync score state cleanly with backend telemetry
  useEffect(() => {
    scoreRef.current = score;
    if (exam && !isVirtual && !terminatedInfo && !sessionReplaced) {
      Client.post(
        `/student/exams/${examId}/coding-progress`,
        { score },
        { headers: getTabHeaders() }
      ).catch(() => {});
    }
  }, [exam, examId, getTabHeaders, isVirtual, score, sessionReplaced, terminatedInfo]);

  // Load Exam and Questions
  useEffect(() => {
    warmupWasmRuntimes().catch(() => {});
    async function startCodingExam() {
      try {
        let qList = [];
        if (isVirtual) {
          const startResponse = await Client.post(`/student/exams/${examId}/virtual-start`);
          const questionsResponse = await Client.get(`/student/exams/${examId}/coding-questions?virtual=true`);
          qList = questionsResponse.data || [];
          setExam(startResponse.data.exam);
          setRemainingSeconds(startResponse.data.remainingSeconds);
          setQuestions(qList);
        } else {
          const startResponse = await Client.post(`/student/exams/${examId}/start`);
          const questionsResponse = await Client.get(`/student/exams/${examId}/coding-questions`);
          qList = questionsResponse.data || [];
          setExam(startResponse.data.exam);
          syncFromStartResponse(startResponse.data);
          setQuestions(qList);
        }

        // Restore drafts for all questions
        if (qList.length > 0) {
          const restoredCodes = {};
          const restoredLangs = {};
          const restoredResults = {};
          let restoredScore = 0;

          qList.forEach((item) => {
            const cLang = localStorage.getItem(getDraftLangKey(examId, item.id)) || "java";
            const cCode = localStorage.getItem(getDraftCodeKey(examId, item.id));
            const cResRaw = localStorage.getItem(getDraftResultsKey(examId, item.id));
            restoredLangs[item.id] = cLang;
            restoredCodes[item.id] = cCode != null ? cCode : BOILERPLATES[cLang] || BOILERPLATES.java;
            if (cResRaw) {
              try {
                const parsed = JSON.parse(cResRaw);
                if (Array.isArray(parsed)) {
                  restoredResults[item.id] = parsed;
                  if (parsed.length > 0 && parsed.every((r) => r.passed)) {
                    restoredScore += item.marks || 0;
                  }
                }
              } catch (err) {
                console.warn("Draft results parse notice:", err);
              }
            }
          });

          setLangPerQuestion(restoredLangs);
          setCodePerQuestion(restoredCodes);
          setResultsPerQuestion(restoredResults);

          const firstQ = qList[0];
          const firstLang = restoredLangs[firstQ.id] || "java";
          setLanguage(firstLang);
          codeRef.current = restoredCodes[firstQ.id] || BOILERPLATES[firstLang] || BOILERPLATES.java;
          setScore(restoredScore);
          scoreRef.current = restoredScore;
        }
      } catch (error) {
        console.error(error);
        const msg = typeof error.response?.data === "string" ? error.response.data : error.response?.data?.code;
        if (msg === "SESSION_WAITING") {
          alert("You are currently placed on hold by the coordinator. Please wait for your coordinator to resume your exam.");
          navigate("/dashboard");
        } else if (msg === "EXAM_TERMINATED_BY_COORDINATOR") {
          alert("Your exam was terminated and auto-submitted by the coordinator.");
          navigate("/results");
        } else if (msg === "RECONNECT_LIMIT_REACHED") {
          alert("Maximum 3 reconnect attempts exceeded. Your saved progress has been auto-submitted.");
          navigate("/results");
        } else if (msg === "EXAM_INACTIVE_SUBMITTED" || msg === "EXAM_TIME_OVER_SUBMITTED") {
          alert("Your exam has already been submitted using your saved progress.");
          navigate("/results");
        } else {
          alert("Unable to start coding exam. Please verify your connection.");
          navigate("/dashboard");
        }
      }
    }

    startCodingExam();
  }, [examId, isVirtual, navigate, setRemainingSeconds, syncFromStartResponse]);

  const handleSelectQuestion = useCallback(
    (targetIdx) => {
      if (targetIdx === current || !questions[targetIdx]) return;

      const currentQ = questions[current];
      if (currentQ) {
        try {
          localStorage.setItem(getDraftCodeKey(examId, currentQ.id), codeRef.current || "");
          localStorage.setItem(getDraftLangKey(examId, currentQ.id), language);
        } catch (err) {
          console.warn("Draft switch save notice:", err);
        }
      }

      const targetQ = questions[targetIdx];
      const targetLang = langPerQuestion[targetQ.id] || localStorage.getItem(getDraftLangKey(examId, targetQ.id)) || "java";
      const targetCode =
        codePerQuestion[targetQ.id] ??
        localStorage.getItem(getDraftCodeKey(examId, targetQ.id)) ??
        BOILERPLATES[targetLang] ??
        BOILERPLATES.java;

      setLanguage(targetLang);
      codeRef.current = targetCode;
      setCurrent(targetIdx);
    },
    [codePerQuestion, current, examId, langPerQuestion, language, questions]
  );

  function handleLanguageChange(newLang) {
    setLanguage(newLang);
    const newCode = BOILERPLATES[newLang] || BOILERPLATES.java;
    codeRef.current = newCode;
    if (q) {
      setLangPerQuestion((prev) => ({ ...prev, [q.id]: newLang }));
      setCodePerQuestion((prev) => ({ ...prev, [q.id]: newCode }));
      setResultsPerQuestion((prev) => ({ ...prev, [q.id]: [] }));
      try {
        localStorage.setItem(getDraftLangKey(examId, q.id), newLang);
        localStorage.setItem(getDraftCodeKey(examId, q.id), newCode);
        localStorage.removeItem(getDraftResultsKey(examId, q.id));
      } catch (err) {
        console.warn("Language draft save notice:", err);
      }
    }
  }

  function handleCodeChange(val) {
    const next = val || "";
    codeRef.current = next;
    if (q) {
      setCodePerQuestion((prev) => ({ ...prev, [q.id]: next }));
      try {
        localStorage.setItem(getDraftCodeKey(examId, q.id), next);
      } catch (err) {
        console.warn("Code draft save notice:", err);
      }
    }
  }

  function handleSaveAnswer() {
    if (!q || coordinatorHold) return;
    saveCurrentDraftLocally();
    setSavedPerQuestion((prev) => ({ ...prev, [q.id]: true }));
    if (!isVirtual) {
      Client.post(
        `/student/exams/${examId}/coding-progress`,
        { score: scoreRef.current },
        { headers: getTabHeaders() }
      ).catch(() => {});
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

  async function runCodeWithAdminPrimaryCompiler(input) {
    const cleanedCode = (codeRef.current || "").trim();
    const normalizedStdin = normalizeInputString(input);
    const orderedChain = [primaryProvider, ...priorityChain.filter((p) => p !== primaryProvider)];

    let lastRes = null;
    for (const provider of orderedChain) {
      const execData = await executeWasmOrFallback(cleanedCode, normalizedStdin, language, provider);
      lastRes = execData;
      const isInfraFailure =
        execData?.executionType === "SERVER-FAILED" ||
        execData?.executionType === "SERVER-FALLBACK-FAILED" ||
        String(execData?.statusCode) === "500";
      if (!isInfraFailure) {
        return execData;
      }
    }
    return lastRes;
  }

  async function runTests() {
    if (!q || !q.testCases || q.testCases.length === 0 || executing || coordinatorHold) {
      return;
    }

    try {
      setExecuting(true);
      const res = [];

      for (let i = 0; i < q.testCases.length; i++) {
        if (i > 0) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }

        const t = q.testCases[i];
        const rawInputVal = t.input != null ? t.input : "";
        const inputVal = normalizeInputString(rawInputVal);
        const expectedVal = normalizeOutputForComparison(t.expectedOutput || t.output || "");
        const startedAt = Date.now();

        try {
          const execData = await runCodeWithAdminPrimaryCompiler(inputVal);
          const duration = execData?.cpuTime
            ? parseInt(String(execData.cpuTime).replace(/[^\d]/g, ""), 10) || Date.now() - startedAt
            : Date.now() - startedAt;
          const rawStdout = execData?.stdout || execData?.output || "";
          const rawError = execData?.error || "";
          const statusCode = String(execData?.statusCode || "200");
          const actualVal = normalizeOutputForComparison(rawStdout);

          const isTle =
            String(execData?.error || "").toLowerCase().includes("time limit") ||
            String(execData?.output || "").toLowerCase().includes("time limit") ||
            duration >= 3000;

          const hasFatalError =
            rawError &&
            (rawError.toLowerCase().includes("error") ||
              rawError.toLowerCase().includes("exception") ||
              rawError.toLowerCase().includes("fatal"));

          const isCrash =
            isTle ||
            statusCode !== "200" ||
            rawStdout.includes("Exception in thread") ||
            rawStdout.includes("NoSuchElementException") ||
            rawStdout.includes("NullPointerException") ||
            rawStdout.includes("Traceback (most recent call last)") ||
            rawStdout.includes("Segmentation fault") ||
            rawStdout.includes("core dumped") ||
            (hasFatalError && expectedVal !== "" && !actualVal);

          const ok = !isCrash && actualVal === expectedVal;

          let statusType = "PASS";
          if (isTle) {
            statusType = "TIME_LIMIT_EXCEEDED";
          } else if (isCrash) {
            statusType = "RUNTIME_ERROR";
          } else if (!ok) {
            statusType = "WRONG_ANSWER";
          }

          res.push({
            caseNum: i + 1,
            isSample: t.sample !== false,
            category: t.category || "",
            input: inputVal,
            expected: expectedVal !== "" ? expectedVal : "(empty)",
            actual: isCrash ? rawStdout || rawError || "Runtime Error (Crash)" : actualVal !== "" ? actualVal : "(empty)",
            status: statusType,
            passed: ok,
            duration,
            provider: execData?.providerUsed || execData?.executionType || primaryProvider
          });
        } catch (err) {
          const errMsg = err?.response?.data?.message || err?.userMessage || err?.message || "Execution / Compilation Error";
          const isRateLimit = String(errMsg).includes("429") || String(errMsg).toLowerCase().includes("limit");
          res.push({
            caseNum: i + 1,
            isSample: t.sample !== false,
            category: t.category || "",
            input: inputVal,
            expected: expectedVal !== "" ? expectedVal : "(empty)",
            actual: isRateLimit ? "⚠️ Daily API Limit Reached (429)" : errMsg,
            status: "ERROR",
            passed: false,
            duration: Date.now() - startedAt,
            provider: primaryProvider
          });
        }
      }

      const nextResultsMap = { ...resultsPerQuestion, [q.id]: res };
      setResultsPerQuestion(nextResultsMap);

      try {
        localStorage.setItem(getDraftResultsKey(examId, q.id), JSON.stringify(res));
      } catch (err) {
        console.warn("Results draft save notice:", err);
      }

      // Recompute total score across all questions cleanly (never double-count on repeat runs)
      const recalculatedScore = questions.reduce((sum, item) => {
        const itemRes = nextResultsMap[item.id];
        if (Array.isArray(itemRes) && itemRes.length > 0 && itemRes.every((r) => r.passed)) {
          return sum + (item.marks || 0);
        }
        return sum;
      }, 0);
      setScore(recalculatedScore);
    } catch (err) {
      console.error("Test execution failed", err);
    } finally {
      setExecuting(false);
    }
  }

  if (!q || !exam) {
    return (
      <div className="adaptive-session-container" style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: "32px", marginBottom: "12px" }}>⚡</div>
          <h3 style={{ color: "#F8FAFC", margin: 0 }}>
            {isVirtual ? "Loading Virtual Contest IDE..." : "Loading Coding Assessment..."}
          </h3>
          <p style={{ color: "#94A3B8", fontSize: "14px", marginTop: "6px" }}>
            Syncing primary compiler engine ({PROVIDER_LABELS[primaryProvider] || primaryProvider}) and testcase suites.
          </p>
        </div>
      </div>
    );
  }

  const passedCount = results.filter((r) => r.passed).length;
  const allCurrentPassed = results.length > 0 && passedCount === results.length;
  const monacoLang = language === "cpp" || language === "c" ? "cpp" : language;

  return (
    <ActiveExamGuard examId={exam?.id || examId} examType="CODING_EXAM" title={exam?.title || "Coding Exam"}>
      <div className="adaptive-session-container">
        <LiveExamOverlays
          sessionReplaced={sessionReplaced}
          coordinatorMessage={coordinatorMessage}
          onDismissMessage={() => setCoordinatorMessage(null)}
          coordinatorHold={coordinatorHold}
          holdMessage={holdMessage}
          terminatedInfo={terminatedInfo}
        />

        {/* Shared AI Proctoring Overlay */}
        {!submissionResult && !virtualResult && !terminatedInfo && !sessionReplaced && (
          <Suspense fallback={null}>
            <ProctoringOverlay
              examId={exam.id}
              paused={coordinatorHold}
              isVirtual={isVirtual}
              initialStrikes={strikeCount}
              tabToken={tabToken}
              onStrikeUpdate={setStrikeCount}
              getLatestSubmissionData={() => ({ score: scoreRef.current })}
              onTerminate={(reason, serverData) => {
                if (isVirtual) {
                  autoSubmittedRef.current = true;
                  submitExam(reason || "Virtual contest concluded due to proctoring limit.");
                  return;
                }
                finalizeAsTerminated({
                  reason: serverData?.reason || reason || "Exam Terminated & Auto-Submitted due to proctoring violation limits.",
                  score: serverData?.score ?? scoreRef.current,
                  totalMarks: serverData?.totalMarks ?? exam?.totalMarks ?? 100
                });
              }}
            />
          </Suspense>
        )}

        {/* Adaptive-Style Header Bar */}
        <div className="session-header-bar">
          <div className="session-header-left">
            <Link to="/dashboard" style={{ display: "flex", alignItems: "center", textDecoration: "none" }}>
              <Logo size={28} />
            </Link>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <h2 className="session-title">{exam.title}</h2>
                {isVirtual ? (
                  <span className="adaptive-badge-ai" style={{ background: "rgba(99, 102, 241, 0.2)", color: "#818CF8", borderColor: "#6366F1" }}>
                    🚀 Virtual Contest
                  </span>
                ) : (
                  <span className="adaptive-badge-ai">Institutional Exam</span>
                )}
              </div>
              <span style={{ fontSize: "11px", color: "#94A3B8" }}>
                Problem {current + 1} of {questions.length} · Score: {score} / {exam.totalMarks || 100} Marks
              </span>
            </div>
          </div>

          {/* Step Tabs */}
          <div className="session-step-tabs">
            {questions.map((item, idx) => {
              const itemRes = resultsPerQuestion[item.id] || [];
              const hasResults = itemRes.length > 0;
              const curPassed = hasResults ? itemRes.filter((r) => r.passed).length : 0;
              const totalCount = (item.testCases || []).length || 5;
              const isPassed = hasResults && curPassed === totalCount;
              const isSaved = Boolean(savedPerQuestion[item.id]);

              return (
                <button
                  key={item.id || idx}
                  type="button"
                  className={`step-tab-btn ${current === idx ? "active" : ""} ${isSaved || isPassed ? (isPassed ? "passed" : "partial") : ""}`}
                  onClick={() => handleSelectQuestion(idx)}
                  style={{ display: "flex", alignItems: "center", gap: "6px" }}
                >
                  Problem {idx + 1}
                  {hasResults ? (
                    <span style={{ fontSize: "10px", fontWeight: "700", color: isPassed ? "#34D399" : "#FBBF24" }}>
                      ({curPassed}/{totalCount})
                    </span>
                  ) : isSaved ? (
                    <span>✓</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {!isVirtual && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: strikeCount >= 2 ? "rgba(239, 68, 68, 0.2)" : "rgba(30, 41, 59, 0.8)",
                  border: `1px solid ${strikeCount >= 2 ? "#EF4444" : "rgba(255, 255, 255, 0.12)"}`,
                  borderRadius: "10px",
                  padding: "6px 10px",
                  fontSize: "12px",
                  fontWeight: "700",
                  color: strikeCount >= 2 ? "#FCA5A5" : "#CBD5E1"
                }}
              >
                <span>⚠️ Strikes: <strong>{strikeCount} / 3</strong></span>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: disconnectCount >= 3 ? "rgba(239, 68, 68, 0.2)" : "rgba(30, 41, 59, 0.8)",
                  border: `1px solid ${disconnectCount >= 3 ? "#EF4444" : "rgba(255, 255, 255, 0.12)"}`,
                  borderRadius: "10px",
                  padding: "6px 10px",
                  fontSize: "12px",
                  fontWeight: "700",
                  color: disconnectCount >= 3 ? "#FCA5A5" : "#CBD5E1"
                }}
              >
                <span>🔄 Re-entry: <strong>{disconnectCount} / {maxDisconnects}</strong></span>
              </div>
            </div>
          )}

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
              ⏳ Left: {formatTimer(remainingSeconds != null ? remainingSeconds : exam.duration * 60 - totalSessionSeconds)}
            </span>
          </div>

          <button
            className="btn-primary-gradient"
            style={{ padding: "8px 20px", fontSize: "13px", fontWeight: 700 }}
            onClick={() => submitExam()}
            disabled={submitting || coordinatorHold}
          >
            {submitting ? "Submitting..." : isVirtual ? "🚀 Finish Contest" : "🚀 Submit Exam"}
          </button>
        </div>

        {/* Admin Primary Compiler & WASM Cache Status Banner */}
        <div
          style={{
            background: wasmReady ? "rgba(16, 185, 129, 0.08)" : "rgba(99, 102, 241, 0.12)",
            borderBottom: `1px solid ${wasmReady ? "rgba(16, 185, 129, 0.25)" : "rgba(99, 102, 241, 0.3)"}`,
            padding: "6px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "12px",
            color: wasmReady ? "#34D399" : "#E2E8F0",
            flexWrap: "wrap",
            gap: "8px"
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: "11px",
                padding: "2px 8px",
                borderRadius: "4px",
                background: "rgba(124, 58, 237, 0.2)",
                border: "1px solid rgba(167, 139, 250, 0.4)",
                color: "#DDD6FE",
                fontWeight: 700
              }}
            >
              ⚙️ Primary Compiler: {PROVIDER_LABELS[primaryProvider] || primaryProvider}
            </span>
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

        {/* Main Split Layout (Exact Adaptive Exam Layout) */}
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

            {/* Test Cases Overview */}
            <div style={{ marginTop: "24px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                <h4 style={{ fontSize: "14px", color: "#94A3B8", margin: 0, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                  Test Cases ({(q.testCases || []).length} Total)
                </h4>
                <span style={{ fontSize: "11px", color: "#64748B" }}>Calibrated Evaluation Suite</span>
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
                              color: isStress ? "#FBBF24" : isTrap ? "#F87171" : isBoundary ? "#C084FC" : "#34D399"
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
                        Input:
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
                        Expected Output:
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

          {/* Right Code Editor Pane */}
          <div className="session-editor-pane">
            <div className="editor-toolbar">
              <select
                value={language}
                onChange={(e) => handleLanguageChange(e.target.value)}
                className="language-selector"
                disabled={coordinatorHold}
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
                  disabled={executing || coordinatorHold}
                >
                  {executing ? `Running (${PROVIDER_LABELS[primaryProvider] || primaryProvider})...` : <><span>▶</span> Run Code</>}
                </button>
                <button
                  type="button"
                  onClick={handleSaveAnswer}
                  disabled={executing || coordinatorHold}
                  style={{
                    background: savedPerQuestion[q.id] ? "rgba(16, 185, 129, 0.18)" : "rgba(255, 255, 255, 0.08)",
                    color: savedPerQuestion[q.id] ? "#34D399" : "#E2E8F0",
                    border: `1px solid ${savedPerQuestion[q.id] ? "rgba(16, 185, 129, 0.4)" : "rgba(255, 255, 255, 0.15)"}`,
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
                  <span>💾</span>
                  {savedPerQuestion[q.id] ? "Answer Saved ✓" : "Save Answer"}
                </button>
              </div>
            </div>

            {/* Monaco Editor */}
            <div style={{ flex: 1, position: "relative", minHeight: "340px" }}>
              <Editor
                height="100%"
                language={monacoLang}
                theme="vs-dark"
                value={currentCode}
                onChange={handleCodeChange}
                options={{
                  readOnly: coordinatorHold || Boolean(terminatedInfo),
                  fontSize: 13,
                  fontFamily: "'Fira Code', 'Courier New', monospace",
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  tabSize: 4
                }}
              />
            </div>

            {/* Resizable Splitter */}
            <ResizableTestcaseSplitter
              height={resultsPanelHeight}
              onHeightChange={setResultsPanelHeight}
              minHeight={140}
              maxHeight={560}
              label={`Execution Results (${(q?.testCases || []).length || 5} Test Cases)`}
            />

            {/* Test Results Output Panel */}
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
                  Execution Results {results.length > 0 && `(${passedCount}/${results.length} Passed)`}
                </span>
                {allCurrentPassed && (
                  <span style={{ fontSize: "12px", color: "#34D399", fontWeight: "700" }}>
                    ✓ All {results.length} Test Cases Passed!
                  </span>
                )}
              </div>

              {results.length === 0 ? (
                <div style={{ color: "#64748B", fontSize: "12px", padding: "10px 0" }}>
                  Click <strong>Run Code</strong> to execute and validate your solution via{" "}
                  <strong>{PROVIDER_LABELS[primaryProvider] || primaryProvider}</strong>.
                </div>
              ) : (
                results.map((r, i) => {
                  const isTle = r.status === "TIME_LIMIT_EXCEEDED" || (r.duration != null && r.duration >= 3000);
                  const cat = (r.category || "").toUpperCase();
                  const isStress = cat === "STRESS" || cat === "SCALE_STRESS";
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
                          <span style={{ fontWeight: "700", color: isTle ? "#FBBF24" : r.passed ? "#34D399" : "#F43F5E" }}>
                            {r.passed ? `✓ Test Case ${r.caseNum} Passed` : isTle ? `⏳ Test Case ${r.caseNum} TLE` : `✕ Test Case ${r.caseNum} Failed`}
                          </span>
                          {cat && (
                            <span
                              style={{
                                fontSize: "10px",
                                padding: "2px 6px",
                                borderRadius: "4px",
                                fontWeight: "700",
                                background: isStress ? "rgba(245, 158, 11, 0.2)" : isTrap ? "rgba(239, 68, 68, 0.2)" : isBoundary ? "rgba(168, 85, 247, 0.2)" : "rgba(16, 185, 129, 0.2)",
                                color: isStress ? "#FBBF24" : isTrap ? "#F87171" : isBoundary ? "#C084FC" : "#34D399"
                              }}
                            >
                              {cat}
                            </span>
                          )}
                          {isTle && (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: "800",
                                background: "#B45309",
                                color: "#FEF3C7",
                                padding: "2px 8px",
                                borderRadius: "4px"
                              }}
                            >
                              ⏳ 408 TLE
                            </span>
                          )}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11px", color: "#94A3B8" }}>
                          {r.provider && (
                            <span style={{ color: "#A78BFA", fontWeight: 600 }}>{r.provider}</span>
                          )}
                          {r.duration != null && <span>⚡ {r.duration}ms</span>}
                          <span>{r.isSample ? "Sample" : "Hidden"}</span>
                        </div>
                      </div>
                      <div style={{ fontFamily: "monospace", color: "#CBD5E1", fontSize: "11px", display: "flex", flexDirection: "column", gap: "4px" }}>
                        {r.input && (
                          <div>
                            <strong style={{ color: "#94A3B8" }}>Input:</strong>{" "}
                            <span>{formatTestCaseInputPreview(r.input)}</span>
                          </div>
                        )}
                        <div>
                          <strong style={{ color: "#94A3B8" }}>Expected:</strong>{" "}
                          <span style={{ color: "#34D399" }}>{r.expected}</span>
                        </div>
                        <div>
                          <strong style={{ color: "#94A3B8" }}>Your Output:</strong>{" "}
                          <span style={{ color: isTle ? "#FBBF24" : r.passed ? "#34D399" : "#F87171" }}>
                            {r.actual}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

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
                    onClick={() => handleSelectQuestion(current + 1)}
                    style={{ padding: "8px 20px", fontSize: "0.85rem", background: "linear-gradient(135deg, #4F46E5, #6366F1)", border: "none" }}
                  >
                    Next Problem ({current + 2} of {questions.length}) →
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-primary-gradient"
                    onClick={() => submitExam()}
                    disabled={submitting || coordinatorHold}
                    style={{ padding: "8px 24px", fontSize: "0.88rem" }}
                  >
                    {submitting ? "Evaluating Final Submission..." : "🚀 Submit Entire Examination"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Examination Result Modal (Normal / Virtual Submission) */}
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
