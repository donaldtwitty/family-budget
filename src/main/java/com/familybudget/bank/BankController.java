package com.familybudget.bank;

import com.familybudget.auth.AuthUser;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** Bank connections of a household. BankService checks membership on every call. */
@RestController
@RequestMapping("/api/households/{householdId}/bank")
public class BankController {

    public record LinkRequest(String connectionId) {}
    public record ConnectRequest(String publicToken, String institution) {}
    public record MapRequest(String appAccountId, LocalDate since) {}
    public record DismissRequest(List<String> ids, boolean dismissed) {}

    private final BankService bank;

    public BankController(BankService bank) {
        this.bank = bank;
    }

    @GetMapping
    public ResponseEntity<BankService.BankView> view(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId) {
        return fresh(bank.view(who.userId(), householdId));
    }

    @PostMapping("/sync")
    public ResponseEntity<BankService.BankView> sync(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId) {
        return fresh(bank.sync(who.userId(), householdId));
    }

    @PostMapping("/link-token")
    public Map<String, String> linkToken(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId, @RequestBody LinkRequest req) {
        return Map.of("linkToken", bank.linkToken(who.userId(), householdId, req.connectionId()));
    }

    @PostMapping("/connect")
    public ResponseEntity<BankService.BankView> connect(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId, @RequestBody ConnectRequest req) {
        return fresh(bank.connect(who.userId(), householdId, req.publicToken(), req.institution()));
    }

    @PutMapping("/accounts/{accountId}")
    public ResponseEntity<BankService.BankView> map(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId,
                                                    @PathVariable String accountId, @RequestBody MapRequest req) {
        return fresh(bank.mapAccount(who.userId(), householdId, accountId, req.appAccountId(), req.since()));
    }

    @PostMapping("/transactions/dismiss")
    public Map<String, String> dismiss(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId, @RequestBody DismissRequest req) {
        bank.dismiss(who.userId(), householdId, req.ids(), req.dismissed());
        return Map.of("status", "ok");
    }

    @DeleteMapping("/connections/{connectionId}")
    public ResponseEntity<BankService.BankView> disconnect(@AuthenticationPrincipal AuthUser who, @PathVariable String householdId, @PathVariable String connectionId) {
        return fresh(bank.disconnect(who.userId(), householdId, connectionId));
    }

    private static ResponseEntity<BankService.BankView> fresh(BankService.BankView view) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(view);
    }
}
