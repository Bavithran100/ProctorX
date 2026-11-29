import React from "react";
import { useNavigate } from "react-router-dom";

/**
 * Shared live-exam overlays used by both StartExam (MCQ) and CodingExam (Coding):
 * 1. Superseded / Multi-Tab Server Lock Modal
 * 2. Non-blocking Coordinator Warning Banner (preserves fullscreen & webcam)
 * 3. Coordinator Hold Freeze Overlay (locks entire UI in-place while session stays live)
 * 4. Terminated & Auto-Submitted Modal (for 3-strikes, warning expiry, or coordinator termination)
 */
export default function LiveExamOverlays({
  sessionReplaced,
  coordinatorMessage,
  onDismissMessage,
  coordinatorHold,
  holdMessage,
  terminatedInfo
}) {
  const navigate = useNavigate();

  return (
    <>
      {sessionReplaced && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10, 12, 16, 0.98)",
            zIndex: 100001,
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
              background: "rgba(15, 23, 42, 0.98)",
              border: "1px solid rgba(239, 68, 68, 0.45)",
              borderRadius: "16px"
            }}
          >
            <div style={{ fontSize: "3rem", marginBottom: "12px" }}>🚫</div>
            <h2 style={{ color: "#F87171", marginBottom: "10px", fontSize: "1.5rem" }}>
              Session Opened in Another Tab
            </h2>
            <p style={{ color: "#CBD5E1", fontSize: "0.92rem", lineHeight: "1.6", marginBottom: "24px" }}>
              This examination session was resumed in another browser tab or window. Only one active session tab is allowed at a time.
            </p>
            <button
              type="button"
              className="primary-btn"
              onClick={() => navigate("/dashboard")}
              style={{ padding: "10px 24px" }}
            >
              Return to Dashboard
            </button>
          </div>
        </div>
      )}

      {coordinatorMessage && !terminatedInfo && (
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
            <strong style={{ display: "block", fontSize: "0.85rem", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Instruction / Warning from Coordinator
            </strong>
            <span style={{ fontSize: "0.92rem", fontWeight: 600 }}>{coordinatorMessage}</span>
          </div>
          <button
            type="button"
            onClick={onDismissMessage}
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

      {coordinatorHold && !terminatedInfo && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10, 15, 29, 0.94)",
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
              background: "rgba(15, 23, 42, 0.96)",
              border: "1px solid rgba(251, 191, 36, 0.4)",
              borderRadius: "16px",
              boxShadow: "0 24px 60px rgba(0, 0, 0, 0.8)"
            }}
          >
            <div style={{ fontSize: "3rem", marginBottom: "12px" }}>⏸️</div>
            <h2 style={{ color: "#F8FAFC", marginBottom: "8px", fontSize: "1.5rem" }}>
              Session Paused by Coordinator
            </h2>
            <p style={{ color: "#CBD5E1", fontSize: "0.92rem", lineHeight: "1.6", marginBottom: "24px" }}>
              {holdMessage || "Your coordinator has temporarily placed your examination on hold. Your workspace is frozen while the session stays live and will automatically resume when the coordinator releases the hold."}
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

      {terminatedInfo && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(10, 15, 29, 0.97)",
            backdropFilter: "blur(12px)",
            zIndex: 100000,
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
              maxWidth: "540px",
              padding: "40px 32px",
              background: "rgba(15, 23, 42, 0.98)",
              border: "1px solid rgba(239, 68, 68, 0.45)",
              borderRadius: "16px",
              boxShadow: "0 24px 60px rgba(0, 0, 0, 0.85)"
            }}
          >
            <div style={{ fontSize: "3.2rem", marginBottom: "12px" }}>⚠️</div>
            <div
              className="hero-badge"
              style={{
                color: "#F87171",
                borderColor: "rgba(239, 68, 68, 0.4)",
                marginBottom: "12px"
              }}
            >
              Terminated & Auto-Submitted
            </div>
            <h2 style={{ color: "#F8FAFC", marginBottom: "10px", fontSize: "1.6rem" }}>
              Examination Concluded
            </h2>
            <p style={{ color: "#CBD5E1", fontSize: "0.92rem", lineHeight: "1.6", marginBottom: "20px" }}>
              {terminatedInfo.reason}
            </p>
            {terminatedInfo.score != null && (
              <div
                style={{
                  background: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.1)",
                  borderRadius: "10px",
                  padding: "12px 16px",
                  marginBottom: "24px",
                  color: "#E2E8F0",
                  fontSize: "0.95rem",
                  fontWeight: 700
                }}
              >
                Auto-Submitted Score:{" "}
                <span style={{ color: "#34D399" }}>
                  {terminatedInfo.score}
                  {terminatedInfo.totalMarks ? ` / ${terminatedInfo.totalMarks}` : ""}
                </span>
              </div>
            )}
            <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className="primary-btn"
                onClick={() => navigate("/results")}
                style={{ padding: "10px 22px", fontSize: "0.95rem" }}
              >
                View Results
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => navigate("/dashboard")}
                style={{ padding: "10px 22px", fontSize: "0.95rem" }}
              >
                Dashboard
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
