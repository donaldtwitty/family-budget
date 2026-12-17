package com.familybudget.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

/**
 * Marks a request as authenticated when it carries the household access code
 * ("Authorization: Bearer code"). SecurityConfig decides which paths need authentication,
 * so there is no path matching to get wrong here.
 *
 * The one thing it refuses itself: a visitor who has sent too many wrong codes gets
 * 429 Too Many Requests for a while, whatever code they send.
 */
public class ApiTokenFilter extends OncePerRequestFilter {

    private final String expectedToken;
    private final boolean open;
    private final FailedAttempts attempts;

    /** @param open true lets every request in (local dev with no code configured) */
    public ApiTokenFilter(String expectedToken, boolean open, FailedAttempts attempts) {
        this.expectedToken = expectedToken;
        this.open = open;
        this.attempts = attempts;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        if (!open && header != null) {
            String visitor = FailedAttempts.visitorOf(request);
            long wait = attempts.secondsShutOut(visitor);
            if (wait > 0) {
                response.setStatus(429);
                response.setHeader("Retry-After", Long.toString(wait));
                response.setContentType("application/json");
                response.getWriter().write("{\"error\":{\"message\":\"Too many wrong access codes. Try again in "
                    + Math.max(1, (wait + 59) / 60) + " minutes.\"}}");
                return;
            }
            if (hasValidToken(header)) attempts.recordSuccess(visitor);
            else attempts.recordFailure(visitor);
        }
        if (open || (header != null && hasValidToken(header))) {
            SecurityContext context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("household", null, List.of()));
            SecurityContextHolder.setContext(context);
        }
        chain.doFilter(request, response);
    }

    private boolean hasValidToken(String header) {
        if (expectedToken.isBlank()) return false;
        return MessageDigest.isEqual(
            header.getBytes(StandardCharsets.UTF_8),
            ("Bearer " + expectedToken).getBytes(StandardCharsets.UTF_8));
    }
}
