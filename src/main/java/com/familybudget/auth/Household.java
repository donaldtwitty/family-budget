package com.familybudget.auth;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/** A family that shares one ledger. Its ledger is the app_data row with the same id. */
@Entity
@Table(name = "household")
@Getter
@Setter
@NoArgsConstructor
public class Household {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, length = 80)
    private String name;

    /** True when this household took over the ledger from before accounts existed. */
    @Column(name = "from_old_budget", nullable = false)
    private boolean fromOldBudget;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();
}
