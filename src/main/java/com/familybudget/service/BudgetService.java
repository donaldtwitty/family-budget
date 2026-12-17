package com.familybudget.service;

import com.familybudget.model.AppDataEntity;
import com.familybudget.repository.AppDataRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * Handles persistence of the household AppData JSON document.
 * A single "default" household row is upserted on each save.
 */
@Service
@Transactional
public class BudgetService {

    private static final Logger log = LoggerFactory.getLogger(BudgetService.class);
    private static final String DEFAULT_HOUSEHOLD = "default";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** Revision reported when nothing has been saved yet. */
    public static final String NO_REVISION = "none";
    private static final String LEGACY_REVISION = "legacy";

    /** The stored document (null when nothing is saved yet) and its revision. */
    public record Snapshot(String data, String revision) {}

    /** Outcome of a save: on a conflict, {@code current} is what the server already holds. */
    public record SaveResult(boolean saved, Snapshot current) {}

    private final AppDataRepository repo;

    public BudgetService(AppDataRepository repo) {
        this.repo = repo;
    }

    /** Returns the stored document, or a null document on first launch. */
    @Transactional(readOnly = true)
    public Snapshot load() {
        return snapshot(repo.findByHouseholdId(DEFAULT_HOUSEHOLD).orElse(null));
    }

    /**
     * Saves the full AppData JSON, but only if the caller has seen the latest revision.
     *
     * @param json             raw JSON string from the request body
     * @param expectedRevision revision the caller last loaded or saved
     * @throws IllegalArgumentException if the JSON is blank or malformed
     */
    public SaveResult save(String json, String expectedRevision) {
        if (json == null || json.isBlank()) {
            throw new IllegalArgumentException("AppData payload must not be empty");
        }
        try {
            MAPPER.readTree(json);
        } catch (Exception e) {
            throw new IllegalArgumentException("AppData payload must be valid JSON");
        }

        AppDataEntity entity = repo.findForUpdate(DEFAULT_HOUSEHOLD).orElse(null);
        Snapshot current = snapshot(entity);
        if (!current.revision().equals(expectedRevision)) {
            return new SaveResult(false, current);
        }

        if (entity == null) {
            entity = new AppDataEntity();
            entity.setHouseholdId(DEFAULT_HOUSEHOLD);
        }
        entity.setData(json);
        entity.setRevision(UUID.randomUUID().toString());
        repo.save(entity);
        log.debug("AppData saved ({} bytes)", json.length());
        return new SaveResult(true, snapshot(entity));
    }

    private static Snapshot snapshot(AppDataEntity entity) {
        if (entity == null) return new Snapshot(null, NO_REVISION);
        String revision = entity.getRevision();
        return new Snapshot(entity.getData(), revision == null ? LEGACY_REVISION : revision);
    }
}
