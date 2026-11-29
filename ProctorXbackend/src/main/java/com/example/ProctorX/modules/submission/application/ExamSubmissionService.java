package com.example.ProctorX.Service.Impl;

import com.example.ProctorX.Entity.*;
import com.example.ProctorX.Repository.ExamRepository;
import com.example.ProctorX.Repository.ExamSessionRepository;
import com.example.ProctorX.Repository.ExamSubmissionRepository;
import com.example.ProctorX.Repository.QuestionRepository;
import com.example.ProctorX.Service.EmailService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class ExamSubmissionService {

    private final ExamRepository examRepository;
    private final QuestionRepository questionRepository;
    private final ExamSubmissionRepository submissionRepository;
    private final ExamSessionRepository sessionRepository;
    private final EmailService emailService;

    // START EXAM
    public ExamEntity startExam(Long examId, AuthEntity student) {
        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow(() -> new RuntimeException("Exam not found"));

        LocalDateTime now = LocalDateTime.now();
        if (now.isBefore(exam.getStartTime()) || now.isAfter(exam.getEndTime())) {
            throw new IllegalStateException("EXAM_NOT_ACTIVE");
        }

        return exam;
    }

    // SUBMIT EXAM (entity based)
    public int submitExam(
            Long examId,
            AuthEntity student,
            ExamSubmissionEntity submission
    ) {
        ExamEntity exam = examRepository.findById(examId)
                .orElseThrow(() -> new RuntimeException("Exam not found"));

        var sessionOpt = sessionRepository.findByExamAndStudent(exam, student);
        boolean hasActiveSession = sessionOpt.isPresent() && sessionOpt.get().getStatus() == ExamSessionEntity.Status.ACTIVE;

        if (!hasActiveSession && submissionRepository.existsByExam_IdAndStudent_Id(examId, student.getId())) {
            throw new IllegalStateException("EXAM_ALREADY_SUBMITTED");
        }

        ExamSubmissionEntity targetSubmission = submissionRepository
                .findByExam_IdAndStudent_Id(examId, student.getId())
                .orElse(submission);

        targetSubmission.setExam(exam);
        targetSubmission.setStudent(student);
        targetSubmission.setSubmittedAt(LocalDateTime.now());

        int score = 0;
        Set<Long> answeredQuestionIds = new HashSet<>();
        List<AnswerEntity> calculatedAnswers = new ArrayList<>();

        for (AnswerEntity ans : submission.getAnswers()) {
            QuestionEntity question = questionRepository
                    .findById(ans.getQuestion().getId())
                    .orElseThrow(() -> new RuntimeException("Question not found"));

            if (!question.getExam().getId().equals(examId)) {
                throw new IllegalArgumentException("Question does not belong to this exam");
            }

            if (!answeredQuestionIds.add(question.getId())) {
                throw new IllegalArgumentException("A question can only be answered once");
            }

            ans.setSubmission(targetSubmission);
            ans.setQuestion(question);
            calculatedAnswers.add(ans);

            if (question.getCorrectOption().equalsIgnoreCase(ans.getSelectedOption())) {
                score += question.getMarks();
            }
        }

        if (targetSubmission.getAnswers() != null) {
            targetSubmission.getAnswers().clear();
            targetSubmission.getAnswers().addAll(calculatedAnswers);
        } else {
            targetSubmission.setAnswers(calculatedAnswers);
        }

        targetSubmission.setScore(score);
        submissionRepository.save(targetSubmission);

        if (sessionOpt.isPresent()) {
            ExamSessionEntity s = sessionOpt.get();
            s.setStatus(ExamSessionEntity.Status.SUBMITTED);
            s.setCurrentScore(score);
            s.setStatusMessage("Your exam has been submitted.");
            sessionRepository.save(s);
        }

        try {
            emailService.sendExamScoreEmail(
                    student.getEmail(),
                    student.getName(),
                    exam.getTitle(),
                    exam.getExamType() != null ? exam.getExamType().name() : "MCQ",
                    score,
                    exam.getTotalMarks(),
                    exam.getCoordinatorName()
            );
        } catch (Exception ignored) {}

        return score;
    }

    public List<ExamSubmissionEntity> getMyResults(String email) {
        return submissionRepository.findByStudentEmailOrderBySubmittedAtDesc(email);
    }

    public void saveCodingSubmission(ExamSubmissionEntity submission) {
        Long examId = submission.getExam().getId();
        Long studentId = submission.getStudent().getId();

        var sessionOpt = sessionRepository.findByExam_IdAndStudent_Id(examId, studentId);
        boolean hasActiveSession = sessionOpt.isPresent() && sessionOpt.get().getStatus() == ExamSessionEntity.Status.ACTIVE;

        if (!hasActiveSession && submissionRepository.existsByExam_IdAndStudent_Id(examId, studentId)) {
            throw new IllegalStateException("EXAM_ALREADY_SUBMITTED");
        }

        ExamSubmissionEntity targetSub = submissionRepository
                .findByExam_IdAndStudent_Id(examId, studentId)
                .orElse(submission);

        targetSub.setExam(submission.getExam());
        targetSub.setStudent(submission.getStudent());
        targetSub.setScore(submission.getScore());
        targetSub.setSubmittedAt(LocalDateTime.now());

        submissionRepository.save(targetSub);

        if (sessionOpt.isPresent()) {
            ExamSessionEntity s = sessionOpt.get();
            s.setStatus(ExamSessionEntity.Status.SUBMITTED);
            s.setCurrentScore(submission.getScore() != null ? submission.getScore() : 0);
            s.setStatusMessage("Your coding exam has been submitted.");
            sessionRepository.save(s);
        }

        try {
            emailService.sendExamScoreEmail(
                    targetSub.getStudent().getEmail(),
                    targetSub.getStudent().getName(),
                    targetSub.getExam().getTitle(),
                    "CODING",
                    targetSub.getScore() != null ? targetSub.getScore() : 0,
                    targetSub.getExam().getTotalMarks(),
                    targetSub.getExam().getCoordinatorName()
            );
        } catch (Exception ignored) {}
    }

    public int saveMcqProgress(ExamSessionEntity session, Map<Long, String> answers) {
        if (session.getStatus() != ExamSessionEntity.Status.ACTIVE) {
            throw new IllegalStateException("SESSION_NOT_ACTIVE");
        }

        int score = 0;
        for (Map.Entry<Long, String> answer : answers.entrySet()) {
            QuestionEntity question = questionRepository.findById(answer.getKey())
                    .orElseThrow(() -> new IllegalArgumentException("Question not found"));
            if (!question.getExam().getId().equals(session.getExam().getId())) {
                throw new IllegalArgumentException("Question does not belong to this exam");
            }
            if (question.getCorrectOption().equalsIgnoreCase(answer.getValue())) {
                score += question.getMarks();
            }
        }

        session.setSavedAnswersJson(serializeAnswers(answers));
        session.setCurrentScore(score);
        sessionRepository.save(session);
        return score;
    }

    public void saveCodingProgress(ExamSessionEntity session, int score) {
        if (session.getStatus() != ExamSessionEntity.Status.ACTIVE) {
            throw new IllegalStateException("SESSION_NOT_ACTIVE");
        }
        session.setCurrentScore(Math.max(0, Math.min(score, session.getExam().getTotalMarks())));
        sessionRepository.save(session);
    }

    public int forceSubmit(ExamSessionEntity session, String message) {
        return forceSubmit(session, message, ExamSessionEntity.Status.SUBMITTED);
    }

    public int forceSubmit(ExamSessionEntity session, String message, ExamSessionEntity.Status finalStatus) {
        Long examId = session.getExam().getId();
        Long studentId = session.getStudent().getId();

        ExamSubmissionEntity submission = submissionRepository
                .findByExam_IdAndStudent_Id(examId, studentId)
                .orElseGet(() -> {
                    ExamSubmissionEntity sub = new ExamSubmissionEntity();
                    sub.setExam(session.getExam());
                    sub.setStudent(session.getStudent());
                    return sub;
                });
        submission.setSubmittedAt(LocalDateTime.now());

        int score = session.getCurrentScore();
        if (session.getExam().getExamType() == ExamEntity.ExamType.MCQ) {
            Map<Long, String> answers = readSavedAnswers(session.getSavedAnswersJson());
            if (!answers.isEmpty()) {
                score = 0;
                List<AnswerEntity> calculatedAnswers = new ArrayList<>();
                for (Map.Entry<Long, String> answer : answers.entrySet()) {
                    QuestionEntity question = questionRepository.findById(answer.getKey()).orElse(null);
                    if (question != null && question.getExam().getId().equals(session.getExam().getId())) {
                        AnswerEntity savedAnswer = new AnswerEntity();
                        savedAnswer.setSubmission(submission);
                        savedAnswer.setQuestion(question);
                        savedAnswer.setSelectedOption(answer.getValue());
                        calculatedAnswers.add(savedAnswer);
                        if (question.getCorrectOption().equalsIgnoreCase(answer.getValue())) {
                            score += question.getMarks();
                        }
                    }
                }
                if (submission.getAnswers() != null) {
                    submission.getAnswers().clear();
                    submission.getAnswers().addAll(calculatedAnswers);
                } else {
                    submission.setAnswers(calculatedAnswers);
                }
            }
        }

        submission.setScore(score);
        submissionRepository.save(submission);
        session.setCurrentScore(score);
        session.setStatus(finalStatus != null ? finalStatus : ExamSessionEntity.Status.SUBMITTED);
        session.setStatusMessage(message);
        session.setActiveTabToken(null);
        sessionRepository.save(session);

        try {
            emailService.sendExamScoreEmail(
                    session.getStudent().getEmail(),
                    session.getStudent().getName(),
                    session.getExam().getTitle(),
                    session.getExam().getExamType() != null ? session.getExam().getExamType().name() : "MCQ",
                    score,
                    session.getExam().getTotalMarks(),
                    session.getExam().getCoordinatorName()
            );
        } catch (Exception ignored) {}

        return score;
    }

    public Map<Long, String> getSavedAnswersMap(ExamSessionEntity session) {
        if (session == null) return Map.of();
        return readSavedAnswers(session.getSavedAnswersJson());
    }

    private Map<Long, String> readSavedAnswers(String savedAnswersJson) {
        if (savedAnswersJson == null || savedAnswersJson.isBlank()) {
            return Map.of();
        }
        Map<Long, String> answers = new HashMap<>();
        for (String item : savedAnswersJson.split(";")) {
            String[] parts = item.split(":", 2);
            if (parts.length == 2) {
                try {
                    answers.put(Long.valueOf(parts[0]), parts[1]);
                } catch (NumberFormatException ignored) {
                    // Ignore malformed saved data rather than preventing a forced submission.
                }
            }
        }
        return answers;
    }

    private String serializeAnswers(Map<Long, String> answers) {
        StringBuilder serialized = new StringBuilder();
        for (Map.Entry<Long, String> answer : answers.entrySet()) {
            if (answer.getValue() != null && !answer.getValue().contains(":")) {
                serialized.append(answer.getKey()).append(':').append(answer.getValue()).append(';');
            }
        }
        return serialized.toString();
    }
}
