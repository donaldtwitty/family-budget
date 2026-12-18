package com.familybudget.auth;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/** One person. Signs in with email and password, with Google, or both. */
@Entity
@Table(name = "user_account")
@Getter
@Setter
@NoArgsConstructor
public class UserAccount {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    /** Always stored lower-case. */
    @Column(nullable = false, unique = true, length = 254)
    private String email;

    @Column(nullable = false, length = 80)
    private String name;

    /** BCrypt hash; null for an account that only signs in with Google. */
    @Column(name = "password_hash", length = 100)
    private String passwordHash;

    /** Google's permanent id for this person ("sub"), once they have signed in with Google. */
    @Column(name = "google_subject", unique = true, length = 64)
    private String googleSubject;

    @Column(name = "email_verified", nullable = false)
    private boolean emailVerified;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();
}
