package com.familybudget.auth;

import com.familybudget.config.FailedAttempts;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** Households, their members and invite links. All of it needs a session except the invite preview. */
@RestController
@RequestMapping("/api")
public class HouseholdController {

    public record NameRequest(String name) {}
    public record ClaimRequest(String code, String name) {}

    private final HouseholdService households;

    public HouseholdController(HouseholdService households) {
        this.households = households;
    }

    @GetMapping("/households")
    public List<HouseholdService.HouseholdView> list(@AuthenticationPrincipal AuthUser who) {
        return households.listFor(who.userId());
    }

    @PostMapping("/households")
    public HouseholdService.HouseholdView create(@AuthenticationPrincipal AuthUser who, @RequestBody NameRequest req) {
        return households.create(who.userId(), req.name());
    }

    @PutMapping("/households/{id}")
    public HouseholdService.HouseholdView rename(@AuthenticationPrincipal AuthUser who, @PathVariable String id,
                                                 @RequestBody NameRequest req) {
        return households.rename(who.userId(), id, req.name());
    }

    @PostMapping("/households/claim-old")
    public HouseholdService.HouseholdView claimOld(@AuthenticationPrincipal AuthUser who, @RequestBody ClaimRequest req,
                                                   HttpServletRequest http) {
        return households.claimOldBudget(who.userId(), req.code(), req.name(), FailedAttempts.visitorOf(http));
    }

    @GetMapping("/households/{id}/members")
    public List<HouseholdService.MemberView> members(@AuthenticationPrincipal AuthUser who, @PathVariable String id) {
        return households.members(who.userId(), id);
    }

    @DeleteMapping("/households/{id}/members/{userId}")
    public Map<String, Object> remove(@AuthenticationPrincipal AuthUser who, @PathVariable String id, @PathVariable String userId) {
        households.removeMember(who.userId(), id, userId);
        return Map.of("status", "removed");
    }

    @PostMapping("/households/{id}/members/{userId}/owner")
    public Map<String, Object> makeOwner(@AuthenticationPrincipal AuthUser who, @PathVariable String id, @PathVariable String userId) {
        households.makeOwner(who.userId(), id, userId);
        return Map.of("status", "owner");
    }

    @PostMapping("/households/{id}/invites")
    public Map<String, Object> invite(@AuthenticationPrincipal AuthUser who, @PathVariable String id) {
        return Map.of("link", households.createInvite(who.userId(), id), "days", HouseholdService.INVITE_LIFETIME.toDays());
    }

    /** Open to anyone holding the link, so the app can say which household it is before sign-in. */
    @PostMapping("/invites/preview")
    public HouseholdService.InvitePreview preview(@RequestBody Map<String, String> req, HttpServletRequest http) {
        return households.previewInvite(req.get("token"), FailedAttempts.visitorOf(http));
    }

    @PostMapping("/invites/accept")
    public HouseholdService.HouseholdView accept(@AuthenticationPrincipal AuthUser who, @RequestBody Map<String, String> req,
                                                 HttpServletRequest http) {
        return households.acceptInvite(who.userId(), req.get("token"), FailedAttempts.visitorOf(http));
    }
}
