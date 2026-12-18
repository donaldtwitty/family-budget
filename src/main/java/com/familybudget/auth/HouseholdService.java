package com.familybudget.auth;

import com.familybudget.config.FailedAttempts;
import com.familybudget.model.AppDataEntity;
import com.familybudget.repository.AppDataRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;

/**
 * Households (a family sharing one ledger), who belongs to each, and invite links.
 * Anyone outside a household gets "not found" for it, never a hint that it exists.
 */
@Service
@Transactional
public class HouseholdService {

    static final Duration INVITE_LIFETIME = Duration.ofDays(7);
    /** The ledger's household id from before accounts existed. */
    public static final String OLD_BUDGET_ID = "default";

    public record HouseholdView(String id, String name, String role, int members, boolean fromOldBudget) {}
    public record MemberView(String userId, String name, String email, String role, boolean you) {}
    public record InvitePreview(String householdName, String invitedBy) {}

    private final HouseholdRepository households;
    private final MembershipRepository memberships;
    private final UserRepository users;
    private final AppDataRepository ledgers;
    private final AuthService auth;
    private final String appUrl;
    private final String oldCode;
    private final boolean prod;
    private final FailedAttempts oldCodeFailures = new FailedAttempts(10);

    public HouseholdService(HouseholdRepository households, MembershipRepository memberships, UserRepository users,
                            AppDataRepository ledgers, AuthService auth, Environment env,
                            @Value("${app.url:http://localhost:8082}") String appUrl,
                            @Value("${budget.api.token:}") String oldCode) {
        this.households = households;
        this.memberships = memberships;
        this.users = users;
        this.ledgers = ledgers;
        this.auth = auth;
        this.appUrl = appUrl.replaceAll("/+$", "");
        this.oldCode = oldCode.trim();
        this.prod = env.acceptsProfiles(Profiles.of("prod"));
    }

    @Transactional(readOnly = true)
    public List<HouseholdView> listFor(String userId) {
        return memberships.findByUserId(userId).stream()
            .map(m -> households.findById(m.getHouseholdId()).map(h -> view(h, m)).orElse(null))
            .filter(v -> v != null)
            .sorted(Comparator.comparing(HouseholdView::name, String.CASE_INSENSITIVE_ORDER))
            .toList();
    }

    public HouseholdView create(String userId, String rawName) {
        Household household = new Household();
        household.setName(cleanHouseholdName(rawName));
        households.save(household);
        Membership owner = memberships.save(new Membership(household.getId(), userId, Membership.OWNER));
        return view(household, owner);
    }

    public HouseholdView rename(String userId, String householdId, String rawName) {
        Membership m = requireMember(userId, householdId);
        Household household = households.findById(householdId).orElseThrow(ApiException::notFound);
        household.setName(cleanHouseholdName(rawName));
        return view(household, m);
    }

    /** Throws "not found" unless the person belongs to the household. */
    @Transactional(readOnly = true)
    public Membership requireMember(String userId, String householdId) {
        return memberships.findByHouseholdIdAndUserId(householdId, userId).orElseThrow(ApiException::notFound);
    }

    @Transactional(readOnly = true)
    public List<MemberView> members(String userId, String householdId) {
        requireMember(userId, householdId);
        return memberships.findByHouseholdId(householdId).stream()
            .map(m -> users.findById(m.getUserId())
                .map(u -> new MemberView(u.getId(), u.getName(), u.getEmail(), m.getRole(), u.getId().equals(userId)))
                .orElse(null))
            .filter(v -> v != null)
            .sorted(Comparator.comparing(MemberView::name, String.CASE_INSENSITIVE_ORDER))
            .toList();
    }

    // ── Invites ────────────────────────────────────────────────────────────────

    /** A one-time link, good for 7 days, that adds whoever opens it (once signed in) to the household. */
    public String createInvite(String userId, String householdId) {
        requireMember(userId, householdId);
        return appUrl + "/?invite=" + auth.issue(SecureToken.Purpose.INVITE, userId, householdId, INVITE_LIFETIME);
    }

    @Transactional(readOnly = true)
    public InvitePreview previewInvite(String secret, String address) {
        SecureToken token = auth.findLink(secret, SecureToken.Purpose.INVITE, address);
        Household household = households.findById(token.getHouseholdId()).orElseThrow(ApiException::notFound);
        String inviter = users.findById(token.getUserId()).map(UserAccount::getName).orElse("Someone");
        return new InvitePreview(household.getName(), inviter);
    }

    public HouseholdView acceptInvite(String userId, String secret, String address) {
        SecureToken token = auth.findLink(secret, SecureToken.Purpose.INVITE, address);
        Household household = households.findById(token.getHouseholdId()).orElseThrow(ApiException::notFound);
        Membership existing = memberships.findByHouseholdIdAndUserId(household.getId(), userId).orElse(null);
        if (existing != null) return view(household, existing); // already in: leave the link for whoever it was meant for
        auth.useLink(secret, SecureToken.Purpose.INVITE, address);
        return view(household, memberships.save(new Membership(household.getId(), userId, Membership.MEMBER)));
    }

    // ── Leaving and removing ───────────────────────────────────────────────────

    /**
     * Owners can remove anyone; anyone can remove themselves (leave). The last person can't leave,
     * and the last owner can't leave while others stay, so a household always has an owner.
     */
    public void removeMember(String userId, String householdId, String memberId) {
        Membership me = requireMember(userId, householdId);
        if (!me.isOwner() && !userId.equals(memberId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not-owner", "Only an owner of the household can remove someone.");
        }
        Membership target = memberships.findByHouseholdIdAndUserId(householdId, memberId).orElseThrow(ApiException::notFound);
        List<Membership> all = memberships.findByHouseholdId(householdId);
        if (all.size() == 1) {
            throw new ApiException(HttpStatus.CONFLICT, "last-member", "You're the only one in this household, so you can't leave it.");
        }
        if (target.isOwner() && all.stream().filter(Membership::isOwner).count() == 1) {
            throw new ApiException(HttpStatus.CONFLICT, "last-owner", "Make someone else an owner first, so the household still has one.");
        }
        memberships.delete(target);
    }

    public void makeOwner(String userId, String householdId, String memberId) {
        if (!requireMember(userId, householdId).isOwner()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not-owner", "Only an owner can do that.");
        }
        memberships.findByHouseholdIdAndUserId(householdId, memberId).orElseThrow(ApiException::notFound).setRole(Membership.OWNER);
    }

    // ── The ledger from before accounts ────────────────────────────────────────

    /** Whether there is a ledger from before accounts that someone can still bring over. */
    @Transactional(readOnly = true)
    public boolean oldBudgetWaiting() {
        return ledgers.findByHouseholdId(OLD_BUDGET_ID).isPresent() && (!prod || !oldCode.isEmpty());
    }

    /**
     * Moves the ledger from before accounts into a new household owned by this person.
     * Needs the old household access code (BUDGET_API_TOKEN); locally with no code set, none is needed.
     */
    public HouseholdView claimOldBudget(String userId, String code, String rawName, String address) {
        long wait = oldCodeFailures.secondsShutOut(address);
        if (wait > 0) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "slow-down", "Too many tries. Please wait and try again.");
        AppDataEntity old = ledgers.findForUpdate(OLD_BUDGET_ID).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "no-old-budget", "There's no earlier budget to bring over. It may already have been moved."));
        boolean needsCode = prod || !oldCode.isEmpty();
        if (needsCode && (oldCode.isEmpty() || code == null || !MessageDigest.isEqual(
                code.trim().getBytes(StandardCharsets.UTF_8), oldCode.getBytes(StandardCharsets.UTF_8)))) {
            oldCodeFailures.recordFailure(address);
            throw new ApiException(HttpStatus.FORBIDDEN, "wrong-code", "That isn't the old household access code.");
        }
        HouseholdView created = create(userId, rawName);
        households.findById(created.id()).ifPresent(h -> h.setFromOldBudget(true));
        old.setHouseholdId(created.id()); // same row and revision, so phones that had it carry on syncing
        return new HouseholdView(created.id(), created.name(), created.role(), created.members(), true);
    }

    private HouseholdView view(Household h, Membership m) {
        return new HouseholdView(h.getId(), h.getName(), m.getRole(), memberships.findByHouseholdId(h.getId()).size(), h.isFromOldBudget());
    }

    private static String cleanHouseholdName(String raw) {
        String name = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (name.isEmpty() || name.length() > 80) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-name", "Please give the household a name (up to 80 characters).");
        }
        return name;
    }
}
