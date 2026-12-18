package com.familybudget.auth;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface MembershipRepository extends JpaRepository<Membership, Long> {
    List<Membership> findByUserId(String userId);
    List<Membership> findByHouseholdId(String householdId);
    Optional<Membership> findByHouseholdIdAndUserId(String householdId, String userId);
}
