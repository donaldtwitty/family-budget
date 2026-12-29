package com.familybudget.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/** Calls Plaid with the server's keys. Reads only: nothing here can move money. */
@Component
class PlaidClient {

    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final String clientId;
    private final String secret;
    private final String environment;
    private final String baseUrl;

    PlaidClient(@Value("${plaid.client.id:}") String clientId, @Value("${plaid.secret:}") String secret,
                @Value("${plaid.env:sandbox}") String environment, @Value("${plaid.base.url:}") String baseUrl) {
        this.clientId = clientId.trim();
        this.secret = secret.trim();
        this.environment = environment.trim();
        if (!this.environment.equals("sandbox") && !this.environment.equals("production")) {
            throw new IllegalArgumentException("PLAID_ENV must be sandbox or production");
        }
        this.baseUrl = baseUrl.isBlank() ? "https://" + this.environment + ".plaid.com" : baseUrl.trim();
    }

    boolean configured() { return !clientId.isEmpty() && !secret.isEmpty(); }

    String environment() { return environment; }

    ObjectNode body() { return json.createObjectNode(); }

    JsonNode call(String path, ObjectNode body) {
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(40))
                .header("Content-Type", "application/json")
                .header("PLAID-CLIENT-ID", clientId)
                .header("PLAID-SECRET", secret)
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
                .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            JsonNode reply = json.readTree(response.body());
            if (response.statusCode() != 200) throw new PlaidException(reply.path("error_code").asText("HTTP_" + response.statusCode()));
            return reply;
        } catch (IOException e) {
            throw new PlaidException("UNREACHABLE");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new PlaidException("INTERRUPTED");
        }
    }
}
