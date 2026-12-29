package com.familybudget.bank;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.LocalDate;

/** An account at the bank, and which of the household's own accounts it feeds. */
@Entity
@Table(name = "bank_account", indexes = {@Index(columnList = "household_id"), @Index(columnList = "connection_id")})
@Getter
@Setter
@NoArgsConstructor
public class BankAccount {

    /** Plaid's id for the account. */
    @Id
    @Column(length = 100)
    private String id;

    @Column(name = "connection_id", nullable = false, length = 36)
    private String connectionId;

    @Column(name = "household_id", nullable = false, length = 36)
    private String householdId;

    @Column(nullable = false, length = 200)
    private String name;

    /** Last digits only. */
    @Column(length = 10)
    private String mask;

    @Column(length = 40)
    private String subtype;

    @Column(name = "current_balance", precision = 14, scale = 2)
    private BigDecimal currentBalance;

    /** The account in the household's ledger; null while not chosen (nothing is brought in). */
    @Column(name = "app_account_id", length = 64)
    private String appAccountId;

    /** Transactions before this day are left out. */
    @Column(name = "since_date")
    private LocalDate since;
}
