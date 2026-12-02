import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import Client from "../../shared/api/Client";
import useYoloDetector from "./useYoloDetector";
import useFaceVerifier from "./useFaceVerifier";
import { COCO_PERSON } from "./yoloUtils";
import { isWasmCached, precacheLanguage, getDetailedCacheStats } from "../exam/wasm/wasmCacheService";
import { precacheProctoringModels, isProctoringModelsCached, getAiModelCacheStats } from "./proctoringCacheService";
import { getGlobalActiveExamLock } from "../exam/ActiveExamGuard";
import Logo from "../../shared/components/Logo";
import "./proctoring.css";
import "../../App.css";

export default function ExamSecurityGate() {
  const { examId } = useParams();
  const [searchParams] = useSearchParams();
  const isVirtual = searchParams.get("virtual") === "true";
  const isAdaptiveDiagnostic = examId === "adaptive_diagnostic" || searchParams.get("type") === "diagnostic";
  const isAdaptiveTraining = (examId && (examId === "adaptive_training" || examId.startsWith("adaptive_session_"))) || searchParams.get("type") === "training";
  const isAdaptive = isAdaptiveDiagnostic || isAdaptiveTraining;
  const auth = useSelector((state) => state.auth);

  const navigate = useNavigate();
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [accepted, setAccepted] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [personVerified, setPersonVerified] = useState(false);
  const [faceEnrolled, setFaceEnrolled] = useState(false);
  const [enrollingFace, setEnrollingFace] = useState(false);
  const [authoritativeEmbedding, setAuthoritativeEmbedding] = useState(null);
  const [candidatePhoto, setCandidatePhoto] = useState(null);
  const [examType, setExamType] = useState(null);
  const [examTitle, setExamTitle] = useState("");
  const [sessionTelemetry, setSessionTelemetry] = useState({ strikeCount: 0, disconnectCount: 0, maxDisconnects: 3 });
  const [wasmReady, setWasmReady] = useState(false);
  const [wasmProgress, setWasmProgress] = useState(0);
  const [wasmStats, setWasmStats] = useState(null);
  const [wasmMessage, setWasmMessage] = useState("Checking local compiler cache...");
  const [aiModelsReady, setAiModelsReady] = useState(false);
  const [aiModelsProgress, setAiModelsProgress] = useState(0);
  const [aiModelStats, setAiModelStats] = useState(null);
  const [message, setMessage] = useState(
    isAdaptive
      ? "Verify your webcam, fullscreen lock, and biometric identity before entering the AI Proctored Adaptive Session."
      : isVirtual
      ? "Review the virtual contest simulation rules and begin your verification."
      : "Review the examination security protocol and begin your biometric verification."
  );

  const { detect, error: modelError, loadModel, loading } = useYoloDetector();
  const { enrollReferenceFace, verifyLiveFace, loading: faceLoading } = useFaceVerifier();

  useEffect(() => {
    // 1. Fetch Authoritative Biometric Identity Reference
    async function loadCandidateBiometrics() {
      if (!isAdaptive && !examId?.startsWith("adaptive_")) {
        try {
          const res = await Client.get(`/student/exams/${examId}/biometric-reference`);
          if (res.data) {
            if (res.data.profileImageUrl) setCandidatePhoto(res.data.profileImageUrl);
            if (res.data.faceEmbedding) {
              try {
                const vector = JSON.parse(res.data.faceEmbedding);
                setAuthoritativeEmbedding(vector);
                sessionStorage.setItem(`proctorx_face_ref_${examId}`, JSON.stringify(vector));
                return;
              } catch (err) {
                console.warn("Invalid stored vector:", err);
              }
            }
          }
        } catch {}
      }

      // Fallback to Redux Auth / Session Reference (used for Adaptive & general sessions)
      if (auth?.profileImageUrl) {
        setCandidatePhoto(auth.profileImageUrl);
      }
      if (auth?.faceEmbedding) {
        try {
          const vector = typeof auth.faceEmbedding === "string" ? JSON.parse(auth.faceEmbedding) : auth.faceEmbedding;
          setAuthoritativeEmbedding(vector);
          sessionStorage.setItem(`proctorx_face_ref_${examId}`, JSON.stringify(vector));
        } catch {}
      } else {
        const localRef = sessionStorage.getItem(`proctorx_face_ref_${examId}`) || sessionStorage.getItem("proctorx_user_face_ref");
        if (localRef) {
          try {
            setAuthoritativeEmbedding(JSON.parse(localRef));
          } catch {}
        }
      }
    }
    loadCandidateBiometrics();

    // 2. Pre-cache Compiler Pack and AI Proctoring Models in background
    async function initPreCaches() {
      // WASM Compilers Cache
      const cached = await isWasmCached("all");
      const stats = await getDetailedCacheStats();
      setWasmStats(stats);

      if (cached && stats.python.isCached && stats.java.isCached && stats.cpp.isCached) {
        setWasmReady(true);
        setWasmProgress(100);
        setWasmMessage(`✓ Compilers Ready (Total: ${stats.total.sizeMB} Cached)`);
      } else {
        setWasmMessage("⚡ Pre-caching In-Browser Compilers (Python, Java, C++)...");
        precacheLanguage("all", (percent, msg) => {
          setWasmProgress(percent);
          setWasmMessage(msg);
          if (percent === 100) setWasmReady(true);
        }).then(async () => {
          const finalStats = await getDetailedCacheStats();
          setWasmStats(finalStats);
        });
      }

      // AI Proctoring Models Cache (YOLO + Biometrics)
      const aiCached = await isProctoringModelsCached();
      const aiStats = await getAiModelCacheStats();
      setAiModelStats(aiStats);
      if (aiCached) {
        setAiModelsReady(true);
        setAiModelsProgress(100);
      } else {
        precacheProctoringModels((percent) => {
          setAiModelsProgress(percent);
          if (percent === 100) setAiModelsReady(true);
        }).then(async () => {
          const finalAiStats = await getAiModelCacheStats();
          setAiModelStats(finalAiStats);
        });
      }
    }
    initPreCaches();

    if (isAdaptiveDiagnostic) {
      setExamType("CODING");
      setExamTitle("Adaptive Diagnostic Calibration Assessment");
    } else if (isAdaptiveTraining) {
      const topicParam = searchParams.get("topic") || "Algorithmic";
      setExamType("CODING");
      setExamTitle(`${topicParam} Adaptive AI Training Session`);
    } else if (isVirtual) {
      Client.post(`/student/exams/${examId}/virtual-start`)
        .then((response) => {
          const exam = response.data.exam;
          setExamType(exam.examType);
          setExamTitle(exam.title || "Virtual Contest Simulation");
        })
        .catch((error) => {
          console.error(error);
          alert("Unable to load virtual contest details.");
          navigate("/exams/today");
        });
    } else {
      Client.post(`/student/exams/${examId}/eligibility`)
        .then((response) => {
          setExamType(response.data.examType);
          setExamTitle(response.data.title || "Examination");
          setSessionTelemetry({
            strikeCount: response.data.strikeCount || 0,
            disconnectCount: response.data.disconnectCount || 0,
            maxDisconnects: response.data.maxDisconnects || 3
          });
        })
        .catch((error) => {
          const state = typeof error.response?.data === "string" ? error.response.data : error.response?.data?.message;
          if (state === "EXAM_ALREADY_SUBMITTED") {
            const goToVirtual = window.confirm(
              "You have already submitted this examination and re-entry is locked.\n\nWould you like to practice this assessment as a Virtual Contest?"
            );
            if (goToVirtual) {
              navigate(`/exam/${examId}/security?virtual=true`);
              return;
            }
          } else if (state === "SESSION_WAITING") {
            alert("You are currently placed on the coordinator waiting list. Please wait for your coordinator to resume your exam.");
          } else {
            alert("This examination is not available for entry at this time.");
          }
          navigate("/exams/today");
        });
    }

    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFullscreen);

    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [examId, navigate, isVirtual, isAdaptiveDiagnostic, isAdaptiveTraining, auth]);

  async function beginSecurityCheck() {
    if (!accepted) {
      setMessage("Please accept the examination rules checkbox before starting the camera check.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
      setMessage("Camera active. Next, lock fullscreen mode.");
      await loadModel();
    } catch (cameraError) {
      console.error(cameraError);
      setMessage("Camera permission is strictly required to launch this proctored examination.");
    }
  }

  async function enterFullscreen() {
    try {
      await document.documentElement.requestFullscreen();
      setMessage("Fullscreen enabled! Now click 'Verify Identity Presence' to run AI check.");
    } catch {
      setMessage("Fullscreen request was blocked by the browser. Please allow fullscreen.");
    }
  }

  async function verifyPerson() {
    try {
      const detections = await detect(videoRef.current);
      const people = detections.filter((item) => item.classId === COCO_PERSON).length;
      if (people === 1) {
        setPersonVerified(true);
        setMessage("Identity presence verified! Exactly 1 student in frame. Next: Verify Biometric Face ID.");
      } else if (people === 0) {
        setPersonVerified(false);
        setMessage("⚠️ No person detected in frame. Please sit directly in front of the camera.");
      } else {
        setPersonVerified(false);
        setMessage("⚠️ Multiple individuals detected. Only one candidate may be visible during the exam.");
      }
    } catch (detectionError) {
      console.error(detectionError);
      setMessage("Camera frame could not be analyzed. Please ensure good lighting and retry.");
    }
  }

  async function handleEnrollOrVerifyFace() {
    if (!videoRef.current || !cameraReady) {
      setMessage("Please enable camera before verifying facial biometrics.");
      return;
    }
    setEnrollingFace(true);

    // Case 1: An authoritative baseline face vector exists on profile
    if (authoritativeEmbedding) {
      setMessage("Running YuNet 5-point landmark alignment & matching against registered student profile...");

      try {
        const res = await verifyLiveFace(videoRef.current, authoritativeEmbedding, 0.363);

        if (res && res.isMatch) {
          setFaceEnrolled(true);
          sessionStorage.setItem(`proctorx_face_ref_${examId}`, JSON.stringify(authoritativeEmbedding));
          setMessage(`✓ Biometric Identity Confirmed! Live face matches registered student profile (${res.confidencePercent}% match confidence). You are verified to begin.`);
        } else {
          setFaceEnrolled(false);
          const reasonMsg = res?.message || (res?.confidencePercent ? `Only ${res.confidencePercent}% similarity` : "Face mismatch");
          setMessage(`⚠️ Biometric Mismatch: Face does not match registered student profile (${reasonMsg}). Proxy candidate attendance is prohibited.`);
        }
      } catch (err) {
        setFaceEnrolled(false);
        setMessage(`⚠️ Biometric verification failed: ${err.message}`);
      } finally {
        setEnrollingFace(false);
      }
      return;
    }

    // Case 2: No profile vector enrolled yet -> Calibrate baseline from live camera
    setMessage("Aligning facial landmarks... Please look directly into the camera.");
    const res = await enrollReferenceFace(videoRef.current, examId, (prog) => {
      setMessage(prog.message);
    });
    setEnrollingFace(false);

    if (res.success) {
      setFaceEnrolled(true);
      setAuthoritativeEmbedding(res.embedding);
      setMessage("✓ Face Biometrics Enrolled & Calibrated! Continuous neural monitoring active.");
    } else {
      setFaceEnrolled(false);
      setMessage(`⚠️ ${res.error || "Face is not clear. Please adjust your lighting or camera angle and retry."}`);
    }
  }

  function enterExam() {
    if (!accepted || !cameraReady || !fullscreen || !personVerified || !faceEnrolled || loading || modelError) return;

    const activeLock = getGlobalActiveExamLock();
    if (activeLock) {
      alert(`⚠️ Active Exam In Progress:\nYou already have an ongoing exam session running in another tab (${activeLock.title || activeLock.examType || "Assessment"}).\n\nOnly ONE active exam is permitted at a time. Please complete or close the existing session.`);
      return;
    }

    streamRef.current?.getTracks().forEach((track) => track.stop());

    if (isAdaptiveDiagnostic) {
      try {
        localStorage.removeItem("proctorx_exam_finalized_adaptive_diagnostic");
        localStorage.removeItem("proctorx_active_tab_adaptive_diagnostic");
      } catch {}
      sessionStorage.setItem("proctorx_face_ref_adaptive_diagnostic", JSON.stringify(authoritativeEmbedding));
      navigate("/adaptive-coach/diagnostic");
      return;
    }

    if (isAdaptiveTraining) {
      const sessionId = searchParams.get("sessionId");
      const topic = searchParams.get("topic") || "AUTO";
      const pattern = searchParams.get("pattern") || "AUTO";
      const modality = searchParams.get("modality") || "AUTO";
      const sessionKey = sessionId ? `adaptive_session_${sessionId}` : "adaptive_training";
      try {
        localStorage.removeItem(`proctorx_exam_finalized_${sessionKey}`);
        localStorage.removeItem(`proctorx_active_tab_${sessionKey}`);
      } catch {}
      sessionStorage.setItem(`proctorx_face_ref_${sessionKey}`, JSON.stringify(authoritativeEmbedding));
      if (sessionId) {
        navigate(`/adaptive-coach/training/${sessionId}`);
      } else {
        navigate(`/adaptive-coach/training?topic=${topic}&pattern=${pattern}&modality=${modality}`);
      }
      return;
    }

    try {
      localStorage.removeItem(`proctorx_exam_finalized_${examId}`);
      localStorage.removeItem(`proctorx_active_tab_${examId}`);
    } catch {}

    const query = isVirtual ? "?virtual=true" : "";
    navigate(examType === "CODING" ? `/exam/${examId}/start-coding${query}` : `/exam/${examId}/start${query}`);
  }

  return (
    <div className="page page--top" style={{ padding: "40px 20px" }}>
      <div className="exam-container proctor-gate">
        {/* Header Branding */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <Logo size="md" />
          <span className="status-chip approved">
            {isAdaptive ? "⚡ Adaptive AI Pre-Flight Gate" : isVirtual ? "🚀 Virtual Contest Pre-Flight" : "Biometric Pre-Flight Check"}
          </span>
        </div>

        <div className="card">
          <div className="hero-badge">
            {isAdaptive ? "Autonomous AI Proctor Gate" : isVirtual ? "Practice Simulation Gate" : "Assessment Entry Gate"}
          </div>
          <h2 style={{ fontSize: "1.6rem", margin: "4px 0 6px" }}>
            {examTitle || "Secure Examination Entry"}
          </h2>
          <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>
            {isVirtual
              ? "Complete the readiness protocol to begin your timed, proctored practice session."
              : "Complete the 4-step biometric security protocol before your timed examination begins."}
          </p>
          {!isAdaptive && !isVirtual && (sessionTelemetry.strikeCount > 0 || sessionTelemetry.disconnectCount > 0) && (
            <div
              style={{
                marginTop: 10,
                padding: "8px 14px",
                borderRadius: 8,
                background: "rgba(245, 158, 11, 0.12)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                color: "#FCD34D",
                fontSize: "0.84rem",
                fontWeight: 600
              }}
            >
              Resuming Existing Session · Security Strikes: {sessionTelemetry.strikeCount}/3 · Reconnects Used: {sessionTelemetry.disconnectCount}/{sessionTelemetry.maxDisconnects}
            </div>
          )}

          {/* Rules & Consent */}
          <div style={{ marginTop: 20 }}>
            <h4 style={{ fontSize: "1rem", color: "var(--text-primary)" }}>
              {isVirtual ? "Virtual Contest Simulation Rules" : "Proctoring & Assessment Rules"}
            </h4>
            <ul className="proctor-rules">
              <li>Keep your webcam enabled and remain in continuous fullscreen mode for the entire exam.</li>
              <li>Tab switching, window defocusing, and alt-tabbing are strictly monitored (maximum 3 violations allowed).</li>
              <li>Only 1 candidate may be present in camera view; secondary persons and mobile phones will be flagged.</li>
              <li>Face must match registered student profile. Continuous neural biometric verification is enforced.</li>
              <li>Network Resilience: Up to 3 re-entry/reconnect attempts are permitted if a network drop occurs. Your draft code is cached locally and will be automatically cleared upon submission.</li>
              {isVirtual && (
                <li style={{ color: "#34D399", fontWeight: 600 }}>
                  Practice Mode: Real-time score evaluation will be shown upon completion without modifying official grades.
                </li>
              )}
            </ul>

            <label className="proctor-consent">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              <span>I acknowledge and accept all proctoring rules, AI monitoring, and biometric identity verification policies.</span>
            </label>
          </div>

          {/* Clean Camera Viewfinder */}
          <div className="proctor-camera-card">
            <video ref={videoRef} muted playsInline autoPlay className="proctor-camera" />
            
            {/* Candidate Photo Badge */}
            {candidatePhoto && (
              <div
                style={{
                  position: "absolute",
                  top: 12,
                  left: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  background: "rgba(15, 23, 42, 0.85)",
                  backdropFilter: "blur(8px)",
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid rgba(255, 255, 255, 0.15)"
                }}
              >
                <img
                  src={candidatePhoto}
                  alt="Registered"
                  style={{ width: 28, height: 28, borderRadius: "50%", objectFit: "cover" }}
                />
                <span style={{ fontSize: "11px", color: "#94A3B8", fontWeight: 600 }}>Enrolled Profile</span>
              </div>
            )}

            {/* Biometric Status Badge */}
            {cameraReady && (
              <div style={{ position: "absolute", top: 12, right: 12, pointerEvents: "none" }}>
                <span className={`status-chip ${faceEnrolled ? "approved" : "pending"}`} style={{ backdropFilter: "blur(8px)", background: faceEnrolled ? "rgba(16, 185, 129, 0.9)" : "rgba(15, 23, 42, 0.85)", color: "#FFF" }}>
                  {faceEnrolled ? "✓ Face ID Verified" : (enrollingFace ? "Running YuNet Landmark Verification..." : "Face ID: Ready to Verify")}
                </span>
              </div>
            )}

            <div className="proctor-status">
              <span className={cameraReady ? "status-good" : "status-pending"}>
                Webcam: {cameraReady ? "Ready" : "Required"}
              </span>
              <span className={fullscreen ? "status-good" : "status-pending"}>
                Fullscreen: {fullscreen ? "Locked" : "Required"}
              </span>
              <span className={aiModelsReady ? "status-good" : "status-pending"}>
                AI Models: {aiModelsReady ? "Ready (Cached)" : `Downloading ${aiModelsProgress}%`}
              </span>
              <span className={personVerified ? "status-good" : "status-pending"}>
                AI Presence: {personVerified ? "Verified (1 Person)" : "Required"}
              </span>
              <span className={faceEnrolled ? "status-good" : "status-pending"}>
                Biometric ID: {faceEnrolled ? "Verified (Match ✓)" : "Required"}
              </span>
              <span className={wasmReady ? "status-good" : "status-pending"}>
                Compilers: {wasmReady ? "Ready (Cached)" : `${wasmProgress}%`}
              </span>
            </div>
          </div>

          {/* Compiler & AI Model Pre-Cache Notification */}
          <div
            className="card"
            style={{
              padding: "10px 16px",
              marginBottom: 12,
              background: wasmReady && aiModelsReady ? "rgba(16, 185, 129, 0.08)" : "rgba(99, 102, 241, 0.08)",
              borderColor: wasmReady && aiModelsReady ? "rgba(16, 185, 129, 0.25)" : "rgba(99, 102, 241, 0.25)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: "0.82rem"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span>{wasmReady && aiModelsReady ? "⚡" : "📦"}</span>
              <span style={{ color: wasmReady && aiModelsReady ? "#34D399" : "var(--text-primary)" }}>
                {wasmMessage} {aiModelsReady ? "· 🤖 YOLOv8 & Biometric Neural Models Ready (Cached)" : `· 🤖 Downloading On-Device AI Models: ${aiModelsProgress}% (Mandatory)`}
              </span>
              {wasmStats && (
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.python?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.python?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                    🐍 Python {wasmStats.python?.isCached ? `(${wasmStats.python.sizeMB})` : "(~12MB)"}
                  </span>
                  <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.java?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.java?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                    ☕ Java {wasmStats.java?.isCached ? `(${wasmStats.java.sizeMB})` : "(~3.2MB)"}
                  </span>
                  <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: wasmStats.cpp?.isCached ? "rgba(52, 211, 153, 0.18)" : "rgba(251, 191, 36, 0.18)", color: wasmStats.cpp?.isCached ? "#34D399" : "#FBBF24", fontWeight: 600 }}>
                    ⚡ C++ {wasmStats.cpp?.isCached ? `(${wasmStats.cpp.sizeMB})` : "(~0.5MB)"}
                  </span>
                  <span style={{ fontSize: "10px", padding: "2px 6px", borderRadius: "3px", background: aiModelsReady ? "rgba(52, 211, 153, 0.18)" : "rgba(99, 102, 241, 0.18)", color: aiModelsReady ? "#34D399" : "#818CF8", fontWeight: 600 }}>
                    🤖 YOLOv8 + YuNet + SFace {aiModelStats?.sizeMB ? `(${aiModelStats.sizeMB})` : "(~23MB)"}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Status Feedback Banner */}
          <div
            className="card"
            style={{
              padding: "12px 18px",
              background: modelError ? "var(--danger-bg)" : "var(--bg-surface-1)",
              borderColor: modelError ? "var(--danger-border)" : "var(--border-subtle)",
              color: modelError ? "#FCA5A5" : "var(--text-secondary)",
              fontSize: "0.88rem"
            }}
          >
            {modelError || (loading ? "⚡ Initializing local YOLOv8n and YuNet biometric detector in background worker..." : message)}
          </div>

          {/* Action Step Buttons */}
          <div className="button-row" style={{ marginTop: 24, justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="primary-btn"
                onClick={beginSecurityCheck}
                disabled={cameraReady}
              >
                1. Enable Camera
              </button>

              <button
                className="secondary-btn"
                onClick={enterFullscreen}
                disabled={!cameraReady || fullscreen}
              >
                2. Enter Fullscreen
              </button>

              <button
                className="ghost-btn"
                onClick={verifyPerson}
                disabled={!cameraReady || !fullscreen || loading || !aiModelsReady || Boolean(modelError)}
              >
                {!aiModelsReady ? `3. AI Loading (${aiModelsProgress}%)` : "3. Verify Presence"}
              </button>

              <button
                className="ghost-btn"
                onClick={handleEnrollOrVerifyFace}
                disabled={!cameraReady || !personVerified || !aiModelsReady || enrollingFace || faceLoading}
                style={{
                  borderColor: faceEnrolled ? "#10B981" : undefined,
                  color: faceEnrolled ? "#34D399" : undefined
                }}
              >
                {faceEnrolled ? "✓ 4. Face ID Verified" : (enrollingFace ? "Verifying..." : "4. Verify Face ID")}
              </button>
            </div>

            <button
              className="submit-btn"
              onClick={enterExam}
              disabled={!accepted || !cameraReady || !fullscreen || !personVerified || !faceEnrolled || !aiModelsReady || loading || Boolean(modelError)}
            >
              {!aiModelsReady ? `Caching AI Models (${aiModelsProgress}%)...` : (isVirtual ? "Launch Virtual Contest Simulation →" : "Launch Monitored Exam →")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
