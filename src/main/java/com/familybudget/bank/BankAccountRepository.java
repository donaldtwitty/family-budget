package com.familybudget.bank;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface BankAccountRepository extends JpaRepository<BankAccount, String> {
    List<BankAccount> findByConnectionIdOrderByName(String connectionId);
    Optional<BankAccount> findByIdAndHouseholdId(String id, String householdId);
    void deleteByConnectionId(String connectionId);
}
