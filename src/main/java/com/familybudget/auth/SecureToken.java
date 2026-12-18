package com.familybudget.auth;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;

/**
 * A secret handed to someone: a sign-in session, an email-confirmation or password-reset link,
 * or a household invite. Only a SHA-256 hash of the secret is stored, so a copy of the database
 * can't be used to sign in. A token is finished (used, revoked or signed out) once usedAt is set.
 */
@Entity
@Table(name = "secure_token", indexes = @Index(columnList = "user_id"))
@Getter
@Setter
@NoArgsConstructor
public class SecureToken {

    public enum Purpose { SESSION, VERIFY, RESET, INVITE }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private Purpose purpose;

    @Column(name = "token_hash", nullable = false, unique = true, length = 64)
    private String tokenHash;

    /** The person it belongs to (for an invite: who sent it). */
    @Column(name = "user_id", length = 36)
    private String userId;

    /** For an invite: the household it joins. */
    @Column(name = "household_id", length = 36)
    private String householdId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "last_used_at", nullable = false)
    private Instant lastUsedAt = Instant.now();

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "used_at")
    private Instant usedAt;

    public boolean isLive(Instant now) { return usedAt == null && now.isBefore(expiresAt); }
}
