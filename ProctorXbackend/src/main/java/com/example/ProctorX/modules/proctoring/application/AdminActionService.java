package com.example.ProctorX.Service.Impl;

import com.example.ProctorX.Entity.AdminActionEntity;
import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.ExamSessionEntity;
import com.example.ProctorX.Repository.AdminActionRepository;
import com.example.ProctorX.Repository.ExamSessionRepository;
import com.example.ProctorX.Config.RedisCacheService;
import com.example.ProctorX.Service.EmailService;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;

@Service
@RequiredArgsConstructor
public class AdminActionService {

    private final ExamSessionRepository sessionRepository;
    private final AdminActionRepository actionRepository;
    private final ExamSubmissionService submissionService;
    private final com.example.ProctorX.Repository.ExamSubmissionRepository submissionRepository;
    private final RedisCacheService redisCacheService;
    private final TenantAccessService tenantAccessService;
    private final EmailService emailService;

    @Value("${app.frontend.url:http://localhost:5173}")
    private String frontendUrl;

    private void notifyCandidateSessionAction(
            ExamSessionEntity session,
            AuthEntity actor,
            String category,
            String subject,
            String message
    ) {
        if (session == null || session.getStudent() == null) {
            return;
        }
        try {
            AuthEntity student = session.getStudent();
            String collegeName = student.getOrganizationName() != null && !student.getOrganizationName().isBlank()
                    ? student.getOrganizationName()
                    : (student.getInstitution() != null && !student.getInstitution().isBlank()
                        ? student.getInstitution()
                        : "AlgoCortex Portal");
            String baseUrl = frontendUrl != null && !frontendUrl.isBlank()
                    ? (frontendUrl.endsWith("/") ? frontendUrl.substring(0, frontendUrl.length() - 1) : frontendUrl)
                    : "http://localhost:5173";
            emailService.sendSystemNotificationEmail(
                    student.getEmail(),
                    student.getName(),
                    category,
                    subject,
                    collegeName,
                    actor != null ? actor.getName() : "AlgoCortex Proctor",
                    actor != null && actor.getRole() != null ? actor.getRole().name() : "COORDINATOR",
                    message,
                    "Open Live Exams",
                    baseUrl + "/todays-exams",
                    actor != null ? actor.getEmail() : null
            );
        } catch (Exception ignored) {}
    }

    private void assertCanManageSession(AuthEntity actor, ExamSessionEntity session) {
        if (!tenantAccessService.canAccessSession(actor, session)) {
            throw new SecurityException("Access denied: you do not have authority over this exam session.");
        }
    }

    @org.springframework.transaction.annotation.Transactional
    public void performAction(
            Long sessionId,
            AuthEntity admin,
            AdminActionEntity.ActionType action,
            String remark
    ) {
        ExamSessionEntity session = sessionRepository
                .findById(sessionId)
                .orElseThrow(() -> new RuntimeException("SESSION_NOT_FOUND"));

        assertCanManageSession(admin, session);

        if (action == AdminActionEntity.ActionType.REVOKE_SUBMISSION) {
            revokeSubmission(sessionId, admin, remark);
            return;
        }

        if (action == AdminActionEntity.ActionType.RESET_ATTEMPT) {
            resetAttempt(sessionId, admin, remark);
            return;
        }

        if (session.getStatus() == ExamSessionEntity.Status.SUBMITTED
                || session.getStatus() == ExamSessionEntity.Status.TERMINATED) {
            throw new IllegalStateException("Session is already closed. Use Reopen/Revoke Submission to grant re-entry.");
        }

        // Enforce action
        switch (action) {
            case LOCK, WAITING -> {
                session.setStatus(ExamSessionEntity.Status.WAITING);
                session.setStatusMessage("You are not allowed to continue this exam. Contact your coordinator.");
            }
            case NORMAL -> {
                if (session.getStatus() == ExamSessionEntity.Status.WAITING
                        || session.getStatus() == ExamSessionEntity.Status.LOCKED) {
                    session.setStatus(ExamSessionEntity.Status.ACTIVE);
                    session.setStatusMessage("Your exam session has been reopened by the coordinator.");
                }
            }
            case TERMINATE -> {
                submissionService.forceSubmit(session, "Your exam was submitted by the coordinator.", ExamSessionEntity.Status.TERMINATED);
                session.setStatusMessage("Your exam was submitted by the coordinator.");
            }
            case WARN -> {
                session.setWarning(remark);
                // no session state change
            }
            default -> {}
        }

        sessionRepository.save(session);

        // Audit log
        AdminActionEntity log = new AdminActionEntity();
        log.setAdmin(admin);
        log.setSession(session);
        log.setAction(action);
        log.setRemark(remark);
        log.setTimestamp(LocalDateTime.now());

        actionRepository.save(log);
    }

    /**
     * Revokes premature auto-submission or termination (e.g. from fullscreen exit or tab switches)
     * and reopens the candidate's exam attempt so they can re-enter and continue.
     * Note: Historical submissions and email audit records are preserved.
     */
    @org.springframework.transaction.annotation.Transactional
    public void revokeSubmission(Long sessionId, AuthEntity admin, String remark) {
        ExamSessionEntity session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new RuntimeException("SESSION_NOT_FOUND"));

        assertCanManageSession(admin, session);

        session.setStatus(ExamSessionEntity.Status.ACTIVE);
        session.setStatusMessage("Your submission has been revoked and reopened by the coordinator. You may resume your exam.");
        session.setWarning(null);
        session.setInactiveOverLimit(false);
        // Reset disconnect count cap and strike counter so candidate can continue cleanly
        if (session.getDisconnectCount() >= 3) {
            session.setDisconnectCount(2);
        }
        session.setStrikeCount(0);
        session.setActiveTabToken(null);
        session.setLastHeartbeat(LocalDateTime.now());
        sessionRepository.save(session);

        if (session.getStudent() != null) {
            try {
                redisCacheService.delete("proctorx:active_exam:" + session.getStudent().getId());
            } catch (Exception ignored) {}
        }

        AdminActionEntity log = new AdminActionEntity();
        log.setAdmin(admin);
        log.setSession(session);
        log.setAction(AdminActionEntity.ActionType.REVOKE_SUBMISSION);
        log.setRemark(remark != null && !remark.isBlank() ? remark : "Coordinator revoked submission and reopened candidate session.");
        log.setTimestamp(LocalDateTime.now());
        actionRepository.save(log);

        String examTitle = session.getExam() != null ? session.getExam().getTitle() : "Exam";
        notifyCandidateSessionAction(
                session,
                admin,
                "Exam Session Reopened",
                "Exam Submission Reopened: " + examTitle,
                "Your previous submission/termination for '" + examTitle + "' has been revoked.\n\n"
                        + "You may now re-enter Live Exams and continue your assessment.\n"
                        + (remark != null && !remark.isBlank() ? "Note: " + remark : "")
        );
    }

    /**
     * Completely resets a candidate's exam attempt with fresh duration, starting from now.
     * Note: Historical submission and sent email records remain recorded in the gradebook.
     */
    @org.springframework.transaction.annotation.Transactional
    public void resetAttempt(Long sessionId, AuthEntity admin, String remark) {
        ExamSessionEntity session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new RuntimeException("SESSION_NOT_FOUND"));

        assertCanManageSession(admin, session);

        LocalDateTime now = LocalDateTime.now();
        session.setStartTime(now);
        session.setLastHeartbeat(now);
        session.setStatus(ExamSessionEntity.Status.ACTIVE);
        session.setStatusMessage("Your exam attempt has been fully reset with fresh timing by the coordinator.");
        session.setWarning(null);
        session.setDisconnectCount(0);
        session.setStrikeCount(0);
        session.setActiveTabToken(null);
        session.setInactiveOverLimit(false);
        session.setCurrentScore(0);
        session.setSavedAnswersJson(null);
        sessionRepository.save(session);

        if (session.getStudent() != null) {
            try {
                redisCacheService.delete("proctorx:active_exam:" + session.getStudent().getId());
            } catch (Exception ignored) {}
        }

        AdminActionEntity log = new AdminActionEntity();
        log.setAdmin(admin);
        log.setSession(session);
        log.setAction(AdminActionEntity.ActionType.RESET_ATTEMPT);
        log.setRemark(remark != null && !remark.isBlank() ? remark : "Coordinator granted fresh exam attempt with reset timing.");
        log.setTimestamp(now);
        actionRepository.save(log);

        String examTitle = session.getExam() != null ? session.getExam().getTitle() : "Exam";
        notifyCandidateSessionAction(
                session,
                admin,
                "Exam Attempt Reset",
                "Fresh Attempt Granted: " + examTitle,
                "Your attempt for '" + examTitle + "' has been reset with fresh exam timing.\n\n"
                        + "Please open Live Exams while the exam window is still active to restart your test.\n"
                        + (remark != null && !remark.isBlank() ? "Note: " + remark : "")
        );
    }

    /**
     * Resets a candidate's attempt by examId and studentId.
     */
    @org.springframework.transaction.annotation.Transactional
    public void resetStudentAttempt(Long examId, Long studentId, AuthEntity admin, String remark) {
        var sessionOpt = sessionRepository.findByExam_IdAndStudent_Id(examId, studentId);
        if (sessionOpt.isEmpty()) {
            return;
        }
        ExamSessionEntity session = sessionOpt.get();
        assertCanManageSession(admin, session);

        LocalDateTime now = LocalDateTime.now();
        session.setStartTime(now);
        session.setLastHeartbeat(now);
        session.setStatus(ExamSessionEntity.Status.ACTIVE);
        session.setStatusMessage("Your exam attempt has been fully reset with fresh timing by the coordinator.");
        session.setWarning(null);
        session.setDisconnectCount(0);
        session.setStrikeCount(0);
        session.setActiveTabToken(null);
        session.setInactiveOverLimit(false);
        session.setCurrentScore(0);
        session.setSavedAnswersJson(null);
        sessionRepository.save(session);

        try {
            redisCacheService.delete("proctorx:active_exam:" + studentId);
        } catch (Exception ignored) {}

        AdminActionEntity log = new AdminActionEntity();
        log.setAdmin(admin);
        log.setSession(session);
        log.setAction(AdminActionEntity.ActionType.RESET_ATTEMPT);
        log.setRemark(remark != null && !remark.isBlank() ? remark : "Coordinator granted fresh exam attempt with reset timing.");
        log.setTimestamp(now);
        actionRepository.save(log);

        String examTitle = session.getExam() != null ? session.getExam().getTitle() : "Exam";
        notifyCandidateSessionAction(
                session,
                admin,
                "Exam Attempt Reset",
                "Fresh Attempt Granted: " + examTitle,
                "Your attempt for '" + examTitle + "' has been reset with fresh exam timing.\n\n"
                        + "Please open Live Exams while the exam window is still active to restart your test.\n"
                        + (remark != null && !remark.isBlank() ? "Note: " + remark : "")
        );
    }
}
