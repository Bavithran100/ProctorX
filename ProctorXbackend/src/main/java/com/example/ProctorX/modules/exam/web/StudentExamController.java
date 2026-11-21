package com.example.ProctorX.Controller;

import com.example.ProctorX.Config.ExamWarningException;
import com.example.ProctorX.Config.RedisCacheService;
import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.ExamEntity;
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

    @GetMapping("/today")
    public ResponseEntity<?> getTodaysExams(Authentication auth) {
        if (auth == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(auth);
        if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getTodaysExams());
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
        if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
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
        if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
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
        if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
            return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
        }
        return ResponseEntity.ok(studentExamService.getMissedExams(student));
    }

    @GetMapping("/{examId}/virtual-start")
    public ResponseEntity<?> startVirtualContest(@PathVariable Long examId, Authentication authentication) {
        if (authentication == null) {
            return ResponseEntity.status(401).build();
        }
        AuthEntity student = authService.getCurrentUser(authentication);
        if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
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
        if (auth != null) {
            AuthEntity student = authService.getCurrentUser(auth);
            if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
                return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
            }
        }
        return ResponseEntity.ok(studentExamService.getUpcomingExams());
    }

    @GetMapping("/{examId}/eligibility")
    public ResponseEntity<?> examEligibility(@PathVariable Long examId, Authentication authentication) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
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

            return ResponseEntity.ok(Map.of("examType", exam.getExamType(), "title", exam.getTitle()));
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
    @GetMapping("/{examId}/start")
    public ResponseEntity<?> startExam(
            @PathVariable Long examId,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            if (student.getRole() != AuthEntity.Role.ADMIN && Boolean.FALSE.equals(student.getApproved())) {
                return ResponseEntity.status(403).body("ACCOUNT_NOT_APPROVED");
            }
            ExamEntity exam1 = examRepository.findById(examId)
                    .orElseThrow();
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
                        "Your exam was submitted after exceeding the three allowed reconnects.");
                return ResponseEntity.status(409).body("RECONNECT_LIMIT_REACHED");
            }

            Map<String, Object> responseMap = new HashMap<>();
            responseMap.put("exam", exam);
            responseMap.put("sessionId", examSession.getId());
            responseMap.put("sessionStartTime", examSession.getStartTime());
            responseMap.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            responseMap.put("disconnectCount", examSession.getDisconnectCount());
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
            Authentication authentication
    ) {
        try {
            ExamEntity exam = examRepository.findById(examId)
                    .orElseThrow();
            AuthEntity student = authService.getCurrentUser(authentication);
            var examSession = examSessionService.getSession(exam, student);
            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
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
            if ("EXAM_ALREADY_SUBMITTED".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("Exam already submitted");
            }
            return ResponseEntity.status(403).body("Exam not active");
        }
    }

    @PostMapping("/{examId}/heartbeat")
    public ResponseEntity<?> heartbeat(
            @PathVariable Long examId,
            Authentication authentication
    ) {
        AuthEntity student = authService.getCurrentUser(authentication);

        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow();
        var examSession = examSessionService.getSession(exam, student);
        if (examSessionService.isTimeOver(examSession)) {
            submissionService.forceSubmit(examSession,
                    "Your exam time ended and the current progress was submitted.");
            return ResponseEntity
                    .status(409)
                    .body("EXAM_TIME_OVER_SUBMITTED");
        }
        if (examSessionService.isOverInactiveLimit(examSession)) {
            submissionService.forceSubmit(examSession,
                    "Your exam was inactive for more than 10 minutes and the current progress was submitted.");
            return ResponseEntity.status(409).body("EXAM_INACTIVE_SUBMITTED");
        }

        try {
            examSessionService.heartbeat(exam, student);
            Map<String, Object> body = new HashMap<>();
            body.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            body.put("disconnectCount", examSession.getDisconnectCount());
            return ResponseEntity.ok(body);
        } catch (ExamWarningException e) {
            Map<String, Object> body = new HashMap<>();
            body.put("warning", e.getMessage());
            body.put("remainingSeconds", examSessionService.remainingSeconds(examSession));
            body.put("disconnectCount", examSession.getDisconnectCount());
            return ResponseEntity
                    .status(200)
                    .header("X-EXAM-WARNING", "true")
                    .body(body);
        } catch (IllegalStateException e) {
            return ResponseEntity.status(403).body(sessionErrorMessage(e.getMessage()));
        }
    }

    @PostMapping("/{examId}/progress")
    public ResponseEntity<?> saveProgress(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);
            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }
            Map<Long, String> answers = new HashMap<>();
            Object rawAnswers = payload.get("answers");
            if (rawAnswers instanceof Map<?, ?> answerMap) {
                for (Map.Entry<?, ?> entry : answerMap.entrySet()) {
                    answers.put(Long.valueOf(entry.getKey().toString()), String.valueOf(entry.getValue()));
                }
            }
            return ResponseEntity.ok(Map.of("score", submissionService.saveMcqProgress(examSession, answers)));
        } catch (IllegalStateException exception) {
            return ResponseEntity.status(403).body(sessionErrorMessage(exception.getMessage()));
        }
    }

    @PostMapping("/{examId}/coding-progress")
    public ResponseEntity<?> saveCodingProgress(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            var examSession = examSessionService.getSession(exam, student);
            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }
            int score = ((Number) payload.getOrDefault("score", 0)).intValue();
            submissionService.saveCodingProgress(examSession, score);
            return ResponseEntity.ok().build();
        } catch (IllegalStateException exception) {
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

        MalPracticeLogEntity.EventType eventType =
                MalPracticeLogEntity.EventType.valueOf(event);

        malPracticeLogService.logEvent(exam, student, eventType, count);

        return ResponseEntity.ok().build();
    }

    @PostMapping("/{examId}/coding-submit")
    @Transactional
    public ResponseEntity<?> submitCodingExam(
            @PathVariable Long examId,
            @RequestBody Map<String, Object> payload,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            Integer score = (Integer) payload.get("score");

            ExamEntity exam = examRepository.findById(examId)
                    .orElseThrow();
            examSessionService.requireActiveSession(exam, student);
            var examSession = examSessionService.getSession(exam, student);
            if (examSessionService.isTimeOver(examSession) || examSessionService.isOverInactiveLimit(examSession)) {
                submissionService.forceSubmit(examSession,
                        "Your exam time ended or the session was inactive too long; saved progress was submitted.");
                return ResponseEntity.status(409).body("EXAM_TIME_OVER_SUBMITTED");
            }

            ExamSubmissionEntity submission = new ExamSubmissionEntity();
            submission.setExam(exam);
            submission.setStudent(student);
            submission.setScore(score);
            submission.setSubmittedAt(LocalDateTime.now());

            submissionService.saveCodingSubmission(submission);
            examSessionService.markSubmitted(exam, student, score);

            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
                redisCacheService.delete("proctorx:learner_model:" + student.getId());
            }

            return ResponseEntity.ok(Map.of("score", score));
        } catch (IllegalStateException e) {
            if ("EXAM_ALREADY_SUBMITTED".equals(e.getMessage())) {
                return ResponseEntity.status(409).body("Exam already submitted");
            }
            return ResponseEntity.status(403).body("Session not active");
        }
    }

    @PostMapping("/{examId}/halt")
    public ResponseEntity<?> haltExam(
            @PathVariable Long examId,
            @RequestParam(required = false, defaultValue = "Exam interrupted by AI Proctoring (Face absence / Tab limit).") String reason,
            Authentication authentication
    ) {
        try {
            AuthEntity student = authService.getCurrentUser(authentication);
            ExamEntity exam = examRepository.findById(examId).orElseThrow();
            examSessionService.haltSession(exam, student, reason);
            if (student != null) {
                redisCacheService.delete("proctorx:active_exam:" + student.getId());
            }
            return ResponseEntity.ok(Map.of("status", "TERMINATED", "message", reason));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        }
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
