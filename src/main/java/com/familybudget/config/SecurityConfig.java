package com.familybudget.config;

import com.familybudget.auth.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;

import java.io.IOException;

/**
 * Security configuration.
 *
 * Each person has an account and signs in; the app then sends its session secret as
 * "Authorization: Bearer ..." on every API call (see SessionFilter). Nothing uses cookies,
 * so CSRF protection isn't needed. Which household's ledger someone can reach is checked
 * by the controllers, through HouseholdService.
 */
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private final AuthService auth;

    public SecurityConfig(AuthService auth) {
        this.auth = auth;
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            .addFilterBefore(new SessionFilter(auth), UsernamePasswordAuthenticationFilter.class)
            .csrf(AbstractHttpConfigurer::disable)
            .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))

            .authorizeHttpRequests(a -> a
                .requestMatchers("/api/health").permitAll()
                // Signing up and in, and the links sent by email, work without a session
                .requestMatchers(HttpMethod.GET, "/api/auth/config").permitAll()
                .requestMatchers(HttpMethod.POST,
                    "/api/auth/signup", "/api/auth/resend", "/api/auth/confirm", "/api/auth/signin",
                    "/api/auth/google", "/api/auth/forgot", "/api/auth/reset", "/api/invites/preview").permitAll()
                // Everything else under /api needs someone signed in
                .requestMatchers("/api/**").authenticated()
                // Static front-end assets
                .requestMatchers(
                    "/", "/index.html",
                    "/css/**", "/js/**",
                    "/icons/**", "/manifest.json", "/sw.js"
                ).permitAll()
                // H2 web console — local dev only (spring.h2.console.enabled=false in production)
                .requestMatchers("/h2-console/**").permitAll()
                .anyRequest().denyAll()
            )

            .exceptionHandling(ex -> ex.authenticationEntryPoint((req, res, e) -> reject(req, res)))

            .headers(headers -> headers
                .frameOptions(fo -> fo.sameOrigin())
                // Links with a secret in them (?reset=, ?invite=) must not leak to other sites
                .referrerPolicy(rp -> rp.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
            )

            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable);

        return http.build();
    }

    private void reject(HttpServletRequest request, HttpServletResponse response) throws IOException {
        if (!request.getRequestURI().startsWith("/api/")) {
            response.sendError(HttpServletResponse.SC_FORBIDDEN);
            return;
        }
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        response.setContentType("application/json");
        response.getWriter().write("{\"code\":\"signed-out\",\"message\":\"Please sign in.\"}");
    }
}
