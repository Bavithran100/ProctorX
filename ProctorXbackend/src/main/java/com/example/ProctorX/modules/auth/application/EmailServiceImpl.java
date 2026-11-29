package com.example.ProctorX.Service.Impl;

import com.example.ProctorX.Service.EmailService;
import jakarta.annotation.PostConstruct;
import tools.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLParameters;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

@Service
public class EmailServiceImpl implements EmailService {

    private static final Logger log = LoggerFactory.getLogger(EmailServiceImpl.class);
    private static final ObjectMapper objectMapper = new ObjectMapper();
    private static final String[] CLASSICAL_NAMED_GROUPS = {"x25519", "secp256r1", "secp384r1"};
    private static final HttpClient httpClient = createEmailHttpClient(new String[]{"TLSv1.2", "TLSv1.3"});
    private static final HttpClient tls12HttpClient = createEmailHttpClient(new String[]{"TLSv1.2"});

    private static HttpClient createEmailHttpClient(String[] protocols) {
        HttpClient.Builder builder = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(10));
        try {
            SSLContext sslContext = SSLContext.getInstance("TLS");
            sslContext.init(null, null, null);
            SSLParameters sslParameters = new SSLParameters();
            sslParameters.setProtocols(protocols);
            sslParameters.setNamedGroups(CLASSICAL_NAMED_GROUPS);
            sslParameters.setEndpointIdentificationAlgorithm("HTTPS");
            builder.sslContext(sslContext).sslParameters(sslParameters);
        } catch (Exception ignored) {
            // Fall back to JVM default SSLContext if explicit TLS configuration fails
        }
        return builder.build();
    }
    private static final DateTimeFormatter EMAIL_TIME_FORMAT = DateTimeFormatter
            .ofPattern("dd MMM yyyy, hh:mm a 'IST'")
            .withZone(ZoneId.of("Asia/Kolkata"));

    @Value("${app.frontend.url:http://localhost:5173}")
    private String frontendUrl;

    @Value("${emailjs.url:https://api.emailjs.com/api/v1.0/email/send}")
    private String emailJsUrl;

    @Value("${emailjs.service-id:}")
    private String emailJsServiceId;

    @Value("${emailjs.template-id:}")
    private String emailJsTemplateId;

    @Value("${emailjs.public-key:}")
    private String emailJsPublicKey;

    @Value("${emailjs.private-key:}")
    private String emailJsPrivateKey;

    @PostConstruct
    void logEmailProviderStatus() {
        log.info(
                "EmailJS provider status -> configured={} (serviceId={}, templateId={}, publicKey={}, privateKey={})",
                hasEmailJsConfig(),
                !isBlank(emailJsServiceId) ? "set" : "missing",
                !isBlank(emailJsTemplateId) ? "set" : "missing",
                !isBlank(emailJsPublicKey) ? "set" : "missing",
                !isBlank(emailJsPrivateKey) ? "set" : "missing"
        );
    }

    @Override
    public void sendPasswordResetEmail(String toEmail, String userName, String resetLink, boolean isGoogleAccount) {
        if (isBlank(toEmail)) {
            return;
        }
        String greeting = !isBlank(userName) ? userName.trim() : "AlgoCortex User";
        String templateSubject;
        String templateMessage;
        String actionText;

        if (isGoogleAccount) {
            templateSubject = "Google Account Notice & Password Setup";
            templateMessage =
                    "We received a password setup/reset request for your AlgoCortex account.\n\n" +
                    "Your account was created with Google Sign-In, so you can continue signing in directly with Google anytime.\n\n" +
                    "If you also want to set a manual email & password login, click the button below within 30 minutes.\n\n" +
                    "If you did not make this request, you can safely ignore this email.";
            actionText = "Set Manual Password (30 Min)";
        } else {
            templateSubject = "Reset Your Account Password";
            templateMessage =
                    "We received a request to reset the password for your AlgoCortex account.\n\n" +
                    "Click the button below to set a new password. This link is valid for 30 minutes.\n\n" +
                    "If you did not request a password reset, please ignore this email or contact your college administrator.";
            actionText = "Reset Password (30 Min)";
        }

        Map<String, Object> templateParams = buildTemplateParams(
                toEmail.trim(),
                greeting,
                "Account Security",
                templateSubject,
                "AlgoCortex Security Gateway",
                "AlgoCortex Security Team",
                "SYSTEM SECURITY",
                templateMessage,
                actionText,
                resetLink,
                ""
        );

        log.info("PASSWORD RESET/SETUP EMAIL QUEUED VIA EMAILJS FOR: {} (mode={})",
                toEmail, isGoogleAccount ? "SET_MANUAL_PASSWORD" : "RESET_PASSWORD");

        dispatchEmailAsync(toEmail.trim(), templateParams);
    }

    @Override
    public void sendExamScoreEmail(String toEmail, String studentName, String examTitle, String examType, int score, int totalMarks, String coordinatorName) {
        if (isBlank(toEmail)) {
            return;
        }
        String greeting = !isBlank(studentName) ? studentName.trim() : "Candidate";
        int safeTotal = totalMarks > 0 ? totalMarks : 100;
        int percentage = Math.round(((float) score / safeTotal) * 100);
        boolean isPass = score >= (safeTotal / 2);
        String coordinator = !isBlank(coordinatorName) ? coordinatorName.trim() : "Examination Committee";
        String safeExamTitle = !isBlank(examTitle) ? examTitle.trim() : "Assessment";
        String safeExamType = !isBlank(examType) ? examType.trim() : "EXAM";
        String resultsUrl = normalizeFrontendUrl() + "/results";

        String templateSubject = String.format("Assessment Result: %s (%d/%d Marks)", safeExamTitle, score, safeTotal);
        String outcomeLabel = isPass ? "PASSED" : "NEEDS IMPROVEMENT";

        String templateMessage = String.format(
                "Your assessment submission for '%s' has been officially recorded and evaluated.\n\n" +
                "Exam: %s (%s)\n" +
                "Supervised By: %s\n" +
                "Score Awarded: %d / %d Marks\n" +
                "Percentage: %d%%\n" +
                "Outcome: %s",
                safeExamTitle, safeExamTitle, safeExamType, coordinator, score, safeTotal, percentage, outcomeLabel
        );

        Map<String, Object> templateParams = buildTemplateParams(
                toEmail.trim(),
                greeting,
                "Assessment Result",
                templateSubject,
                "AlgoCortex Examination Suite",
                coordinator,
                "COORDINATOR",
                templateMessage,
                "View Results & History",
                resultsUrl,
                ""
        );

        log.info("EXAM SCORE EMAIL QUEUED VIA EMAILJS FOR: {} ({})", toEmail, safeExamTitle);
        dispatchEmailAsync(toEmail.trim(), templateParams);
    }

    @Override
    public void sendSystemNotificationEmail(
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
    ) {
        if (isBlank(toEmail)) {
            return;
        }

        String safeToName = !isBlank(toName) ? toName.trim() : "AlgoCortex User";
        String safeCategory = !isBlank(category) ? category.trim() : "System Notice";
        String safeSubject = !isBlank(subject) ? subject.trim() : "Platform Update";
        String safeCollege = !isBlank(collegeName) ? collegeName.trim() : "AlgoCortex Platform";
        String safeSenderName = !isBlank(senderName) ? senderName.trim() : "AlgoCortex Administration";
        String safeSenderRole = !isBlank(senderRole) ? senderRole.trim() : "SYSTEM";
        String safeMessage = !isBlank(message) ? message.trim() : "You have a new notification in AlgoCortex.";
        String safeActionText = !isBlank(actionText) ? actionText.trim() : "Open AlgoCortex Dashboard";
        String safeActionUrl = !isBlank(actionUrl) ? actionUrl.trim() : normalizeFrontendUrl() + "/dashboard";

        Map<String, Object> templateParams = buildTemplateParams(
                toEmail.trim(),
                safeToName,
                safeCategory,
                safeSubject,
                safeCollege,
                safeSenderName,
                safeSenderRole,
                safeMessage,
                safeActionText,
                safeActionUrl,
                !isBlank(replyTo) ? replyTo.trim() : ""
        );

        log.info("SYSTEM EMAIL QUEUED VIA EMAILJS FOR: {} [{} - {}]", toEmail, safeCategory, safeSubject);
        dispatchEmailAsync(toEmail.trim(), templateParams);
    }

    private Map<String, Object> buildTemplateParams(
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
    ) {
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("to_email", toEmail);
        params.put("to_name", toName);
        params.put("category", category);
        params.put("subject", subject);
        params.put("college_name", collegeName);
        params.put("name", senderName);
        params.put("role", senderRole);
        params.put("time", EMAIL_TIME_FORMAT.format(Instant.now()));
        params.put("message", message);
        params.put("action_text", actionText);
        params.put("action_url", actionUrl);
        params.put("reply_to", replyTo != null ? replyTo : "");
        return params;
    }

    private void dispatchEmailAsync(String toEmail, Map<String, Object> templateParams) {
        CompletableFuture.runAsync(() -> {
            if (!hasEmailJsConfig()) {
                log.warn(
                        "EmailJS dispatch skipped for {}: EMAILJS_SERVICE_ID ({}), EMAILJS_TEMPLATE_ID ({}), or EMAILJS_PUBLIC_KEY ({}) is missing. Restart backend after updating .env.",
                        toEmail,
                        !isBlank(emailJsServiceId) ? "set" : "missing",
                        !isBlank(emailJsTemplateId) ? "set" : "missing",
                        !isBlank(emailJsPublicKey) ? "set" : "missing"
                );
                return;
            }
            sendViaEmailJs(toEmail, templateParams);
        });
    }

    private boolean hasEmailJsConfig() {
        return !isBlank(emailJsServiceId)
                && !isBlank(emailJsTemplateId)
                && !isBlank(emailJsPublicKey);
    }

    private boolean sendViaEmailJs(String toEmail, Map<String, Object> templateParams) {
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("service_id", emailJsServiceId.trim());
            payload.put("template_id", emailJsTemplateId.trim());
            payload.put("user_id", emailJsPublicKey.trim());
            if (!isBlank(emailJsPrivateKey)) {
                payload.put("accessToken", emailJsPrivateKey.trim());
            }
            payload.put("template_params", templateParams);

            String json = objectMapper.writeValueAsString(payload);

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(emailJsUrl.trim()))
                    .timeout(Duration.ofSeconds(15))
                    .header("Content-Type", "application/json")
                    .header("Accept", "application/json, text/plain, */*")
                    .header("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
                    .POST(HttpRequest.BodyPublishers.ofString(json))
                    .build();

            HttpResponse<String> response = sendWithTlsFallback(request, toEmail);
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                log.info("Email successfully dispatched via EmailJS REST API to: {}", toEmail);
                return true;
            } else {
                log.warn(
                        "EmailJS API response (code {}): {}. Verify EmailJS keys and enable 'Allow EmailJS API for non-browser applications' in EmailJS Account -> Security.",
                        response.statusCode(),
                        response.body()
                );
                return false;
            }
        } catch (Exception e) {
            log.warn("EmailJS API dispatch error for {}: {}", toEmail, e.getMessage());
            return false;
        }
    }

    private HttpResponse<String> sendWithTlsFallback(HttpRequest request, String toEmail)
            throws IOException, InterruptedException {
        try {
            return httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (SSLHandshakeException handshakeEx) {
            log.warn("Primary TLS handshake failed for {} ({}), retrying with TLSv1.2 HTTP/1.1...",
                    toEmail, handshakeEx.getMessage());
            return tls12HttpClient.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException ioEx) {
            String msg = ioEx.getMessage() != null ? ioEx.getMessage().toLowerCase() : "";
            if (msg.contains("handshake") || msg.contains("eof")) {
                log.warn("Primary TLS connection interrupted for {} ({}), retrying with TLSv1.2 HTTP/1.1...",
                        toEmail, ioEx.getMessage());
                return tls12HttpClient.send(request, HttpResponse.BodyHandlers.ofString());
            }
            throw ioEx;
        }
    }

    private String normalizeFrontendUrl() {
        if (isBlank(frontendUrl)) {
            return "http://localhost:5173";
        }
        String trimmed = frontendUrl.trim();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }

    private boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }
}
