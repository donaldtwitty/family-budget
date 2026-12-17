package com.familybudget.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Set;

/**
 * Thin proxy that forwards Anthropic API requests from the browser,
 * injecting the server-side API key so it never reaches the client.
 *
 * The browser sends the full Anthropic request body (model, messages, etc.)
 * and this controller adds the Authorization header before forwarding.
 * Only the models the app itself uses are allowed, and the reply size is capped,
 * so the household code can't be used to run up charges on other work.
 *
 * Set ANTHROPIC_API_KEY as an environment variable on Railway (or locally)
 * to enable AI features. If the variable is absent the endpoint returns 503.
 */
@RestController
@RequestMapping("/api/ai")
public class AiController {

    private static final String ANTHROPIC_URL     = "https://api.anthropic.com/v1/messages";
    private static final String ANTHROPIC_VERSION = "2023-06-01";
    /** Chat and CSV import use Sonnet; receipt scanning uses Haiku. Update together with the JS. */
    static final Set<String> ALLOWED_MODELS = Set.of("claude-sonnet-4-6", "claude-haiku-4-5-20251001");
    static final int MAX_TOKENS = 4096;

    private final ObjectMapper json = new ObjectMapper();

    @Value("${anthropic.api.key:}")
    private String apiKey;

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @PostMapping(
        value    = "/proxy",
        consumes = MediaType.APPLICATION_JSON_VALUE,
        produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<String> proxy(@RequestBody String requestBody) {
        if (apiKey == null || apiKey.isBlank()) {
            return ResponseEntity.status(503)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body("{\"error\":{\"message\":\"AI features are not enabled on this server. Set the ANTHROPIC_API_KEY environment variable.\"}}");
        }
        String body;
        try {
            JsonNode parsed = json.readTree(requestBody);
            if (!(parsed instanceof ObjectNode req) || !ALLOWED_MODELS.contains(req.path("model").asText())) {
                return refuse("That AI model is not used by this app.");
            }
            int maxTokens = req.path("max_tokens").asInt(0);
            if (maxTokens < 1 || maxTokens > MAX_TOKENS) {
                return refuse("max_tokens must be between 1 and " + MAX_TOKENS + ".");
            }
            req.remove("stream"); // the app reads whole replies only
            body = json.writeValueAsString(req);
        } catch (Exception e) {
            return refuse("The request was not valid JSON.");
        }
        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(ANTHROPIC_URL))
                    .timeout(Duration.ofSeconds(90))
                    .header("Content-Type", "application/json")
                    .header("x-api-key", apiKey)
                    .header("anthropic-version", ANTHROPIC_VERSION)
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();

            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 401 || response.statusCode() == 403) {
                // The server's own key was refused: not the family's access code, so don't pass on a 401
                return ResponseEntity.status(502)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body("{\"error\":{\"message\":\"The server's AI key was not accepted. Check ANTHROPIC_API_KEY.\"}}");
            }

            return ResponseEntity.status(response.statusCode())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(response.body());
        } catch (Exception e) {
            return ResponseEntity.status(502)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body("{\"error\":{\"message\":\"Could not reach the AI service. Please try again.\"}}");
        }
    }

    private static ResponseEntity<String> refuse(String message) {
        return ResponseEntity.badRequest()
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"error\":{\"message\":\"" + message + "\"}}");
    }
}
