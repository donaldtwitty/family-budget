package com.familybudget.auth;

/** Who is signed in on a request, and with which session. */
public record AuthUser(String userId, Long sessionId) {}
