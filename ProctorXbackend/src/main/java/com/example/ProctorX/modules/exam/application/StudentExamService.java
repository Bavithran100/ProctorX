package com.example.ProctorX.Service.Impl;

import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.ExamEntity;
import com.example.ProctorX.Entity.ExamSessionEntity;
import com.example.ProctorX.Entity.ExamSubmissionEntity;
import com.example.ProctorX.Entity.QuestionEntity;
import com.example.ProctorX.Repository.ExamRepository;
import com.example.ProctorX.Repository.ExamSessionRepository;
import com.example.ProctorX.Repository.ExamSubmissionRepository;
import com.example.ProctorX.Repository.QuestionRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.*;

@Service
@RequiredArgsConstructor
public class StudentExamService {

    private final ExamRepository examRepository;
    private final ExamSubmissionRepository submissionRepository;
    private final QuestionRepository questionRepository;
    private final ExamSessionRepository sessionRepository;
    private final TenantAccessService tenantAccessService;

    public List<ExamEntity> getTodaysExams() {
        return getTodaysExams(null);
    }

    public List<ExamEntity> getTodaysExams(AuthEntity student) {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(LocalTime.MAX);
        return examRepository.findTodaysExams(startOfDay, endOfDay).stream()
                .filter(e -> student == null || tenantAccessService.canStudentAccessExam(student, e))
                .toList();
    }

    public List<ExamEntity> getUpcomingExams() {
        return getUpcomingExams(null);
    }

    public List<ExamEntity> getUpcomingExams(AuthEntity student) {
        LocalDateTime now = LocalDateTime.now();
        return examRepository.findUpcomingExams(now).stream()
                .filter(e -> student == null || tenantAccessService.canStudentAccessExam(student, e))
                .toList();
    }

    // Get Live active exams: ONLY currently open window AND authored by student's coordinator AND not yet attended/submitted
    public List<Map<String, Object>> getLiveExams(AuthEntity student, String dateStr, String type, String search) {
        LocalDateTime now = LocalDateTime.now();
        List<ExamEntity> allPublished = examRepository.findAll().stream()
                .filter(e -> e.getStatus() == ExamEntity.ExamStatus.PUBLISHED)
                .filter(e -> e.getStartTime() != null && !now.isBefore(e.getStartTime()))
                .filter(e -> e.getEndTime() != null && now.isBefore(e.getEndTime()))
                .filter(e -> student == null || tenantAccessService.canStudentAccessExam(student, e))
                .toList();

        return allPublished.stream()
                .filter(e -> {
                    if (dateStr != null && !dateStr.trim().isEmpty()) {
                        try {
                            LocalDate targetDate = LocalDate.parse(dateStr.trim());
                            if (e.getStartTime() == null || !e.getStartTime().toLocalDate().equals(targetDate)) {
                                return false;
                            }
                        } catch (Exception ignored) {}
                    }

                    if (type != null && !type.equalsIgnoreCase("ALL") && !type.trim().isEmpty()) {
                        if (e.getExamType() == null || !e.getExamType().name().equalsIgnoreCase(type.trim())) {
                            return false;
                        }
                    }

                    if (search != null && !search.trim().isEmpty()) {
                        String q = search.trim().toLowerCase();
                        boolean matchTitle = e.getTitle() != null && e.getTitle().toLowerCase().contains(q);
                        boolean matchCoord = e.getCoordinatorName() != null && e.getCoordinatorName().toLowerCase().contains(q);
                        boolean matchDesc = e.getDescription() != null && e.getDescription().toLowerCase().contains(q);
                        if (!matchTitle && !matchCoord && !matchDesc) {
                            return false;
                        }
                    }

                    if (student != null) {
                        boolean hasSubmitted = submissionRepository.existsByExam_IdAndStudent_Id(e.getId(), student.getId());
                        var sessionOpt = sessionRepository.findByExam_IdAndStudent_Id(e.getId(), student.getId());
                        if (sessionOpt.isPresent()) {
                            ExamSessionEntity.Status st = sessionOpt.get().getStatus();
                            if (st == ExamSessionEntity.Status.SUBMITTED || st == ExamSessionEntity.Status.TERMINATED) {
                                return false;
                            }
                        } else if (hasSubmitted) {
                            return false;
                        }
                    }

                    return true;
                })
                .sorted(Comparator.comparing(ExamEntity::getStartTime, Comparator.nullsLast(Comparator.naturalOrder())))
                .map(e -> {
                    Map<String, Object> map = new HashMap<>();
                    map.put("id", e.getId());
                    map.put("title", e.getTitle());
                    map.put("description", e.getDescription());
                    map.put("duration", e.getDuration());
                    map.put("totalMarks", e.getTotalMarks());
                    map.put("questionCount", e.getQuestionCount());
                    map.put("startTime", e.getStartTime());
                    map.put("endTime", e.getEndTime());
                    map.put("coordinatorName", e.getCoordinatorName() != null ? e.getCoordinatorName() : "Faculty Coordinator");
                    map.put("examType", e.getExamType() != null ? e.getExamType().name() : "MCQ");

                    String sessionStatus = null;
                    if (student != null) {
                        var sessionOpt = sessionRepository.findByExam_IdAndStudent_Id(e.getId(), student.getId());
                        if (sessionOpt.isPresent() && sessionOpt.get().getStatus() != null) {
                            sessionStatus = sessionOpt.get().getStatus().name();
                        }
                    }

                    map.put("hasSubmitted", false);
                    map.put("canEnter", true);
                    map.put("sessionStatus", sessionStatus);
                    map.put("windowActive", true);

                    return map;
                })
                .toList();
    }

    // Get Attended Exams (completed / terminated by student) with windowActive flag
    public List<Map<String, Object>> getAttendedExams(AuthEntity student) {
        if (student == null) return List.of();
        LocalDateTime now = LocalDateTime.now();
        List<ExamSubmissionEntity> submissions = submissionRepository.findByStudentEmailOrderBySubmittedAtDesc(student.getEmail());

        return submissions.stream()
                .filter(sub -> {
                    ExamEntity exam = sub.getExam();
                    if (exam == null) return false;
                    var sessionOpt = sessionRepository.findByExam_IdAndStudent_Id(exam.getId(), student.getId());
                    // If coordinator reset the attempt back to ACTIVE, it belongs in Live Exams for retake
                    return sessionOpt.isEmpty() || sessionOpt.get().getStatus() != ExamSessionEntity.Status.ACTIVE;
                })
                .map(sub -> {
                    Map<String, Object> map = new HashMap<>();
                    ExamEntity exam = sub.getExam();
                    int total = exam.getTotalMarks() > 0 ? exam.getTotalMarks() : 100;
                    int score = sub.getScore() != null ? sub.getScore() : 0;
                    int percentage = Math.round(((float) score / total) * 100);
                    boolean windowActive = exam.getStartTime() != null
                            && exam.getEndTime() != null
                            && !now.isBefore(exam.getStartTime())
                            && now.isBefore(exam.getEndTime());
                    String sessionStatus = sessionRepository.findByExam_IdAndStudent_Id(exam.getId(), student.getId())
                            .map(s -> s.getStatus() != null ? s.getStatus().name() : "SUBMITTED")
                            .orElse("SUBMITTED");

                    map.put("submissionId", sub.getId());
                    map.put("examId", exam.getId());
                    map.put("title", exam.getTitle());
                    map.put("description", exam.getDescription());
                    map.put("examType", exam.getExamType() != null ? exam.getExamType().name() : "MCQ");
                    map.put("duration", exam.getDuration());
                    map.put("score", score);
                    map.put("totalMarks", total);
                    map.put("percentage", percentage);
                    map.put("isPass", score >= (total / 2));
                    map.put("coordinatorName", exam.getCoordinatorName() != null ? exam.getCoordinatorName() : "Faculty Coordinator");
                    map.put("startTime", exam.getStartTime());
                    map.put("endTime", exam.getEndTime());
                    map.put("submittedAt", sub.getSubmittedAt());
                    map.put("windowActive", windowActive);
                    map.put("sessionStatus", sessionStatus);
                    return map;
                }).toList();
    }

    // Get Missed Exams (window concluded, authored by student's coordinator, and not submitted)
    public List<ExamEntity> getMissedExams(AuthEntity student) {
        LocalDateTime now = LocalDateTime.now();
        return examRepository.findAll().stream()
                .filter(e -> e.getStatus() == ExamEntity.ExamStatus.PUBLISHED)
                .filter(e -> e.getEndTime() != null && e.getEndTime().isBefore(now))
                .filter(e -> student == null || tenantAccessService.canStudentAccessExam(student, e))
                .filter(e -> student == null || !submissionRepository.existsByExam_IdAndStudent_Id(e.getId(), student.getId()))
                .sorted(Comparator.comparing(ExamEntity::getEndTime, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
    }

    // Start Virtual Contest (sanitized exam for practice)
    public ExamEntity getVirtualContestExam(Long examId) {
        return examRepository.findById(examId)
                .orElseThrow(() -> new RuntimeException("Exam not found"));
    }

    // Calculate virtual score without database persistence
    public Map<String, Object> evaluateVirtualSubmission(Long examId, Map<String, Object> payload) {
        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow(() -> new RuntimeException("Exam not found"));

        int totalMarks = exam.getTotalMarks() > 0 ? exam.getTotalMarks() : 100;
        int score = 0;

        if (exam.getExamType() == ExamEntity.ExamType.MCQ) {
            Object rawAnswers = payload.get("answers");
            if (rawAnswers instanceof Map<?, ?> answerMap) {
                for (Map.Entry<?, ?> entry : answerMap.entrySet()) {
                    try {
                        Long qId = Long.valueOf(entry.getKey().toString());
                        String selected = String.valueOf(entry.getValue());
                        QuestionEntity question = questionRepository.findById(qId).orElse(null);
                        if (question != null && question.getExam().getId().equals(examId)) {
                            if (question.getCorrectOption() != null && question.getCorrectOption().equalsIgnoreCase(selected)) {
                                score += question.getMarks();
                            }
                        }
                    } catch (Exception ignored) {}
                }
            }
        } else {
            // Coding virtual score from test cases
            score = ((Number) payload.getOrDefault("score", 0)).intValue();
        }

        score = Math.max(0, Math.min(score, totalMarks));
        int percentage = Math.round(((float) score / totalMarks) * 100);
        boolean isPass = score >= (totalMarks / 2);

        return Map.of(
                "score", score,
                "totalMarks", totalMarks,
                "percentage", percentage,
                "isPass", isPass,
                "isVirtual", true,
                "message", "Virtual contest evaluation complete! Practice score calculated (not saved to official records)."
        );
    }
}
