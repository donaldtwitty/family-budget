package com.familybudget.bank;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * A transaction as the bank reports it. It never touches the ledger by itself: the app offers
 * it for review, and the ledger entry made from it carries this id ("bankId").
 */
@Entity
@Table(name = "bank_transaction", indexes = {@Index(columnList = "household_id"), @Index(columnList = "connection_id")})
@Getter
@Setter
@NoArgsConstructor
public class BankTransaction {

    /** Plaid's id for the transaction. */
    @Id
    @Column(length = 100)
    private String id;

    @Column(name = "connection_id", nullable = false, length = 36)
    private String connectionId;

    @Column(name = "household_id", nullable = false, length = 36)
    private String householdId;

    @Column(name = "bank_account_id", nullable = false, length = 100)
    private String bankAccountId;

    @Column(name = "posted_on", nullable = false)
    private LocalDate date;

    @Column(nullable = false, length = 300)
    private String name;

    @Column(length = 200)
    private String merchant;

    /** Money out is positive, money in is negative (Plaid's convention). */
    @Column(nullable = false, precision = 14, scale = 2)
    private BigDecimal amount;

    @Column(nullable = false)
    private boolean pending;

    /** Plaid's detailed category, such as FOOD_AND_DRINK_GROCERIES. */
    @Column(length = 100)
    private String category;

    /** Someone chose to leave it out of the ledger. */
    @Column(nullable = false)
    private boolean dismissed;
}
