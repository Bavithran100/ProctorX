package com.example.ProctorX.Controller;

import com.example.ProctorX.Config.ExamWarningException;
import com.example.ProctorX.Config.RedisCacheService;
import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.ExamEntity;
import com.example.ProctorX.Entity.ExamSessionEntity;
import com.example.ProctorX.Entity.ExamSubmissionEntity;
import com.example.ProctorX.Entity.MalPracticeLogEntity;
import com.example.ProctorX.Repository.ExamRepository;
import com.example.ProctorX.Service.AuthService;
import com.example.ProctorX.Service.Impl.ExamSessionService;
import com.example.ProctorX.Service.Impl.ExamSubmissionService;
import com.example.ProctorX.Service.Impl.MalPracticeLogService;
import com.example.ProctorX.Service.Impl.StudentExamService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import tools.jackson.core.type.TypeReference;

@RestController
@RequestMapping("/api/student/exams")
@RequiredArgsConstructor
@PreAuthorize("hasAnyRole('STUDENT', 'ADMIN')")
public class StudentExamController {

    private final ExamRepository examRepository;
    private final StudentExamService studentExamService;
    private final ExamSessionService examSessionService;
    private final ExamSubmissionService submissionService;
    private final AuthService authService;
    private final MalPracticeLogService malPracticeLogService;
    private final RedisCacheService redisCacheService;
    private final com.example.ProctorX.Service.Impl.TenantAccessService tenantAccessService;

    private boolean isStudentApproved(AuthEntity student) {
        if (student == null) return false;
        if (tenantAccessService.isSuperAdmin(student)) return true;
        if (student.getRole() == AuthEntity.Role.STUDENT) {
            return student.isStudentFullyApproved();
        }
        return Boolean.TRUE.equals(student.getApproved());
    }

    @GetMapping("/today")
    public ResponseEntity<?> getTodaysExams(Authentication auth) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        if (!isStudentApproved(student)) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getTodaysExams(student));
    }

    @GetMapping("/active-exam")
    public ResponseEntity<?> getActiveExam(Authentication auth) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        String activeKey = "proctorx:active_exam:" + student.getId();
        Map<String, Object> existingLock = redisCacheService.get(activeKey, new TypeReference<Map<String, Object>>() {});
        if (existingLock != null) {
            return ResponseEntity.ok(Map.of("hasActiveExam", true, "activeExam", existingLock));
        }
        return ResponseEntity.ok(Map.of("hasActiveExam", false));
    }

    @GetMapping("/live")
    public ResponseEntity<?> getLiveExams(
            @RequestParam(required = false) String date,
            @RequestParam(required = false) String type,
            @RequestParam(required = false) String search,
            Authentication auth
    ) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        if (!isStudentApproved(student)) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getLiveExams(student, date, type, search));
    }

    @GetMapping("/attended")
    public ResponseEntity<?> getAttendedExams(Authentication auth) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        if (!isStudentApproved(student)) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getAttendedExams(student));
    }

    @GetMapping("/missed")
    public ResponseEntity<?> getMissedExams(Authentication auth) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        if (!isStudentApproved(student)) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getMissedExams(student));
    }

    @PostMapping("/{examId}/virtual-start")
    public ResponseEntity<?> startVirtualContest(@PathVariable Long examId, Authentication authentication) {
        if (authentication == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(authentication);
        if (!isStudentApproved(student)) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }

        // Global single active exam guard in Redis
        String activeKey = "proctorx:active_exam:" + student.getId();
        Map<String, Object> existingLock = redisCacheService.get(activeKey, new TypeReference<Map<String, Object>>() {});
        if (existingLock != null) {
            String lockedExamId = String.valueOf(existingLock.get("examId"));
            if (!lockedExamId.equals(String.valueOf(examId))) {
                return ResponseEntity.status(409).body(Map.of(
                        "message", "ACTIVE_EXAM_EXISTS",
                        "activeExam", existingLock
                ));
            }
        }

        ExamEntity exam = studentExamService.getVirtualContestExam(examId);
        if (!tenantAccessService.canStudentAccessExam(student, exam)) {
            return ResponseEntity.status(403).body("EXAM_NOT_ASSIGNED_TO_YOUR_COORDINATOR");
        }

        // Register active exam in Redis
        Map<String, Object> lockData = new HashMap<>();
        lockData.put("examId", examId);
        lockData.put("examType", "VIRTUAL_CONTEST");
        lockData.put("title", exam.getTitle() != null ? exam.getTitle() : "Virtual Contest");
        lockData.put("startedAt", LocalDateTime.now().toString());
        redisCacheService.set(activeKey, lockData, (long) (exam.getDuration() > 0 ? exam.getDuration() : 60) + 15, TimeUnit.MINUTES);

        return ResponseEntity.ok(Map.of(
                "exam", exam,
                "remainingSeconds", exam.getDuration() * 60,
                "isVirtual", true
        ));
    }

    @PostMapping("/{examId}/virtual-submit")
    public ResponseEntity<?> submitVirtualContest(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            Authentication authentication
    ) {
        if (authentication == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(authentication);
        Map<String, Object> result = studentExamService.evaluateVirtualSubmission(examId, payload);
        if (student != null) {
            redisCacheService.delete("proctorx:active_exam:" + student.getId());
        }
        return ResponseEntity.ok(result);
    }

    @GetMapping("/upcoming")
    public ResponseEntity<?> upcomingExams(Authentication auth) {
        AuthEntity student = null;
        if (auth != null) {
            student = authService.getCurrentUser(auth);
            if (!isStudentApproved(student)) {
                return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
            }
        }
        return ResponseEntity.ok(studentExamService.getUpcomingExams(student));
    }

    @PostMapping("/{examId}/eligibility")
    public ResponseEntity<?> examEligibility(@PathVariable Long examId, Authentication authentication) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            if (!isStudentApproved(student)) {
                return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
            }

            // Global single active exam guard in Redis
            String activeKey = "proctorx:active_exam:" + student.getId();
            Map<String, Object> existingLock = redisCacheService.get(activeKey, new TypeReference<Map<String, Object>>() {});
            if (existingLock != null) {
                String lockedExamId = String.valueOf(existingLock.get("examId"));
                if (!lockedExamId.equals(String.valueOf(examId))) {
                    return ResponseEntity.status(409).body(Map.of(
                            "message", "ACTIVE_EXAM_EXISTS",
                            "activeExam", existingLock
                    ));
                }
            }

            ExamEntity exam = submissionService.startExam(examId, student);
            if (!tenantAccessService.canStudentAccessExam(student, exam)) {
                return ResponseEntity.status(403).body("EXAM_NOT_ASSIGNED_TO_YOUR_COORDINATOR");
            }
            var existingSession = examSessionService.findSession(exam, student);
            if (existingSession.isPresent() && existingSession.get().getStatus()
                    != com.example.ProctorX.Entity.ExamSessionEntity.Status.ACTIVE) {
                return ResponseEntity.status(409).body(sessionErrorMessage(
                        existingSession.get().getStatus() == com.example.ProctorX.Entity.ExamSessionEntity.Status.WAITING
                                ? "SESSION_WAITING" : "SESSION_NOT_ACTIVE"));
            }

            // Register active exam in Redis
            Map<String, Object> lockData = new HashMap<>();
            lockData.put("examId", examId);
            lockData.put("examType", exam.getExamType() != null ? exam.getExamType() : "EXAM");
            lockData.put("title", exam.getTitle() != null ? exam.getTitle() : "Examination");
            lockData.put("startedAt", LocalDateTime.now().toString());
            redisCacheService.set(activeKey, lockData, (long) (exam.getDuration() > 0 ? exam.getDuration() : 60) + 15, TimeUnit.MINUTES);

            int existingStrikes = existingSession.map(ExamSessionEntity::getStrikeCount).orElse(0);
            int existingDisconnects = existingSession.map(ExamSessionEntity::getDisconnectCount).orElse(0);
            return ResponseEntity.ok(Map.of(
                    "examType", exam.getExamType(),
                    "title", exam.getTitle(),
                    "strikeCount", existingStrikes,
                    "disconnectCount", existingDisconnects,
                    "maxDisconnects", 3
            ));
        } catch (IllegalStateException exception) {
            return ResponseEntity.status(409).body(sessionErrorMessage(exception.getMessage()));
        }
    }

    @GetMapping("/{examId}/biometric-reference")
    public ResponseEntity<?> getBiometricReference(@PathVariable Long examId, Authentication authentication) {
        if (authentication == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(authentication);
        Map<String, Object> map = new HashMap<>();
        map.put("faceEnrolled", Boolean.TRUE.equals(student.getFaceEnrolled()));
        map.put("faceEmbedding", student.getFaceEmbedding());
        map.put("profileImageUrl", student.getProfileImageUrl());
        map.put("name", student.getName());
        return ResponseEntity.ok(map);
    }

    // START EXAM
    @PostMapping("/{examId}/start")
    public ResponseEntity<?> startExam(
            @PathVariable Long examId,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            if (!isStudentApproved(student)) {
                return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
            }
            ExamEntity exam1 = examRepository.findById(examId)
                    .orElseThrow();
            if (!tenantAccessService.canStudentAccessExam(student, exam1)) {
                return ResponseEntity.status(403).body("EXAM_NOT_ASSIGNED_TO_YOUR_COORDINATOR");
            }
            var existingSession = examSessionService.findSession(exam1, student);
            if (existingSession.isPresent()
                    && existingSession.get().getStatus() == com.example.ProctorX.Entity.ExamSessionEntity.Status.ACTIVE
                    && examSessionService.isTimeOver(existingSession.get())) {
                submissionService.forceSubmit(existingSession.get(),
                        "Your exam time ended and the current progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }

            ExamEntity exam = submissionService.startExam(examId, student);
            var examSession = examSessionService.createSession(exam1, student);

            if (examSessionService.isTimeOver(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended and the current progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }
            if (examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam was inactive for more than 10 minutes and the current progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_INACTIVE_SUBMITTED");
            }
            if (examSession.getDisconnectCount() > 3) {
                submissionService.forceSubmit(examSession,
                        "Your exam was submitted after exceeding the three allowed reconnects.",
                        ExamSessionEntity.Status.TERMINATED);
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.status(409).body("RECONNECT_LIMIT_REACHED");
            }

            Map<String, Object> responseMap = new HashMap<>();
            responseMap.put("exam", exam);
            responseMap.put("sessionId", examSession.getId());
            responseMap.put("sessionStartTime", examSession.getStartTime());
            responseMap.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            responseMap.put("disconnectCount", examSession.getDisconnectCount());
            responseMap.put("maxDisconnects", 3);
            responseMap.put("strikeCount", examSession.getStrikeCount());
            responseMap.put("tabToken", examSession.getActiveTabToken());
            responseMap.put("savedAnswers", submissionService.getSavedAnswersMap(examSession));
            responseMap.put("currentScore", examSession.getCurrentScore());

            return ResponseEntity.ok(responseMap);
        } catch (IllegalStateException e) {
            return ResponseEntity.status(409).body(sessionErrorMessage(e.getMessage()));
        }
    }

    // SUBMIT EXAM (ENTITY)
    @PostMapping("/{examId}/submit")
    public ResponseEntity<?> submitExam(
            @PathVariable Long examId,
            @RequestBody ExamSubmissionEntity submission,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            ExamEntity exam = examRepository.findById(examId)
                    .orElseThrow();
            AuthEntity student = authService.getCurrentUser(authentication);
            var examSession = examSessionService.getSession(exam, student);
            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED) {
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "alreadySubmitted", true));
            }
            if (examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.ok(Map.of(
                        "score", examSession.getCurrentScore(),
                        "terminated", true,
                        "message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Exam terminated due to proctoring violation limits."
                ));
            }

            examSessionService.validateTabToken(examSession, tabToken);

            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }

            Integer score = submissionService.submitExam(
                    examId,
                    student,
                    submission
            );
            examSessionService.markSubmitted(exam, student, score);

            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
                redisCacheService.delete("proctorx:learner_model:" + student.getId());
            }

            return ResponseEntity.ok(
                    Map.of("score", score)
            );
        } catch (IllegalStateException e) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            if ("EXAM_ALREADY_SUBMITTED".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("Exam already submitted");
            }
            return ResponseEntity.status(403).body("Exam not active");
        }
    }

    @PostMapping("/{examId}/heartbeat")
    public ResponseEntity<?> heartbeat(
            @PathVariable Long examId,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        AuthEntity student = authService.getCurrentUser(authentication);

        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow();
        var examSession = examSessionService.getSession(exam, student);

        if (examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
            }
            return ResponseEntity.status(403).body(Map.of(
                    "code", "EXAM_TERMINATED_BY_COORDINATOR",
                    "message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Your exam was submitted by the coordinator.",
                    "score", examSession.getCurrentScore(),
                    "totalMarks", exam.getTotalMarks()
            ));
        }
        if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED) {
            return ResponseEntity.status(409).body("EXAM_ALREADY_SUBMITTED");
        }

        try {
            examSessionService.validateTabToken(examSession, tabToken);
        } catch (IllegalStateException e) {
            return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
        }

        if (examSessionService.isTimeOver(examSession)) {
            submissionService.forceSubmit(examSession,
                    "Your exam time ended and the current progress was submitted.");
            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
            }
            return ResponseEntity
                    .status(409)
                    .body("EXAM_TIME_OVER_SUBMITTED");
        }
        if (examSession.getStatus() == ExamSessionEntity.Status.ACTIVE && examSessionService.isOverInactiveLimit(examSession)) {
            submissionService.forceSubmit(examSession,
                    "Your exam was inactive for more than 10 minutes and the current progress was submitted.");
            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
            }
            return ResponseEntity.status(409).body("EXAM_INACTIVE_SUBMITTED");
        }

        try {
            examSessionService.heartbeat(exam, student);
            Map<String, Object> body = new HashMap<>();
            body.put("status", "ACTIVE");
            body.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            body.put("disconnectCount", examSession.getDisconnectCount());
            body.put("strikeCount", examSession.getStrikeCount());
            return ResponseEntity.ok(body);
        } catch (ExamWarningException e) {
            Map<String, Object> body = new HashMap<>();
            body.put("status", "ACTIVE");
            body.put("warning", e.getMessage());
            body.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            body.put("disconnectCount", examSession.getDisconnectCount());
            body.put("strikeCount", examSession.getStrikeCount());
            return ResponseEntity
                    .status(200)
                    .header("X-EXAM-WARNING", "true")
                    .body(body);
        } catch (IllegalStateException e) {
            if ("SESSION_WAITING".equals(e.getMessage())) {
                Map<String, Object> holdBody = new HashMap<>();
                holdBody.put("status", "HOLD");
                holdBody.put("message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Your exam is temporarily paused by the coordinator.");
                holdBody.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
                holdBody.put("disconnectCount", examSession.getDisconnectCount());
                holdBody.put("strikeCount", examSession.getStrikeCount());
                return ResponseEntity.ok(holdBody);
            }
            if ("SESSION_TERMINATED".equals(e.getMessage())) {
                return ResponseEntity.status(403).body(Map.of(
                        "code", "EXAM_TERMINATED_BY_COORDINATOR",
                        "message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Your exam was submitted by the coordinator.",
                        "score", examSession.getCurrentScore(),
                        "totalMarks", exam.getTotalMarks()
                ));
            }
            return ResponseEntity.status(403).body(sessionErrorMessage(e.getMessage()));
        }
    }

    @PostMapping("/{examId}/progress")
    public ResponseEntity<?> saveProgress(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);
            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED) {
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "alreadySubmitted", true));
            }
            if (examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "terminated", true));
            }

            examSessionService.validateTabToken(examSession, tabToken);

            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }
            Map<Long, String> answers = extractAnswersMap(payload);
            return ResponseEntity.ok(Map.of("score", submissionService.saveMcqProgress(examSession, answers)));
        } catch (IllegalStateException exception) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(exception.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            return ResponseEntity.status(403).body(sessionErrorMessage(exception.getMessage()));
        }
    }

    @PostMapping("/{examId}/coding-progress")
    public ResponseEntity<?> saveCodingProgress(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);
            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED) {
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "alreadySubmitted", true));
            }
            if (examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "terminated", true));
            }

            examSessionService.validateTabToken(examSession, tabToken);

            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }
            int score = ((Number) payload.getOrDefault("score", 0)).intValue();
            submissionService.saveCodingProgress(examSession, score);
            return ResponseEntity.ok().build();
        } catch (IllegalStateException exception) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(exception.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            return ResponseEntity.status(403).body(sessionErrorMessage(exception.getMessage()));
        }
    }

    @PostMapping("/{examId}/malpractice")
    public ResponseEntity<?> logMalpractice(
            @PathVariable Long examId,
            @RequestParam String event,
            @RequestParam(defaultValue = "1") int count,
            Authentication authentication
    ) {
        AuthEntity student = authService.getCurrentUser(authentication);
        if (student != null) {
            String debounceKey = "proctorx:debounce:malpractice:" + student.getId() + ":" + examId + ":" + event;
            // Debounce duplicate identical violation events received within 2 seconds
            if (!redisCacheService.checkRateLimit(debounceKey, 1, 2)) {
                return ResponseEntity.ok().build();
            }
        }

        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow();

        try {
            MalPracticeLogEntity.EventType eventType =
                    MalPracticeLogEntity.EventType.valueOf(event);
            malPracticeLogService.logEvent(exam, student, eventType, count);
        } catch (IllegalArgumentException ignored) {
        }

        return ResponseEntity.ok().build();
    }

    @PostMapping("/{examId}/strike")
    @Transactional
    public ResponseEntity<?> recordStrike(
            @PathVariable Long examId,
            @RequestBody(required = false) Map<String, Object> payload,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);

            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED
                    || examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                return ResponseEntity.ok(Map.of(
                        "strikeCount", examSession.getStrikeCount(),
                        "maxStrikes", 3,
                        "terminated", examSession.getStatus() == ExamSessionEntity.Status.TERMINATED,
                        "score", examSession.getCurrentScore(),
                        "totalMarks", exam.getTotalMarks(),
                        "reason", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Exam session concluded."
                ));
            }

            examSessionService.validateTabToken(examSession, tabToken);

            if (examSession.getStatus() != ExamSessionEntity.Status.ACTIVE) {
                return ResponseEntity.ok(Map.of(
                        "strikeCount", examSession.getStrikeCount(),
                        "maxStrikes", 3,
                        "terminated", false,
                        "held", true
                ));
            }

            // Persist any latest student answers/score sent along with the strike
            persistLatestProgress(exam, examSession, payload);

            String rawEvent = payload != null && payload.get("event") != null ? String.valueOf(payload.get("event")) : "TAB_SWITCH";
            try {
                MalPracticeLogEntity.EventType eventType = MalPracticeLogEntity.EventType.valueOf(rawEvent);
                malPracticeLogService.logEvent(exam, student, eventType, examSession.getStrikeCount() + 1);
            } catch (IllegalArgumentException ignored) {
            }

            examSession = examSessionService.incrementStrike(examSession);

            if (examSession.getStrikeCount() >= 3) {
                String reason = payload != null && payload.get("reason") != null && !String.valueOf(payload.get("reason")).isBlank()
                        ? String.valueOf(payload.get("reason"))
                        : "Exam Terminated & Auto-Submitted: 3 security strikes reached (" + rawEvent.replace("_", " ") + ").";
                int finalScore = submissionService.forceSubmit(examSession, reason, ExamSessionEntity.Status.TERMINATED);
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                    redisCacheService.delete("proctorx:learner_model:" + student.getId());
                }
                return ResponseEntity.ok(Map.of(
                        "strikeCount", examSession.getStrikeCount(),
                        "maxStrikes", 3,
                        "terminated", true,
                        "score", finalScore,
                        "totalMarks", exam.getTotalMarks(),
                        "reason", reason
                ));
            }

            return ResponseEntity.ok(Map.of(
                    "strikeCount", examSession.getStrikeCount(),
                    "maxStrikes", 3,
                    "terminated", false
            ));
        } catch (IllegalStateException e) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            return ResponseEntity.status(403).body(sessionErrorMessage(e.getMessage()));
        }
    }

    @PostMapping("/{examId}/coding-submit")
    @Transactional
    public ResponseEntity<?> submitCodingExam(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            Integer score = payload != null && payload.get("score") instanceof Number n ? n.intValue() : null;

            ExamEntity exam = examRepository.findById(examId)
                    .orElseThrow();
            var examSession = examSessionService.getSession(exam, student);
            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED) {
                return ResponseEntity.ok(Map.of("score", examSession.getCurrentScore(), "alreadySubmitted", true));
            }
            if (examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.ok(Map.of(
                        "score", examSession.getCurrentScore(),
                        "terminated", true,
                        "message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : "Exam terminated due to proctoring violation limits."
                ));
            }

            examSessionService.validateTabToken(examSession, tabToken);
            examSessionService.requireActiveSession(exam, student);

            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }

            ExamSubmissionEntity submission = new ExamSubmissionEntity();
            submission.setExam(exam);
            submission.setStudent(student);
            submission.setScore(score != null ? score : 0);
            submission.setSubmittedAt(LocalDateTime.now());

            submissionService.saveCodingSubmission(submission);
            examSessionService.markSubmitted(exam, student, score != null ? score : 0);

            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
                redisCacheService.delete("proctorx:learner_model:" + student.getId());
            }

            return ResponseEntity.ok(Map.of("score", score != null ? score : 0));
        } catch (IllegalStateException e) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            if ("EXAM_ALREADY_SUBMITTED".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("Exam already submitted");
            }
            return ResponseEntity.status(403).body("Session not active");
        }
    }

    @PostMapping("/{examId}/halt")
    @Transactional
    public ResponseEntity<?> haltExam(
            @PathVariable Long examId,
            @RequestParam(required = false, defaultValue = "Exam interrupted by AI Proctoring (Face absence / Tab limit).") String reason,
            @RequestBody(required = false) Map<String, Object> payload,
            @RequestHeader(value = "X-Exam-Tab-Token", required = false) String tabToken,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);

            String finalReason = (payload != null && payload.get("reason") != null && !String.valueOf(payload.get("reason")).isBlank())
                    ? String.valueOf(payload.get("reason"))
                    : (reason != null && !reason.isBlank() ? reason : "Exam interrupted by AI Proctoring (Face absence / Tab limit).");

            if (examSession.getStatus() == ExamSessionEntity.Status.SUBMITTED
                    || examSession.getStatus() == ExamSessionEntity.Status.TERMINATED) {
                if (student != null) {
                    redisCacheService.delete("proctorx:active_exam:" + student.getId());
                }
                return ResponseEntity.ok(Map.of(
                        "status", examSession.getStatus().name(),
                        "terminated", examSession.getStatus() == ExamSessionEntity.Status.TERMINATED,
                        "message", examSession.getStatusMessage() != null ? examSession.getStatusMessage() : finalReason,
                        "score", examSession.getCurrentScore(),
                        "totalMarks", exam.getTotalMarks()
                ));
            }

            examSessionService.validateTabToken(examSession, tabToken);
            persistLatestProgress(exam, examSession, payload);
            int finalScore = submissionService.forceSubmit(examSession, finalReason, ExamSessionEntity.Status.TERMINATED);

            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
                redisCacheService.delete("proctorx:learner_model:" + student.getId());
            }
            return ResponseEntity.ok(Map.of(
                    "status", "TERMINATED",
                    "terminated", true,
                    "message", finalReason,
                    "score", finalScore,
                    "totalMarks", exam.getTotalMarks()
            ));
        } catch (IllegalStateException e) {
            if ("SESSION_ACTIVE_IN_OTHER_TAB".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("SESSION_ACTIVE_IN_OTHER_TAB");
            }
            return ResponseEntity.badRequest().body(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        }
    }

    private void persistLatestProgress(ExamEntity exam, ExamSessionEntity examSession, Map<String, Object> payload) {
        if (payload == null || examSession.getStatus() != ExamSessionEntity.Status.ACTIVE) {
            return;
        }
        if (exam.getExamType() == ExamEntity.ExamType.MCQ) {
            Map<Long, String> answers = extractAnswersMap(payload);
            if (!answers.isEmpty()) {
                submissionService.saveMcqProgress(examSession, answers);
            }
        } else if (payload.get("score") instanceof Number n) {
            submissionService.saveCodingProgress(examSession, n.intValue());
        }
    }

    private Map<Long, String> extractAnswersMap(Map<String, Object> payload) {
        Map<Long, String> answers = new HashMap<>();
        if (payload == null) {
            return answers;
        }
        Object rawAnswers = payload.get("answers");
        if (rawAnswers instanceof Map<?, ?> answerMap) {
            for (Map.Entry<?, ?> entry : answerMap.entrySet()) {
                if (entry.getKey() != null && entry.getValue() != null) {
                    answers.put(Long.valueOf(entry.getKey().toString()), String.valueOf(entry.getValue()));
                }
            }
        }
        return answers;
    }

    private String sessionErrorMessage(String error) {
        return switch (error) {
            case "EXAM_ALREADY_SUBMITTED", "SESSION_NOT_ACTIVE" -> "EXAM_ALREADY_SUBMITTED";
            case "SESSION_WAITING", "SESSION_LOCKED" -> "SESSION_WAITING";
            case "SESSION_TERMINATED" -> "EXAM_TERMINATED_BY_COORDINATOR";
            default -> "EXAM_NOT_ACTIVE";
        };
    }
}
