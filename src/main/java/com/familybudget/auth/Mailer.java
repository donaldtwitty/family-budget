package com.familybudget.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Sends the app's emails (confirm your email, reset your password) through Resend.
 * With no RESEND_API_KEY set, emails are written to the server log instead, so the app
 * still works locally and on a server where the owner can read the log.
 */
@Component
public class Mailer {

    private static final Logger log = LoggerFactory.getLogger(Mailer.class);

    private final String apiKey;
    private final String from;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper json = new ObjectMapper();

    public Mailer(@Value("${resend.api.key:}") String apiKey, @Value("${mail.from:}") String from) {
        this.apiKey = apiKey.trim();
        this.from = from.isBlank() ? "Family Budget <onboarding@resend.dev>" : from.trim();
        if (this.apiKey.isEmpty()) log.warn("RESEND_API_KEY is not set: emails will be written to this log instead of sent");
    }

    /** True when emails only go to the log. */
    public boolean logOnly() { return apiKey.isEmpty(); }

    public void send(String to, String subject, String text) {
        if (logOnly()) {
            log.info("EMAIL to {} | {}\n{}", to, subject, text);
            return;
        }
        try {
            String body = json.writeValueAsString(Map.of("from", from, "to", List.of(to), "subject", subject, "text", text));
            HttpRequest request = HttpRequest.newBuilder(URI.create("https://api.resend.com/emails"))
                .timeout(Duration.ofSeconds(20))
                .header("Authorization", "Bearer " + apiKey)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 300) log.error("Email to {} was not sent: {} {}", to, response.statusCode(), response.body());
        } catch (Exception e) {
            log.error("Email to {} was not sent", to, e);
        }
    }
}
