package com.example.ProctorX.Controller;

import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.CodingQuestionEntity;
import com.example.ProctorX.Entity.ExamEntity;
import com.example.ProctorX.Entity.QuestionEntity;
import com.example.ProctorX.Entity.TestCaseEntity;
import com.example.ProctorX.Service.Impl.ExamService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin/exams")
@PreAuthorize("hasAnyRole('ADMIN', 'SUPER_ADMIN', 'COLLEGE_ADMIN', 'COORDINATOR')")
public class ExamController {

    @Autowired
    private ExamService examService;

    @Autowired
    private com.example.ProctorX.Service.AuthService authService;

    private boolean isUserAuthorized(AuthEntity user) {
        if (user == null) return false;
        AuthEntity.Role role = user.getRole();
        return role == AuthEntity.Role.SUPER_ADMIN
                || role == AuthEntity.Role.ADMIN
                || role == AuthEntity.Role.COLLEGE_ADMIN
                || role == AuthEntity.Role.COORDINATOR;
    }

    // CREATE EXAM
    @PostMapping
    public ResponseEntity<?> createExam(@RequestBody ExamEntity exam, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.createExam(exam, auth));
    }

    // GET EXAM DETAILS
    @GetMapping("/{examId}")
    public ResponseEntity<?> getExamDetails(@PathVariable Long examId) {
        ExamEntity exam = examService.getExam(examId);
        int codingCount = exam.getCodingQuestions() != null ? exam.getCodingQuestions().size() : 0;
        int mcqCount = exam.getQuestions() != null ? exam.getQuestions().size() : 0;
        int actualCount = exam.getExamType() == ExamEntity.ExamType.CODING ? codingCount : mcqCount;

        Map<String, Object> map = new java.util.HashMap<>();
        map.put("id", exam.getId());
        map.put("title", exam.getTitle() != null ? exam.getTitle() : "");
        map.put("description", exam.getDescription() != null ? exam.getDescription() : "");
        map.put("duration", exam.getDuration());
        map.put("totalMarks", exam.getTotalMarks());
        map.put("questionCount", exam.getQuestionCount());
        map.put("actualQuestionCount", actualCount);
        map.put("status", exam.getStatus() != null ? exam.getStatus().name() : "DRAFT");
        map.put("examType", exam.getExamType() != null ? exam.getExamType().name() : "MCQ");
        map.put("coordinatorName", exam.getCoordinatorName() != null ? exam.getCoordinatorName() : "");
        map.put("startTime", exam.getStartTime() != null ? exam.getStartTime().toString() : "");
        map.put("endTime", exam.getEndTime() != null ? exam.getEndTime().toString() : "");

        return ResponseEntity.ok(map);
    }

    // GET CODING QUESTIONS FOR EXAM
    @GetMapping("/{examId}/coding-questions")
    public List<CodingQuestionEntity> getCodingQuestions(@PathVariable Long examId) {
        return examService.getCodingQuestions(examId);
    }

    // GET MCQ QUESTIONS FOR EXAM
    @GetMapping("/{examId}/questions")
    public List<QuestionEntity> getQuestions(@PathVariable Long examId) {
        return examService.getQuestions(examId);
    }

    // ADD MCQ QUESTION
    @PostMapping("/{examId}/questions")
    public ResponseEntity<?> addQuestion(
            @PathVariable Long examId,
            @RequestBody QuestionEntity question,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.addQuestion(examId, question));
    }

    // DELETE MCQ QUESTION
    @DeleteMapping("/{examId}/questions/{questionId}")
    public ResponseEntity<?> deleteQuestion(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        examService.deleteQuestion(examId, questionId);
        return ResponseEntity.ok(Map.of("message", "Question deleted successfully"));
    }

    // PUBLISH EXAM
    @PostMapping("/{examId}/questions/Publish")
    public ResponseEntity<?> publish(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.publish(examId));
    }

    // ADD CODING QUESTION
    @PostMapping("/{examId}/coding-questions")
    public ResponseEntity<?> addCodingQuestion(
            @PathVariable Long examId,
            @RequestBody CodingQuestionEntity question,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.addCodingQuestion(examId, question));
    }

    // BATCH SAVE / REPLACE ALL CODING QUESTIONS
    @PostMapping("/{examId}/coding-questions/batch")
    public ResponseEntity<?> replaceCodingQuestions(
            @PathVariable Long examId,
            @RequestBody List<CodingQuestionEntity> questions,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.replaceCodingQuestions(examId, questions));
    }

    // ADD TEST CASE TO EXISTING CODING QUESTION
    @PostMapping("/{examId}/coding-questions/{questionId}/test-cases")
    public ResponseEntity<?> addTestCase(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            @RequestBody TestCaseEntity testCase,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(examService.addTestCaseToQuestion(examId, questionId, testCase));
    }

    // DELETE CODING QUESTION
    @DeleteMapping("/{examId}/coding-questions/{questionId}")
    public ResponseEntity<?> deleteCodingQuestion(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isUserAuthorized(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        examService.deleteCodingQuestion(examId, questionId);
        return ResponseEntity.ok(Map.of("message", "Coding question deleted successfully"));
    }
}