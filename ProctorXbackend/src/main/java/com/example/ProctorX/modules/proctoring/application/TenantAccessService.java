package com.example.ProctorX.Service.Impl;

import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Entity.ExamEntity;
import com.example.ProctorX.Entity.ExamSessionEntity;
import com.example.ProctorX.Repository.AuthRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.Objects;

/**
 * Centralized 4-role hierarchical tree authorization helper:
 * SUPER_ADMIN -> COLLEGE_ADMIN -> COORDINATOR -> STUDENT.
 */
@Service
@RequiredArgsConstructor
public class TenantAccessService {

    private final AuthRepository authRepository;

    public boolean isSuperAdmin(AuthEntity user) {
        return user != null && (user.getRole() == AuthEntity.Role.SUPER_ADMIN || user.getRole() == AuthEntity.Role.ADMIN);
    }

    public boolean isCollegeAdmin(AuthEntity user) {
        return user != null && user.getRole() == AuthEntity.Role.COLLEGE_ADMIN;
    }

    public boolean isCoordinator(AuthEntity user) {
        return user != null && user.getRole() == AuthEntity.Role.COORDINATOR;
    }

    public boolean isStudent(AuthEntity user) {
        return user != null && user.getRole() == AuthEntity.Role.STUDENT;
    }

    public boolean isStaffAccountApproved(AuthEntity user) {
        if (user == null) return false;
        if (isSuperAdmin(user)) return true;
        if (isCollegeAdmin(user)) {
            return Boolean.TRUE.equals(user.getApproved()) && "ACTIVE".equalsIgnoreCase(user.getPaymentStatus());
        }
        if (isCoordinator(user)) {
            return user.isCoordinatorFullyApproved();
        }
        return Boolean.TRUE.equals(user.getApproved());
    }

    /**
     * Resolves the coordinator user who authored this exam (supports both coordinatorId and legacy createdBy/coordinatorName).
     */
    public AuthEntity resolveExamCoordinator(ExamEntity exam) {
        if (exam == null) return null;
        if (exam.getCoordinatorId() != null) {
            return authRepository.findById(exam.getCoordinatorId()).orElse(null);
        }
        if (exam.getCreatedBy() != null && !exam.getCreatedBy().isBlank()) {
            return authRepository.findByEmail(exam.getCreatedBy());
        }
        return null;
    }

    public Long resolveExamOrganizationId(ExamEntity exam) {
        if (exam == null) return null;
        if (exam.getOrganizationId() != null) {
            return exam.getOrganizationId();
        }
        AuthEntity coord = resolveExamCoordinator(exam);
        return coord != null ? coord.getOrganizationId() : null;
    }

    public boolean belongsToCoordinator(ExamEntity exam, AuthEntity coordinator) {
        if (exam == null || coordinator == null) return false;
        if (exam.getCoordinatorId() != null) {
            return Objects.equals(exam.getCoordinatorId(), coordinator.getId());
        }
        if (exam.getCreatedBy() != null && coordinator.getEmail() != null) {
            return exam.getCreatedBy().equalsIgnoreCase(coordinator.getEmail());
        }
        if (exam.getCoordinatorName() != null && coordinator.getName() != null) {
            return exam.getCoordinatorName().equalsIgnoreCase(coordinator.getName());
        }
        return false;
    }

    public boolean belongsToCollege(ExamEntity exam, AuthEntity collegeAdmin) {
        if (exam == null || collegeAdmin == null) return false;
        Long examOrgId = resolveExamOrganizationId(exam);
        if (examOrgId != null && collegeAdmin.getOrganizationId() != null) {
            return Objects.equals(examOrgId, collegeAdmin.getOrganizationId());
        }
        AuthEntity coord = resolveExamCoordinator(exam);
        if (coord != null) {
            if (collegeAdmin.getOrganizationId() != null && Objects.equals(coord.getOrganizationId(), collegeAdmin.getOrganizationId())) {
                return true;
            }
            if (Objects.equals(coord.getCollegeAdminId(), collegeAdmin.getId())) {
                return true;
            }
            if (collegeAdmin.getOrganizationName() != null && coord.getOrganizationName() != null) {
                return collegeAdmin.getOrganizationName().equalsIgnoreCase(coord.getOrganizationName());
            }
        }
        return false;
    }

    public boolean studentBelongsToCollege(AuthEntity student, AuthEntity collegeAdmin) {
        if (student == null || collegeAdmin == null) return false;
        if (student.getOrganizationId() != null && collegeAdmin.getOrganizationId() != null) {
            return Objects.equals(student.getOrganizationId(), collegeAdmin.getOrganizationId());
        }
        if (Objects.equals(student.getCollegeAdminId(), collegeAdmin.getId())) {
            return true;
        }
        if (collegeAdmin.getOrganizationName() != null) {
            return collegeAdmin.getOrganizationName().equalsIgnoreCase(student.getOrganizationName())
                    || collegeAdmin.getOrganizationName().equalsIgnoreCase(student.getInstitution());
        }
        return false;
    }

    public boolean studentBelongsToCoordinator(AuthEntity student, AuthEntity coordinator) {
        if (student == null || coordinator == null) return false;
        return Objects.equals(student.getCoordinatorId(), coordinator.getId()) && student.isStudentFullyApproved();
    }

    public boolean canAccessExam(AuthEntity actor, ExamEntity exam) {
        if (actor == null || exam == null) return false;
        if (isSuperAdmin(actor)) return true;
        if (isCollegeAdmin(actor)) return isStaffAccountApproved(actor) && belongsToCollege(exam, actor);
        if (isCoordinator(actor)) return isStaffAccountApproved(actor) && belongsToCoordinator(exam, actor);
        if (isStudent(actor)) return canStudentAccessExam(actor, exam);
        return false;
    }

    public boolean canAccessSession(AuthEntity actor, ExamSessionEntity session) {
        if (actor == null || session == null) return false;
        if (isSuperAdmin(actor)) return true;
        ExamEntity exam = session.getExam();
        AuthEntity student = session.getStudent();
        if (isCollegeAdmin(actor)) {
            if (!isStaffAccountApproved(actor)) return false;
            boolean examMatch = exam != null && belongsToCollege(exam, actor);
            boolean studentMatch = student != null && studentBelongsToCollege(student, actor);
            return examMatch || studentMatch;
        }
        if (isCoordinator(actor)) {
            if (!isStaffAccountApproved(actor)) return false;
            return exam != null && belongsToCoordinator(exam, actor)
                    && (student == null || Objects.equals(student.getCoordinatorId(), actor.getId()));
        }
        return false;
    }

    public boolean canStudentAccessExam(AuthEntity student, ExamEntity exam) {
        if (student == null || exam == null) return false;
        if (isSuperAdmin(student)) return true;
        if (!student.isStudentFullyApproved() || student.getCoordinatorId() == null) {
            return false;
        }
        if (exam.getCoordinatorId() != null) {
            return Objects.equals(exam.getCoordinatorId(), student.getCoordinatorId());
        }
        AuthEntity coord = authRepository.findById(student.getCoordinatorId()).orElse(null);
        return coord != null && belongsToCoordinator(exam, coord);
    }
}
