package com.familybudget.bank;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/** One sign-in at one bank (a Plaid "Item"), belonging to a household. */
@Entity
@Table(name = "bank_connection", indexes = @Index(columnList = "household_id"))
@Getter
@Setter
@NoArgsConstructor
public class BankConnection {

    public static final String OK = "ok";
    /** The bank wants the person to sign in again. */
    public static final String LOGIN = "login";

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(name = "household_id", nullable = false, length = 36)
    private String householdId;

    /** Who connected it; they or an owner can disconnect it. */
    @Column(name = "added_by", nullable = false, length = 36)
    private String addedBy;

    @Column(nullable = false, length = 100)
    private String institution;

    /** Plaid's key to this connection, encrypted (see TokenCipher). Never sent to a browser. */
    @Column(name = "access_token", nullable = false, length = 500)
    private String accessToken;

    /** "sandbox" or "production": a key only works where it was made. */
    @Column(nullable = false, length = 12)
    private String environment;

    /** Where the last fetch of transactions ended. */
    @Column(name = "sync_cursor", length = 500)
    private String cursor;

    @Column(nullable = false, length = 10)
    private String status = OK;

    /** False until Plaid has finished its first fetch from the bank. */
    @Column(nullable = false)
    private boolean ready;

    @Column(name = "last_sync")
    private Instant lastSync;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();
}
