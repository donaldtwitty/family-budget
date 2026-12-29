package com.familybudget.bank;

import com.familybudget.auth.ApiException;
import com.familybudget.auth.HouseholdService;
import com.familybudget.auth.Membership;
import com.familybudget.auth.UserRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * Bank connections through Plaid: connecting, fetching transactions, and disconnecting.
 * Every method checks that the caller belongs to the household. Calls to Plaid are made outside
 * database transactions; what they return is then saved in one go.
 */
@Service
public class BankService {

    private static final Logger log = LoggerFactory.getLogger(BankService.class);
    private static final Duration MIN_BETWEEN_SYNCS = Duration.ofSeconds(30);
    private static final int MAX_CONNECTIONS = 5;
    private static final int DAYS_OF_HISTORY = 90;
    private static final int MAX_PAGES = 50;

    public record AccountView(String id, String name, String mask, String subtype, BigDecimal balance, String appAccountId, LocalDate since) {}
    public record ConnectionView(String id, String institution, String status, boolean ready, Instant lastSync, boolean canRemove, List<AccountView> accounts) {}
    public record TransactionView(String id, String accountId, LocalDate date, String name, String merchant, BigDecimal amount, String category) {}
    public record BankView(boolean enabled, boolean practice, List<ConnectionView> connections, List<TransactionView> transactions) {}

    private final PlaidClient plaid;
    private final TokenCipher cipher;
    private final BankConnectionRepository connections;
    private final BankAccountRepository accounts;
    private final BankTransactionRepository transactions;
    private final HouseholdService households;
    private final UserRepository users;
    private final TransactionTemplate tx;
    private final Set<String> allowedEmails;
    private final boolean anyoneAllowed;
    private final String redirectUri;
    private final Map<String, Object> locks = new ConcurrentHashMap<>();

    BankService(PlaidClient plaid, BankConnectionRepository connections, BankAccountRepository accounts,
                BankTransactionRepository transactions, HouseholdService households, UserRepository users,
                PlatformTransactionManager manager, Environment env,
                @Value("${bank.data.key:}") String dataKey,
                @Value("${bank.allowed.emails:}") String allowedEmails,
                @Value("${plaid.redirect.uri:}") String redirectUri) {
        this.plaid = plaid;
        this.connections = connections;
        this.accounts = accounts;
        this.transactions = transactions;
        this.households = households;
        this.users = users;
        this.tx = new TransactionTemplate(manager);
        this.cipher = dataKey.isBlank() ? null : new TokenCipher(dataKey);
        this.allowedEmails = Arrays.stream(allowedEmails.split(",")).map(e -> e.trim().toLowerCase(Locale.ROOT))
            .filter(e -> !e.isEmpty()).collect(Collectors.toSet());
        // Connections are limited and may cost money, so in production only listed people can add one
        this.anyoneAllowed = this.allowedEmails.isEmpty() && !env.acceptsProfiles(Profiles.of("prod"));
        this.redirectUri = redirectUri.trim();
    }

    // ── Reading ────────────────────────────────────────────────────────────────

    /** The household's connections, and the posted transactions nobody has left out. */
    public BankView view(String userId, String householdId) {
        Membership me = households.requireMember(userId, householdId);
        if (!available()) return new BankView(false, false, List.of(), List.of());
        List<ConnectionView> views = new ArrayList<>();
        List<TransactionView> found = new ArrayList<>();
        for (BankConnection c : connections.findByHouseholdIdAndEnvironmentOrderByCreatedAt(householdId, plaid.environment())) {
            List<BankAccount> own = accounts.findByConnectionIdOrderByName(c.getId());
            views.add(new ConnectionView(c.getId(), c.getInstitution(), c.getStatus(), c.isReady(), c.getLastSync(),
                me.isOwner() || c.getAddedBy().equals(userId),
                own.stream().map(a -> new AccountView(a.getId(), a.getName(), a.getMask(), a.getSubtype(),
                    a.getCurrentBalance(), a.getAppAccountId(), a.getSince())).toList()));
            for (BankAccount a : own) {
                if (a.getAppAccountId() == null || a.getSince() == null) continue;
                transactions.findByBankAccountIdAndDateGreaterThanEqualAndPendingFalseAndDismissedFalseOrderByDate(a.getId(), a.getSince())
                    .forEach(t -> found.add(new TransactionView(t.getId(), a.getAppAccountId(), t.getDate(), t.getName(),
                        t.getMerchant(), t.getAmount(), t.getCategory())));
            }
        }
        return new BankView(!views.isEmpty() || allowed(userId), plaid.environment().equals("sandbox"), views, found);
    }

    // ── Connecting ─────────────────────────────────────────────────────────────

    /** A short-lived token that opens Plaid's window: for a new bank, or to sign in again to one. */
    public String linkToken(String userId, String householdId, String connectionId) {
        households.requireMember(userId, householdId);
        requireAllowed(userId);
        ObjectNode body = plaid.body();
        body.put("client_name", "Family Budget").put("language", "en");
        body.putArray("country_codes").add("US");
        body.putObject("user").put("client_user_id", userId);
        if (!redirectUri.isEmpty()) body.put("redirect_uri", redirectUri);
        if (connectionId != null) {
            body.put("access_token", tokenOf(find(householdId, connectionId)));
        } else {
            requireRoom(householdId);
            body.putArray("products").add("transactions");
            body.putObject("transactions").put("days_requested", DAYS_OF_HISTORY);
            body.putObject("account_filters").putObject("depository").putArray("account_subtypes").add("checking").add("savings");
        }
        return ask("/link/token/create", body).path("link_token").asText();
    }

    /** Finishes connecting a bank after the person signed in to it in Plaid's window. */
    public BankView connect(String userId, String householdId, String publicToken, String institution) {
        households.requireMember(userId, householdId);
        requireAllowed(userId);
        if (publicToken == null || publicToken.isBlank() || publicToken.length() > 200) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-token", "The bank sign-in didn't finish. Please try again.");
        }
        synchronized (lock(householdId)) {
            requireRoom(householdId);
            ObjectNode exchange = plaid.body();
            exchange.put("public_token", publicToken);
            String token = ask("/item/public_token/exchange", exchange).path("access_token").asText();
            try {
                saveNew(userId, householdId, cut(institution == null || institution.isBlank() ? "Bank" : institution.trim(), 100), token);
            } catch (RuntimeException e) {
                forget(token); // don't leave a connection behind that nobody can see
                throw e;
            }
        }
        return sync(userId, householdId);
    }

    private void saveNew(String userId, String householdId, String institution, String token) {
        ObjectNode body = plaid.body();
        body.put("access_token", token);
        JsonNode found = ask("/accounts/get", body).path("accounts");
        Set<String> have = connections.findByHouseholdIdAndEnvironmentOrderByCreatedAt(householdId, plaid.environment()).stream()
            .filter(c -> c.getInstitution().equals(institution))
            .flatMap(c -> accounts.findByConnectionIdOrderByName(c.getId()).stream())
            .map(a -> a.getName() + "|" + a.getMask()).collect(Collectors.toSet());
        for (JsonNode a : found) {
            if (have.contains(cut(a.path("name").asText("Account"), 200) + "|" + text(a, "mask", 10))) {
                throw new ApiException(HttpStatus.CONFLICT, "already-connected", "That " + institution + " account is already connected.");
            }
        }
        BankConnection c = new BankConnection();
        c.setHouseholdId(householdId);
        c.setAddedBy(userId);
        c.setInstitution(institution);
        c.setEnvironment(plaid.environment());
        c.setAccessToken(cipher.encrypt(token, c.getId()));
        tx.executeWithoutResult(s -> {
            connections.save(c);
            saveAccounts(c, found);
        });
    }

    /** Which of the household's accounts a bank account feeds, and from which day. Null stops bringing it in. */
    public BankView mapAccount(String userId, String householdId, String bankAccountId, String appAccountId, LocalDate since) {
        households.requireMember(userId, householdId);
        requireAvailable();
        boolean off = appAccountId == null || appAccountId.isBlank();
        if (!off && (since == null || appAccountId.length() > 64)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-account", "Please choose an account and a start date.");
        }
        tx.executeWithoutResult(s -> {
            BankAccount account = accounts.findByIdAndHouseholdId(bankAccountId, householdId).orElseThrow(ApiException::notFound);
            account.setAppAccountId(off ? null : appAccountId);
            account.setSince(off ? null : since);
        });
        return view(userId, householdId);
    }

    // ── Fetching ───────────────────────────────────────────────────────────────

    /** Fetches what's new from every connected bank. One bank having trouble doesn't stop the others. */
    public BankView sync(String userId, String householdId) {
        households.requireMember(userId, householdId);
        if (available()) {
            for (BankConnection c : connections.findByHouseholdIdAndEnvironmentOrderByCreatedAt(householdId, plaid.environment())) {
                synchronized (lock(c.getId())) {
                    connections.findById(c.getId()).ifPresent(this::syncOne);
                }
            }
        }
        return view(userId, householdId);
    }

    private void syncOne(BankConnection c) {
        Duration wait = c.isReady() && c.getStatus().equals(BankConnection.OK) ? MIN_BETWEEN_SYNCS : Duration.ofSeconds(2);
        if (c.getLastSync() != null && c.getLastSync().plus(wait).isAfter(Instant.now())) return;
        Changes changes;
        try {
            changes = fetch(tokenOf(c), c.getCursor());
        } catch (PlaidException e) {
            log.warn("Bank sync failed for connection {}: {}", c.getId(), e.code());
            if (e.code().equals("ITEM_LOGIN_REQUIRED")) {
                tx.executeWithoutResult(s -> connections.findById(c.getId()).ifPresent(x -> x.setStatus(BankConnection.LOGIN)));
            }
            return;
        }
        tx.executeWithoutResult(s -> connections.findById(c.getId()).ifPresent(x -> save(x, changes)));
    }

    private static class Changes {
        final List<JsonNode> changed = new ArrayList<>();
        final List<String> removed = new ArrayList<>();
        JsonNode accounts;
        String cursor;
        boolean ready;
    }

    /** Reads every page. If the bank's data changes part way, Plaid asks to start over from the first page. */
    private Changes fetch(String token, String cursor) {
        for (int attempt = 0; ; attempt++) {
            try {
                Changes out = new Changes();
                out.cursor = cursor;
                boolean more = true;
                for (int page = 0; more; page++) {
                    if (page == MAX_PAGES) throw new PlaidException("TOO_MANY_PAGES");
                    ObjectNode body = plaid.body();
                    body.put("access_token", token).put("count", 500);
                    if (out.cursor != null) body.put("cursor", out.cursor);
                    JsonNode reply = plaid.call("/transactions/sync", body);
                    reply.path("added").forEach(out.changed::add);
                    reply.path("modified").forEach(out.changed::add);
                    reply.path("removed").forEach(r -> out.removed.add(r.path("transaction_id").asText()));
                    out.accounts = reply.path("accounts");
                    out.ready = !reply.path("transactions_update_status").asText().equals("NOT_READY");
                    String next = reply.path("next_cursor").asText("");
                    out.cursor = next.isEmpty() ? null : next;
                    more = reply.path("has_more").asBoolean();
                }
                return out;
            } catch (PlaidException e) {
                if (!e.code().equals("TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") || attempt == 2) throw e;
            }
        }
    }

    private void save(BankConnection c, Changes changes) {
        saveAccounts(c, changes.accounts);
        if (!changes.removed.isEmpty()) transactions.deleteByConnectionIdAndIdIn(c.getId(), changes.removed);
        Set<String> kept = accounts.findByConnectionIdOrderByName(c.getId()).stream().map(BankAccount::getId).collect(Collectors.toSet());
        for (JsonNode t : changes.changed) {
            if (!kept.contains(t.path("account_id").asText())) continue;
            String id = t.path("transaction_id").asText();
            BankTransaction row = transactions.findById(id).orElseGet(BankTransaction::new); // keeps "dismissed"
            row.setId(id);
            row.setConnectionId(c.getId());
            row.setHouseholdId(c.getHouseholdId());
            row.setBankAccountId(t.path("account_id").asText());
            row.setDate(LocalDate.parse(t.path("date").asText()));
            row.setName(cut(t.path("name").asText("Transaction"), 300));
            row.setMerchant(text(t, "merchant_name", 200));
            row.setAmount(t.path("amount").decimalValue().setScale(2, RoundingMode.HALF_UP));
            row.setPending(t.path("pending").asBoolean());
            row.setCategory(text(t.path("personal_finance_category"), "detailed", 100));
            transactions.save(row);
        }
        c.setCursor(changes.cursor);
        c.setReady(changes.ready);
        c.setStatus(BankConnection.OK);
        c.setLastSync(Instant.now());
    }

    /** Only checking and savings are kept, whatever else the bank sign-in covers. */
    private static boolean isSpendingAccount(JsonNode a) {
        return Set.of("checking", "savings").contains(a.path("subtype").asText());
    }

    private void saveAccounts(BankConnection c, JsonNode found) {
        for (JsonNode a : found) {
            if (!isSpendingAccount(a)) continue;
            BankAccount row = accounts.findById(a.path("account_id").asText()).orElseGet(BankAccount::new);
            row.setId(a.path("account_id").asText());
            row.setConnectionId(c.getId());
            row.setHouseholdId(c.getHouseholdId());
            row.setName(cut(a.path("name").asText("Account"), 200));
            row.setMask(text(a, "mask", 10));
            row.setSubtype(text(a, "subtype", 40));
            JsonNode balance = a.path("balances").path("current");
            row.setCurrentBalance(balance.isNumber() ? balance.decimalValue().setScale(2, RoundingMode.HALF_UP) : null);
            accounts.save(row);
        }
    }

    // ── Leaving out, disconnecting ─────────────────────────────────────────────

    public void dismiss(String userId, String householdId, List<String> ids, boolean dismissed) {
        households.requireMember(userId, householdId);
        if (ids == null || ids.isEmpty() || ids.size() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-request", "Nothing was chosen.");
        }
        tx.executeWithoutResult(s -> transactions.findByHouseholdIdAndIdIn(householdId, ids).forEach(t -> t.setDismissed(dismissed)));
    }

    /** Ends Plaid's access to the bank and deletes what was fetched. Ledger entries stay. */
    public BankView disconnect(String userId, String householdId, String connectionId) {
        Membership me = households.requireMember(userId, householdId);
        requireAvailable();
        BankConnection c = find(householdId, connectionId);
        if (!me.isOwner() && !c.getAddedBy().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not-owner", "Only an owner, or whoever connected this bank, can disconnect it.");
        }
        synchronized (lock(connectionId)) {
            ObjectNode body = plaid.body();
            body.put("access_token", tokenOf(c));
            try {
                plaid.call("/item/remove", body);
            } catch (PlaidException e) {
                if (!Set.of("ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN").contains(e.code())) throw trouble(e); // already gone is fine
            }
            tx.executeWithoutResult(s -> {
                transactions.deleteByConnectionId(connectionId);
                accounts.deleteByConnectionId(connectionId);
                connections.deleteById(connectionId);
            });
        }
        return view(userId, householdId);
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    private boolean available() { return plaid.configured() && cipher != null; }

    private boolean allowed(String userId) {
        return anyoneAllowed || users.findById(userId).filter(u -> u.isEmailVerified() && allowedEmails.contains(u.getEmail())).isPresent();
    }

    private void requireAvailable() {
        if (!available()) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "bank-off", "Bank connections aren't set up on this server.");
    }

    private void requireAllowed(String userId) {
        requireAvailable();
        if (!allowed(userId)) throw new ApiException(HttpStatus.FORBIDDEN, "bank-not-allowed", "Bank connections aren't turned on for your account.");
    }

    private void requireRoom(String householdId) {
        if (connections.findByHouseholdIdAndEnvironmentOrderByCreatedAt(householdId, plaid.environment()).size() >= MAX_CONNECTIONS) {
            throw new ApiException(HttpStatus.CONFLICT, "too-many-banks", "This household already has " + MAX_CONNECTIONS + " banks connected.");
        }
    }

    private BankConnection find(String householdId, String connectionId) {
        return connections.findByIdAndHouseholdId(connectionId, householdId)
            .filter(c -> c.getEnvironment().equals(plaid.environment())).orElseThrow(ApiException::notFound);
    }

    private String tokenOf(BankConnection c) { return cipher.decrypt(c.getAccessToken(), c.getId()); }

    private Object lock(String id) { return locks.computeIfAbsent(id, k -> new Object()); }

    private JsonNode ask(String path, ObjectNode body) {
        try {
            return plaid.call(path, body);
        } catch (PlaidException e) {
            throw trouble(e);
        }
    }

    private static ApiException trouble(PlaidException e) {
        log.warn("Plaid call failed: {}", e.code());
        return new ApiException(HttpStatus.BAD_GATEWAY, "bank-trouble", "The bank service had a problem (" + e.code() + "). Please try again in a few minutes.");
    }

    private void forget(String token) {
        try {
            ObjectNode body = plaid.body();
            body.put("access_token", token);
            plaid.call("/item/remove", body);
        } catch (PlaidException e) {
            log.warn("Could not remove an unfinished bank connection: {}", e.code());
        }
    }

    private static String text(JsonNode node, String field, int max) {
        JsonNode value = node.path(field);
        return value.isTextual() ? cut(value.asText(), max) : null;
    }

    private static String cut(String s, int max) { return s.length() <= max ? s : s.substring(0, max); }
}
