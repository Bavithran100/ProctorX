package com.example.ProctorX.Service;

public interface EmailService {
    void sendPasswordResetEmail(String toEmail, String userName, String resetLink, boolean isGoogleAccount);

    void sendExamScoreEmail(String toEmail, String studentName, String examTitle, String examType, int score, int totalMarks, String coordinatorName);

    void sendSystemNotificationEmail(
            String toEmail,
            String toName,
            String category,
            String subject,
            String collegeName,
            String senderName,
            String senderRole,
            String message,
            String actionText,
            String actionUrl,
            String replyTo
    );
}
