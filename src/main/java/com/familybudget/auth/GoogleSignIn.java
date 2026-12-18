package com.familybudget.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.stereotype.Component;

import java.util.Set;

/**
 * Checks the ID token Google gives the browser after "Sign in with Google": signed by Google,
 * meant for this app (GOOGLE_CLIENT_ID), not expired, and for a confirmed email address.
 * Without GOOGLE_CLIENT_ID the Google button is hidden and this refuses everything.
 */
@Component
public class GoogleSignIn {

    public record GoogleProfile(String subject, String email, String name) {}

    private static final Set<String> ISSUERS = Set.of("accounts.google.com", "https://accounts.google.com");

    private final String clientId;
    private volatile JwtDecoder decoder;

    public GoogleSignIn(@Value("${google.client.id:}") String clientId) {
        this.clientId = clientId.trim();
    }

    public boolean enabled() { return !clientId.isEmpty(); }

    public String clientId() { return clientId; }

    /** Swapped out in tests, which can't get tokens signed by Google. */
    void useDecoder(JwtDecoder decoder) { this.decoder = decoder; }

    public GoogleProfile verify(String idToken) {
        if (!enabled()) throw new ApiException(HttpStatus.NOT_FOUND, "google-off", "Google sign-in is not turned on.");
        Jwt jwt;
        try {
            jwt = decoder().decode(idToken);
        } catch (Exception e) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "google-failed", "Google sign-in didn't work. Please try again.");
        }
        if (!Boolean.TRUE.equals(jwt.getClaim("email_verified")) || jwt.getClaimAsString("email") == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "google-unverified", "Your Google account's email isn't confirmed.");
        }
        String name = jwt.getClaimAsString("name");
        return new GoogleProfile(jwt.getSubject(), jwt.getClaimAsString("email"), name == null ? "" : name);
    }

    private JwtDecoder decoder() {
        if (decoder == null) {
            NimbusJwtDecoder nimbus = NimbusJwtDecoder.withJwkSetUri("https://www.googleapis.com/oauth2/v3/certs").build();
            nimbus.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                new JwtTimestampValidator(),
                jwt -> ISSUERS.contains(String.valueOf(jwt.getClaimAsString("iss")))
                    && jwt.getAudience() != null && jwt.getAudience().contains(clientId)
                    ? OAuth2TokenValidatorResult.success()
                    : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "Not issued by Google for this app", null))));
            decoder = nimbus;
        }
        return decoder;
    }
}
