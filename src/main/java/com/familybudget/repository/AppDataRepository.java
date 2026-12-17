package com.familybudget.repository;

import com.familybudget.model.AppDataEntity;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface AppDataRepository extends JpaRepository<AppDataEntity, Long> {
    Optional<AppDataEntity> findByHouseholdId(String householdId);

    /** Same lookup, but holds the row so two simultaneous saves run one after the other. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from AppDataEntity e where e.householdId = ?1")
    Optional<AppDataEntity> findForUpdate(String householdId);
}
