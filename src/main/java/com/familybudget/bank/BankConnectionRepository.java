package com.familybudget.bank;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface BankConnectionRepository extends JpaRepository<BankConnection, String> {
    List<BankConnection> findByHouseholdIdAndEnvironmentOrderByCreatedAt(String householdId, String environment);
    Optional<BankConnection> findByIdAndHouseholdId(String id, String householdId);
}
