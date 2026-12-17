package com.familybudget.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

import java.io.IOException;

/**
 * Security configuration.
 *
 * This is a single-household app: everyone in the family shares one access code,
 * set with the BUDGET_API_TOKEN environment variable and entered once per device.
 * CSRF is disabled because the API uses that header, never cookies.
 *
 * Local dev with no code set is open. In production a missing or short code
 * locks the API (503) instead of leaving the family's finances public.
 */
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);
    static final int MIN_TOKEN_LENGTH = 16;

    private final String apiToken;
    private final boolean open;
    private final boolean locked;

    public SecurityConfig(@Value("${budget.api.token:}") String apiToken, Environment env) {
        boolean prod = env.acceptsProfiles(Profiles.of("prod"));
        this.apiToken = apiToken.trim();
        this.open     = !prod && this.apiToken.isEmpty();
        this.locked   = prod && this.apiToken.length() < MIN_TOKEN_LENGTH;
        if (locked) {
            log.error("API is LOCKED: set BUDGET_API_TOKEN to a code of at least {} characters", MIN_TOKEN_LENGTH);
        }
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            .addFilterBefore(new ApiTokenFilter(locked ? "" : apiToken, open, new FailedAttempts()), UsernamePasswordAuthenticationFilter.class)
            // Disable CSRF for stateless REST API
            .csrf(AbstractHttpConfigurer::disable)

            // Stateless — no server-side sessions for API calls
            .sessionManagement(sm ->
                sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))

            // Authorize requests
            .authorizeHttpRequests(auth -> auth
                // Health probe — always public
                .requestMatchers("/api/health").permitAll()
                // Everything else under /api needs the household access code
                .requestMatchers("/api/**").authenticated()
                // Static front-end assets
                .requestMatchers(
                    "/", "/index.html",
                    "/css/**", "/js/**",
                    "/icons/**", "/manifest.json", "/sw.js"
                ).permitAll()
                // H2 web console — local dev only.
                // spring.h2.console.enabled=false in application-prod.properties
                // ensures this path is never reachable in production even though
                // it is permitted here.
                .requestMatchers("/h2-console/**").permitAll()
                // Deny everything else
                .anyRequest().denyAll()
            )

            .exceptionHandling(ex -> ex.authenticationEntryPoint((req, res, e) -> reject(req, res)))

            // H2 console uses <iframe> internally — disable frame options only
            // for the h2-console path so the rest of the app is still protected.
            .headers(headers -> headers
                .frameOptions(fo -> fo.sameOrigin())
            )

            // Disable default login page (not needed for a SPA)
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable);

        return http.build();
    }

    private void reject(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (!request.getRequestURI().startsWith("/api/")) {
            response.sendError(HttpServletResponse.SC_FORBIDDEN);
            return;
        }
        response.setStatus(locked ? HttpServletResponse.SC_SERVICE_UNAVAILABLE : HttpServletResponse.SC_UNAUTHORIZED);
        response.setContentType("application/json");
        response.getWriter().write(locked
            ? "{\"error\":{\"message\":\"Server is locked until BUDGET_API_TOKEN is set\"}}"
            : "{\"error\":{\"message\":\"Access code required\"}}");
    }
}
