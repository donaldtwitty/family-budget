package com.familybudget.bank;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.Collection;
import java.util.List;

public interface BankTransactionRepository extends JpaRepository<BankTransaction, String> {
    List<BankTransaction> findByBankAccountIdAndDateGreaterThanEqualAndPendingFalseAndDismissedFalseOrderByDate(
        String bankAccountId, LocalDate since);
    List<BankTransaction> findByHouseholdIdAndIdIn(String householdId, Collection<String> ids);
    void deleteByConnectionIdAndIdIn(String connectionId, Collection<String> ids);
    void deleteByConnectionId(String connectionId);
}
