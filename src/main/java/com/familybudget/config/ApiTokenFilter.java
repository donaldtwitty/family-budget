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
 * ("Authorization: Bearer code"). It never rejects a request itself: SecurityConfig
 * decides which paths need authentication, so there is no path matching to get wrong here.
 */
public class ApiTokenFilter extends OncePerRequestFilter {

    private final String expectedToken;
    private final boolean open;

    /** @param open true lets every request in (local dev with no code configured) */
    public ApiTokenFilter(String expectedToken, boolean open) {
        this.expectedToken = expectedToken;
        this.open = open;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        if (open || hasValidToken(request)) {
            SecurityContext context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("household", null, List.of()));
            SecurityContextHolder.setContext(context);
        }
        chain.doFilter(request, response);
    }

    private boolean hasValidToken(HttpServletRequest request) {
        String header = request.getHeader("Authorization");
        if (expectedToken.isBlank() || header == null) return false;
        return MessageDigest.isEqual(
            header.getBytes(StandardCharsets.UTF_8),
            ("Bearer " + expectedToken).getBytes(StandardCharsets.UTF_8));
    }
}
