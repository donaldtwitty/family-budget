package com.familybudget.auth;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.Optional;

public interface TokenRepository extends JpaRepository<SecureToken, Long> {
    Optional<SecureToken> findByTokenHash(String tokenHash);

    /** Signs a person out everywhere, or cancels their outstanding links of one kind. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update SecureToken t set t.usedAt = ?3 where t.userId = ?1 and t.purpose = ?2 and t.usedAt is null")
    int finishAll(String userId, SecureToken.Purpose purpose, Instant now);
}
