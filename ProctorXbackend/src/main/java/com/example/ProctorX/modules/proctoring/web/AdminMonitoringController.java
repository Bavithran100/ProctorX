package com.example.ProctorX.Controller;

import com.example.ProctorX.Service.Impl.AdminMonitoringService;
import com.example.ProctorX.Service.Impl.MalPracticeQueryService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin/monitor")
@RequiredArgsConstructor
@PreAuthorize("hasAnyRole('SUPER_ADMIN', 'ADMIN', 'COLLEGE_ADMIN', 'COORDINATOR')")
public class AdminMonitoringController {

    private final AdminMonitoringService monitoringService;
    private final MalPracticeQueryService queryService;
    private final com.example.ProctorX.Service.AuthService authService;
    private final com.example.ProctorX.Service.Impl.TenantAccessService tenantAccessService;

    @GetMapping("/live-sessions")
    public ResponseEntity<?> liveSessions(org.springframework.security.core.Authentication auth) {
        var currentUser = auth != null ? authService.getCurrentUser(auth) : null;
        if (currentUser != null && !tenantAccessService.isStaffAccountApproved(currentUser)) {
            return ResponseEntity.status(403).body(java.util.Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(
                monitoringService.getLiveSessions(currentUser)
        );
    }

    @GetMapping("/exam-history")
    public ResponseEntity<?> examHistory(org.springframework.security.core.Authentication auth) {
        var currentUser = auth != null ? authService.getCurrentUser(auth) : null;
        if (currentUser != null && !tenantAccessService.isStaffAccountApproved(currentUser)) {
            return ResponseEntity.status(403).body(java.util.Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        return ResponseEntity.ok(
                monitoringService.getCoordinatorExamHistory(currentUser)
        );
    }

    @GetMapping("/{sessionId}/malpractice")
    public ResponseEntity<?> getMalpracticeLogs(
            @PathVariable Long sessionId,
            org.springframework.security.core.Authentication auth
    ) {
        var currentUser = auth != null ? authService.getCurrentUser(auth) : null;
        if (currentUser != null && !tenantAccessService.isStaffAccountApproved(currentUser)) {
            return ResponseEntity.status(403).body(java.util.Map.of("message", "ACCOUNT_NOT_APPROVED"));
        }
        try {
            return ResponseEntity.ok(
                    queryService.getLogsBySession(sessionId, currentUser)
            );
        } catch (SecurityException se) {
            return ResponseEntity.status(403).body(java.util.Map.of("message", se.getMessage()));
        }
    }
}
