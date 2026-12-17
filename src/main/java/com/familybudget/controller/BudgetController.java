package com.familybudget.controller;

import com.familybudget.service.BudgetService;
import com.familybudget.service.BudgetService.SaveResult;
import com.familybudget.service.BudgetService.Snapshot;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * REST API for the family budget application.
 *
 * Endpoints
 * ---------
 *  GET  /api/data   — fetch the stored AppData JSON (null → 204 No Content on first run)
 *  PUT  /api/data   — persist the full AppData JSON (409 if the caller is out of date)
 *  GET  /api/health — simple liveness probe for Railway
 */
@RestController
@RequestMapping("/api")
public class BudgetController {

    static final String REVISION_HEADER = "X-Budget-Revision";

    private final BudgetService service;

    public BudgetController(BudgetService service) {
        this.service = service;
    }

    /** Load stored AppData, or 204 on first launch. The revision is always in the header. */
    @GetMapping(value = "/data", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> getData() {
        Snapshot current = service.load();
        if (current.data() == null) {
            return ResponseEntity.noContent().header(REVISION_HEADER, current.revision()).build();
        }
        return ResponseEntity.ok()
                .header(REVISION_HEADER, current.revision())
                .header("Cache-Control", "no-store")
                .body(current.data());
    }

    /**
     * Persist the complete AppData JSON. The caller sends the revision it last saw; if the
     * server has moved on, nothing is written and 409 returns the current document to merge.
     */
    @PutMapping(
        value = "/data",
        consumes = MediaType.APPLICATION_JSON_VALUE,
        produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<String> saveData(
            @RequestBody String body,
            @RequestHeader(value = REVISION_HEADER, required = false) String revision) {
        if (revision == null) {
            return ResponseEntity.status(HttpStatus.PRECONDITION_REQUIRED)
                    .body("{\"message\":\"Missing " + REVISION_HEADER + " header\"}");
        }
        SaveResult result;
        try {
            result = service.save(body, revision);
        } catch (DataIntegrityViolationException e) {
            // Two devices made the very first save at once; the other one won.
            result = new SaveResult(false, service.load());
        }
        Snapshot current = result.current();
        return result.saved()
                ? ResponseEntity.ok().header(REVISION_HEADER, current.revision()).body("{\"status\":\"saved\"}")
                : ResponseEntity.status(HttpStatus.CONFLICT)
                        .header(REVISION_HEADER, current.revision())
                        .body(current.data() == null ? "null" : current.data());
    }

    /**
     * Health-check endpoint used by Railway's zero-downtime deploy checks.
     */
    @GetMapping("/health")
    public ResponseEntity<String> health() {
        return ResponseEntity.ok("{\"status\":\"ok\"}");
    }
}
