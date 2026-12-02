import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Client from "../../shared/api/Client";
import CountDownTimer from "./CountDownTimer";
import { clearExamSecurityStorage } from "../proctoring/ProctoringOverlay";
import ActiveExamGuard, { releaseGlobalActiveExamLock } from "./ActiveExamGuard";
import useLiveExamProctoring from "./useLiveExamProctoring";
import LiveExamOverlays from "./LiveExamOverlays";
import Logo from "../../shared/components/Logo";
import "../adaptive/adaptive.css";
import "../../App.css";

const ProctoringOverlay = lazy(() => import("../proctoring/ProctoringOverlay"));

function getMcqDraftKey(examId) {
  return `proctorx_mcq_draft_${examId}`;
}

export default function StartExam() {
  const autoSubmittedRef = useRef(false);
  const answersRef = useRef({});
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const isVirtual = searchParams.get("virtual") === "true";

  const navigate = useNavigate();

  const [exam, setExam] = useState(null);
  const [answers, setAnswers] = useState({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [virtualResult, setVirtualResult] = useState(null);
  const [timeSpentPerQuestion, setTimeSpentPerQuestion] = useState({});
  const [totalSessionSeconds, setTotalSessionSeconds] = useState(0);

  const clearMcqDraft = useCallback(() => {
    try {
      localStorage.removeItem(getMcqDraftKey(examId));
      if (exam?.id) localStorage.removeItem(getMcqDraftKey(exam.id));
    } catch (err) {
      console.warn("Draft clear notice:", err);
    }
  }, [exam, examId]);

  const saveMcqDraft = useCallback(() => {
    try {
      localStorage.setItem(getMcqDraftKey(examId), JSON.stringify(answersRef.current || {}));
    } catch (err) {
      console.warn("Draft save notice:", err);
    }
  }, [examId]);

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
    onBeforeOfflineExit: saveMcqDraft,
    onClearExamCache: clearMcqDraft
  });

  // Load Exam Session
  useEffect(() => {
    if (isVirtual) {
      Client.post(`/student/exams/${examId}/virtual-start`)
        .then((res) => {
          setExam(res.data.exam);
          setRemainingSeconds(res.data.remainingSeconds);
          setLoading(false);
        })
        .catch((err) => {
          console.error("Virtual exam load error", err);
          alert("Unable to load virtual contest assessment.");
          navigate("/exams/today");
        });
    } else {
      Client.post(`/student/exams/${examId}/start`)
        .then((res) => {
          setExam(res.data.exam);
          syncFromStartResponse(res.data);

          let initialAnswers = {};
          if (res.data.savedAnswers && typeof res.data.savedAnswers === "object") {
            initialAnswers = { ...res.data.savedAnswers };
          }
          try {
            const draftRaw = localStorage.getItem(getMcqDraftKey(examId));
            if (draftRaw) {
              const draftParsed = JSON.parse(draftRaw);
              if (draftParsed && typeof draftParsed === "object") {
                initialAnswers = { ...initialAnswers, ...draftParsed };
              }
            }
          } catch (err) {
            console.warn("Draft restore notice:", err);
          }

          answersRef.current = initialAnswers;
          setAnswers(initialAnswers);
          setLoading(false);
        })
        .catch((err) => {
          console.error("Exam load error", err);
          const msg = typeof err.response?.data === "string" ? err.response.data : err.response?.data?.code;
          if (msg === "SESSION_WAITING") {
            alert("You are currently placed on hold by the coordinator. Please wait for your coordinator to resume your exam.");
          } else if (msg === "EXAM_TERMINATED_BY_COORDINATOR") {
            alert("Your exam was terminated and auto-submitted by the coordinator.");
            navigate("/results");
            return;
          } else if (msg === "RECONNECT_LIMIT_REACHED") {
            alert("Maximum 3 reconnect attempts exceeded. Your saved progress has been auto-submitted.");
            navigate("/results");
            return;
          } else if (msg === "EXAM_INACTIVE_SUBMITTED" || msg === "EXAM_TIME_OVER_SUBMITTED") {
            alert("Your exam has been submitted using your saved progress.");
            navigate("/results");
            return;
          } else {
            alert("Unable to load exam or exam already submitted.");
          }
          navigate("/dashboard");
        });
    }
  }, [examId, isVirtual, navigate, setRemainingSeconds, syncFromStartResponse]);

  // Live per-question & elapsed clock (pauses on coordinator hold or termination)
  const currentQ = exam?.questions?.[currentQuestionIndex] || null;
  useEffect(() => {
    if (!currentQ || coordinatorHold || terminatedInfo || virtualResult || sessionReplaced) return;
    const interval = setInterval(() => {
      setTimeSpentPerQuestion((prev) => ({
        ...prev,
        [currentQ.id]: (prev[currentQ.id] || 0) + 1
      }));
      setTotalSessionSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [coordinatorHold, currentQ, sessionReplaced, terminatedInfo, virtualResult]);

  function formatTimer(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function handleOptionChange(questionId, option) {
    if (coordinatorHold || terminatedInfo || sessionReplaced) return;
    setAnswers((prev) => {
      const nextAnswers = { ...prev, [questionId]: option };
      answersRef.current = nextAnswers;
      saveMcqDraft();
      if (!isVirtual) {
        Client.post(
          `/student/exams/${examId}/progress`,
          { answers: nextAnswers },
          { headers: getTabHeaders() }
        ).catch(() => {});
      }
      return nextAnswers;
    });
  }

  async function handleSubmit(terminationReason = null) {
    if (submitting || terminatedInfo) return;
    setShowSubmitModal(false);

    if (Object.keys(answersRef.current).length !== (exam?.questions || []).length) {
      if (!autoSubmittedRef.current && !terminationReason) {
        const confirmIncomplete = window.confirm(
          `You have answered ${Object.keys(answersRef.current).length} out of ${exam?.questions?.length} questions. Are you sure you want to submit?`
        );
        if (!confirmIncomplete) return;
      }
    }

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
        const res = await Client.post(`/student/exams/${exam.id}/virtual-submit`, {
          answers: answersRef.current
        });
        clearExamSecurityStorage(exam.id);
        clearMcqDraft();
        releaseGlobalActiveExamLock();
        setVirtualResult(res.data);
      } else {
        const payload = {
          answers: Object.keys(answersRef.current).map((qId) => ({
            question: { id: Number(qId) },
            selectedOption: answersRef.current[qId]
          }))
        };

        const res = await Client.post(`/student/exams/${exam.id}/submit`, payload, {
          headers: getTabHeaders()
        });

        if (res.data?.terminated || terminationReason) {
          await finalizeAsTerminated({
            reason: terminationReason || res.data?.message || "Exam Terminated & Auto-Submitted.",
            score: res.data?.score ?? null,
            totalMarks: exam?.totalMarks ?? null
          });
          return;
        }

        clearExamSecurityStorage(exam.id);
        clearMcqDraft();
        releaseGlobalActiveExamLock();
        const score = res.data?.score != null ? res.data.score : 0;
        alert(`Assessment submitted successfully!\nAwarded Score: ${score}\nA score evaluation report has been dispatched to your email.`);
        navigate("/results");
      }
    } catch (err) {
      console.error(err);
      if (terminationReason) {
        await finalizeAsTerminated({
          reason: terminationReason,
          score: null,
          totalMarks: exam?.totalMarks ?? null
        });
      } else {
        alert("Submission failed or you have already submitted this exam.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="adaptive-session-container" style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: "32px", marginBottom: "12px" }}>⚡</div>
          <h3 style={{ color: "#F8FAFC", margin: 0 }}>
            {isVirtual ? "Preparing Virtual Contest Workspace..." : "Preparing Live Exam Workspace..."}
          </h3>
          <p style={{ color: "#94A3B8", fontSize: "14px", marginTop: "6px" }}>
            Configuring AI proctoring telemetry and loading question catalog.
          </p>
        </div>
      </div>
    );
  }

  if (!exam || !exam.questions || exam.questions.length === 0) {
    return (
      <div className="page">
        <div className="card" style={{ maxWidth: 500, width: "100%", textAlign: "center" }}>
          <h2>Exam Questions Unavailable</h2>
          <p className="subtitle">The questions for this examination have not been published yet.</p>
          <button className="secondary-btn" onClick={() => navigate("/dashboard")}>
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const answeredCount = Object.keys(answers).length;
  const totalQuestions = exam.questions.length;

  return (
    <ActiveExamGuard examId={exam?.id || examId} examType="MCQ_EXAM" title={exam?.title || "Exam"}>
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
        {!virtualResult && !terminatedInfo && !sessionReplaced && (
          <Suspense fallback={null}>
            <ProctoringOverlay
              examId={exam.id}
              paused={coordinatorHold}
              isVirtual={isVirtual}
              initialStrikes={strikeCount}
              tabToken={tabToken}
              onStrikeUpdate={setStrikeCount}
              getLatestSubmissionData={() => ({ answers: answersRef.current })}
              onTerminate={(reason, serverData) => {
                if (isVirtual) {
                  autoSubmittedRef.current = true;
                  handleSubmit(reason || "Virtual contest concluded due to proctoring limit.");
                  return;
                }
                finalizeAsTerminated({
                  reason: serverData?.reason || reason || "Exam Terminated & Auto-Submitted due to proctoring violation limits.",
                  score: serverData?.score ?? null,
                  totalMarks: serverData?.totalMarks ?? exam?.totalMarks ?? null
                });
              }}
            />
          </Suspense>
        )}

        {/* Adaptive-Style Session Header Bar */}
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
                Question {currentQuestionIndex + 1} of {totalQuestions} · Answered: {answeredCount}/{totalQuestions}
              </span>
            </div>
          </div>

          {!isVirtual && (
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: strikeCount >= 2 ? "rgba(239, 68, 68, 0.2)" : "rgba(30, 41, 59, 0.8)",
                  border: `1px solid ${strikeCount >= 2 ? "#EF4444" : "rgba(255, 255, 255, 0.12)"}`,
                  borderRadius: "10px",
                  padding: "6px 12px",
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
                  padding: "6px 12px",
                  fontSize: "12px",
                  fontWeight: "700",
                  color: disconnectCount >= 3 ? "#FCA5A5" : "#CBD5E1"
                }}
              >
                <span>🔄 Reconnects: <strong>{disconnectCount} / {maxDisconnects}</strong></span>
              </div>
            </div>
          )}

          {/* Live Timers */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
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
                ⏱️ Q{currentQuestionIndex + 1}: {formatTimer(timeSpentPerQuestion[currentQ.id] || 0)}
              </span>
              <span style={{ color: "rgba(255, 255, 255, 0.2)" }}>|</span>
              <span style={{ color: "#94A3B8" }}>
                ⌛ Elapsed: {formatTimer(totalSessionSeconds)}
              </span>
            </div>
            <CountDownTimer
              durationMinutes={exam.duration}
              remainingSeconds={remainingSeconds}
              onTimeUp={() => {
                autoSubmittedRef.current = true;
                handleSubmit("Examination time has elapsed. Your answers were automatically submitted.");
              }}
            />
            <button
              className="btn-primary-gradient"
              style={{ padding: "8px 20px", fontSize: "13px", fontWeight: 700 }}
              onClick={() => setShowSubmitModal(true)}
              disabled={submitting || coordinatorHold}
            >
              {submitting ? "Submitting..." : isVirtual ? "🚀 Finish Contest" : "🚀 Submit Exam"}
            </button>
          </div>
        </div>

        {/* Main Workspace Split */}
        <div
          style={{
            flex: 1,
            padding: "24px",
            maxWidth: 1320,
            width: "100%",
            margin: "0 auto",
            display: "grid",
            gridTemplateColumns: "1fr 300px",
            gap: 24,
            overflowY: "auto"
          }}
        >
          {/* Left: Question & Options */}
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div
              className="card question-card"
              style={{
                padding: "28px",
                background: "rgba(15, 23, 42, 0.8)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: "14px"
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <span className="status-chip approved">
                  Question {currentQuestionIndex + 1} of {totalQuestions}
                </span>
                <span className="status-chip" style={{ background: "rgba(30, 41, 59, 0.9)" }}>
                  {answers[currentQ.id] ? "✓ Answer Saved" : "Not Answered Yet"}
                </span>
              </div>

              <h3 style={{ fontSize: "1.2rem", lineHeight: 1.55, color: "#F8FAFC", marginBottom: 22 }}>
                {currentQ.questionText}
              </h3>

              <div className="options-list">
                {[
                  { key: "A", text: currentQ.optionA },
                  { key: "B", text: currentQ.optionB },
                  { key: "C", text: currentQ.optionC },
                  { key: "D", text: currentQ.optionD }
                ].map((opt) => {
                  const isSelected = answers[currentQ.id] === opt.key;
                  return (
                    <label
                      key={opt.key}
                      className="option"
                      style={
                        isSelected
                          ? {
                              borderColor: "var(--primary)",
                              background: "rgba(99, 102, 241, 0.16)",
                              boxShadow: "0 0 15px var(--primary-glow)"
                            }
                          : {}
                      }
                    >
                      <input
                        type="radio"
                        name={`question-${currentQ.id}`}
                        checked={isSelected}
                        disabled={coordinatorHold}
                        onChange={() => handleOptionChange(currentQ.id, opt.key)}
                      />
                      <strong style={{ color: isSelected ? "var(--primary-light)" : "#94A3B8", minWidth: 20 }}>
                        {opt.key}.
                      </strong>
                      <span style={{ color: isSelected ? "#FFFFFF" : "#E2E8F0", fontWeight: isSelected ? 600 : 400 }}>
                        {opt.text}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="button-row" style={{ justifyContent: "space-between" }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setCurrentQuestionIndex((prev) => Math.max(0, prev - 1))}
                disabled={currentQuestionIndex === 0}
              >
                ← Previous Question
              </button>

              {currentQuestionIndex < totalQuestions - 1 ? (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => setCurrentQuestionIndex((prev) => Math.min(totalQuestions - 1, prev + 1))}
                >
                  Next Question →
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary-gradient"
                  onClick={() => setShowSubmitModal(true)}
                  disabled={coordinatorHold}
                >
                  {isVirtual ? "Review & Finish Virtual Contest →" : "Review & Submit Examination →"}
                </button>
              )}
            </div>
          </div>

          {/* Right Sidebar: Question Matrix Navigator */}
          <aside style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div
              className="card"
              style={{
                padding: 20,
                background: "rgba(15, 23, 42, 0.8)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                borderRadius: "14px"
              }}
            >
              <h4 style={{ fontSize: "0.95rem", marginBottom: 12, color: "#F8FAFC" }}>Question Navigator</h4>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
                {exam.questions.map((q, idx) => {
                  const isAnswered = Boolean(answers[q.id]);
                  const isCurrent = idx === currentQuestionIndex;

                  let btnBg = "rgba(30, 41, 59, 0.7)";
                  let btnBorder = "rgba(255, 255, 255, 0.1)";
                  let textColor = "#94A3B8";

                  if (isAnswered) {
                    btnBg = "rgba(16, 185, 129, 0.18)";
                    btnBorder = "rgba(16, 185, 129, 0.45)";
                    textColor = "#34D399";
                  }
                  if (isCurrent) {
                    btnBorder = "#6366F1";
                    textColor = "#FFFFFF";
                    btnBg = "rgba(99, 102, 241, 0.25)";
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentQuestionIndex(idx)}
                      style={{
                        height: 42,
                        background: btnBg,
                        border: `1px solid ${btnBorder}`,
                        color: textColor,
                        borderRadius: "8px",
                        fontWeight: 700,
                        fontSize: "0.85rem",
                        cursor: "pointer"
                      }}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <div style={{ marginTop: 20, paddingTop: 14, borderTop: "1px solid rgba(255, 255, 255, 0.08)", display: "flex", flexDirection: "column", gap: 6, fontSize: "0.75rem", color: "#94A3B8" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 2, background: "rgba(16, 185, 129, 0.25)", border: "1px solid rgba(16, 185, 129, 0.5)" }} />
                  <span>Answered ({answeredCount})</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 2, background: "rgba(30, 41, 59, 0.8)", border: "1px solid rgba(255, 255, 255, 0.15)" }} />
                  <span>Unanswered ({totalQuestions - answeredCount})</span>
                </div>
              </div>
            </div>
          </aside>
        </div>

        {/* Confirmation Modal */}
        {showSubmitModal && (
          <div className="proctor-violation-modal">
            <div className="card" style={{ maxWidth: 480, width: "100%", padding: 32, textAlign: "center" }}>
              <h3 style={{ fontSize: "1.4rem", marginBottom: 8 }}>
                {isVirtual ? "Complete Virtual Contest?" : "Confirm Final Submission"}
              </h3>
              <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", marginBottom: 20 }}>
                You have answered <b>{answeredCount}</b> of <b>{totalQuestions}</b> questions.
                {isVirtual
                  ? " Your practice score will be calculated immediately. This will not alter official gradebook submissions."
                  : " Once submitted, your answers will be permanently evaluated and you cannot re-enter."}
              </p>

              <div className="button-row" style={{ justifyContent: "center" }}>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setShowSubmitModal(false)}
                >
                  Return to Questions
                </button>

                <button
                  type="button"
                  className="submit-btn"
                  onClick={() => handleSubmit()}
                  disabled={submitting}
                >
                  {submitting ? "Evaluating..." : isVirtual ? "Evaluate Practice Score" : "Yes, Submit Exam"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Virtual Contest Result Modal */}
        {virtualResult && (
          <div className="proctor-violation-modal">
            <div className="card" style={{ maxWidth: 520, width: "100%", padding: 36, textAlign: "center" }}>
              <div style={{ fontSize: "3rem", marginBottom: 10 }}>
                {virtualResult.isPass ? "🎉" : "📚"}
              </div>
              <div className="hero-badge" style={{ color: "#34D399", borderColor: "rgba(52, 211, 153, 0.3)", marginBottom: 12 }}>
                Virtual Contest Complete
              </div>
              <h2 style={{ fontSize: "1.6rem", marginBottom: 6 }}>Practice Performance Summary</h2>
              <p style={{ fontSize: "0.88rem", color: "var(--text-secondary)", marginBottom: 24 }}>
                {virtualResult.message}
              </p>

              <div
                className="monitor-summary-grid"
                style={{ gridTemplateColumns: "repeat(3, 1fr)", marginBottom: 24, textAlign: "center" }}
              >
                <div className="monitor-stat">
                  <span>Score</span>
                  <strong>{virtualResult.score} / {virtualResult.totalMarks}</strong>
                </div>
                <div className="monitor-stat">
                  <span>Percentage</span>
                  <strong style={{ color: virtualResult.isPass ? "#34D399" : "#F87171" }}>
                    {virtualResult.percentage}%
                  </strong>
                </div>
                <div className="monitor-stat">
                  <span>Standing</span>
                  <strong style={{ color: virtualResult.isPass ? "#34D399" : "#F87171" }}>
                    {virtualResult.isPass ? "Passed" : "Needs Review"}
                  </strong>
                </div>
              </div>

              <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
                <button className="primary-btn" onClick={() => navigate("/exams/today")}>
                  Return to Exam Hub
                </button>
                <button className="ghost-btn" onClick={() => navigate("/dashboard")}>
                  Dashboard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ActiveExamGuard>
  );
}
