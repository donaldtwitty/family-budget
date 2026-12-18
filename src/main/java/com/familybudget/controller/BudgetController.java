package com.familybudget.controller;

import com.familybudget.auth.AuthUser;
import com.familybudget.auth.HouseholdService;
import com.familybudget.service.BudgetService;
import com.familybudget.service.BudgetService.SaveResult;
import com.familybudget.service.BudgetService.Snapshot;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

/**
 * REST API for the family budget application.
 *
 * Endpoints
 * ---------
 *  GET  /api/households/{id}/data — a household's ledger (204 when nothing is saved yet)
 *  PUT  /api/households/{id}/data — save it (409 if the caller is out of date)
 *  Only members of the household can reach its ledger; anyone else gets 404.
 *  GET  /api/health — simple liveness probe for Railway
 */
@RestController
@RequestMapping("/api")
public class BudgetController {

    static final String REVISION_HEADER = "X-Budget-Revision";

    private final BudgetService service;
    private final HouseholdService households;

    public BudgetController(BudgetService service, HouseholdService households) {
        this.service = service;
        this.households = households;
    }

    /** Load stored AppData, or 204 on first launch. The revision is always in the header. */
    @GetMapping(value = "/households/{householdId}/data", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> getData(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId) {
        households.requireMember(who.userId(), householdId);
        Snapshot current = service.load(householdId);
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
        value = "/households/{householdId}/data",
        consumes = MediaType.APPLICATION_JSON_VALUE,
        produces = MediaType.APPLICATION_JSON_VALUE
    )
    public ResponseEntity<String> saveData(
            @AuthenticationPrincipal AuthUser who,
            @PathVariable String householdId,
            @RequestBody String body,
            @RequestHeader(value = REVISION_HEADER, required = false) String revision) {
        if (revision == null) {
            return ResponseEntity.status(HttpStatus.PRECONDITION_REQUIRED)
                    .body("{\"message\":\"Missing " + REVISION_HEADER + " header\"}");
        }
        households.requireMember(who.userId(), householdId);
        SaveResult result;
        try {
            result = service.save(householdId, body, revision);
        } catch (DataIntegrityViolationException e) {
            // Two devices made the very first save at once; the other one won.
            result = new SaveResult(false, service.load(householdId));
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
