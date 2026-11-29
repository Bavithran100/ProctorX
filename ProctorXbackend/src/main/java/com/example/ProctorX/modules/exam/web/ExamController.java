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

    @Autowired
    private com.example.ProctorX.Service.Impl.TenantAccessService tenantAccessService;

    private boolean isApprovedCoordinator(AuthEntity user) {
        return tenantAccessService.isCoordinator(user) && tenantAccessService.isStaffAccountApproved(user);
    }

    private boolean canMutateExam(AuthEntity user, Long examId) {
        if (!isApprovedCoordinator(user)) return false;
        ExamEntity exam = examService.getExam(examId);
        return tenantAccessService.belongsToCoordinator(exam, user);
    }

    // CREATE EXAM (Strictly COORDINATOR only)
    @PostMapping
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> createExam(@RequestBody ExamEntity exam, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!isApprovedCoordinator(user)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only approved coordinators can create examinations."));
        }
        return ResponseEntity.ok(examService.createExam(exam, auth));
    }

    // GET EXAM DETAILS (Scoped by tree: SUPER_ADMIN all, COLLEGE_ADMIN college, COORDINATOR own)
    @GetMapping("/{examId}")
    public ResponseEntity<?> getExamDetails(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        ExamEntity exam = examService.getExam(examId);
        if (!tenantAccessService.canAccessExam(user, exam)) {
            return ResponseEntity.status(403).body(Map.of("message", "Access denied for this examination."));
        }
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
    public ResponseEntity<?> getCodingQuestions(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        ExamEntity exam = examService.getExam(examId);
        if (!tenantAccessService.canAccessExam(user, exam)) {
            return ResponseEntity.status(403).body(Map.of("message", "Access denied for this examination."));
        }
        return ResponseEntity.ok(examService.getCodingQuestions(examId));
    }

    // GET MCQ QUESTIONS FOR EXAM
    @GetMapping("/{examId}/questions")
    public ResponseEntity<?> getQuestions(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        ExamEntity exam = examService.getExam(examId);
        if (!tenantAccessService.canAccessExam(user, exam)) {
            return ResponseEntity.status(403).body(Map.of("message", "Access denied for this examination."));
        }
        return ResponseEntity.ok(examService.getQuestions(examId));
    }

    // ADD MCQ QUESTION (Strictly owning COORDINATOR only)
    @PostMapping("/{examId}/questions")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> addQuestion(
            @PathVariable Long examId,
            @RequestBody QuestionEntity question,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        return ResponseEntity.ok(examService.addQuestion(examId, question));
    }

    // DELETE MCQ QUESTION (Strictly owning COORDINATOR only)
    @DeleteMapping("/{examId}/questions/{questionId}")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> deleteQuestion(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        examService.deleteQuestion(examId, questionId);
        return ResponseEntity.ok(Map.of("message", "Question deleted successfully"));
    }

    // DELETE EXAM (Strictly owning COORDINATOR only)
    @DeleteMapping("/{examId}")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> deleteExam(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can delete this exam."));
        }
        examService.deleteExam(examId);
        return ResponseEntity.ok(Map.of("message", "Exam and all associated questions, sessions, and submissions deleted successfully"));
    }

    // PUBLISH EXAM (Strictly owning COORDINATOR only)
    @PostMapping(value = {"/{examId}/questions/Publish", "/{examId}/publish"})
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> publish(@PathVariable Long examId, org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can publish this exam."));
        }
        return ResponseEntity.ok(examService.publish(examId));
    }

    // ADD CODING QUESTION (Strictly owning COORDINATOR only)
    @PostMapping("/{examId}/coding-questions")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> addCodingQuestion(
            @PathVariable Long examId,
            @RequestBody CodingQuestionEntity question,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        return ResponseEntity.ok(examService.addCodingQuestion(examId, question));
    }

    // BATCH SAVE / REPLACE ALL CODING QUESTIONS (Strictly owning COORDINATOR only)
    @PostMapping("/{examId}/coding-questions/batch")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> replaceCodingQuestions(
            @PathVariable Long examId,
            @RequestBody List<CodingQuestionEntity> questions,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        return ResponseEntity.ok(examService.replaceCodingQuestions(examId, questions));
    }

    // ADD TEST CASE TO EXISTING CODING QUESTION (Strictly owning COORDINATOR only)
    @PostMapping("/{examId}/coding-questions/{questionId}/test-cases")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> addTestCase(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            @RequestBody TestCaseEntity testCase,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        return ResponseEntity.ok(examService.addTestCaseToQuestion(examId, questionId, testCase));
    }

    // DELETE CODING QUESTION (Strictly owning COORDINATOR only)
    @DeleteMapping("/{examId}/coding-questions/{questionId}")
    @PreAuthorize("hasRole('COORDINATOR')")
    public ResponseEntity<?> deleteCodingQuestion(
            @PathVariable Long examId,
            @PathVariable Long questionId,
            org.springframework.security.core.Authentication auth) {
        var user = authService.getCurrentUser(auth);
        if (!canMutateExam(user, examId)) {
            return ResponseEntity.status(403).body(Map.of("message", "Only the owning approved coordinator can modify this exam."));
        }
        examService.deleteCodingQuestion(examId, questionId);
        return ResponseEntity.ok(Map.of("message", "Coding question deleted successfully"));
    }
}