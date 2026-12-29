package com.familybudget.bank;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/** Bank connections end to end, against a stand-in for Plaid. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "plaid.client.id=id", "plaid.secret=secret", "plaid.env=sandbox", "resend.api.key=",
    "bank.data.key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    "bank.allowed.emails=yes@example.com, also@example.com",
})
class BankIntegrationTest {

    private static final AtomicInteger ADDRESSES = new AtomicInteger();
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Map<String, Deque<String>> REPLIES = new ConcurrentHashMap<>(); // path -> next replies
    private static final List<String> CALLS = new CopyOnWriteArrayList<>();
    private static HttpServer plaid;
    private static final Map<String, String> SESSIONS = new HashMap<>();

    @DynamicPropertySource
    static void plaidAddress(DynamicPropertyRegistry registry) throws Exception {
        plaid = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        plaid.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            CALLS.add(path + " " + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            Deque<String> queue = REPLIES.get(path);
            String reply = queue == null || queue.isEmpty() ? "{}" : queue.size() == 1 ? queue.peek() : queue.poll();
            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(reply.contains("error_code") ? 400 : 200, out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        plaid.start();
        registry.add("plaid.base.url", () -> "http://127.0.0.1:" + plaid.getAddress().getPort());
    }

    @AfterAll
    static void stop() { plaid.stop(0); }

    @LocalServerPort int port;
    @Autowired BankConnectionRepository connections;
    @Autowired BankTransactionRepository transactions;
    private final HttpClient http = HttpClient.newHttpClient();
    private final String address = "198.51.100." + ADDRESSES.incrementAndGet();
    private String acct;

    record Reply(int status, JsonNode body, String raw) {}

    @BeforeEach
    void setUp() {
        REPLIES.clear();
        CALLS.clear();
        acct = "acct-" + UUID.randomUUID();
        reply("/link/token/create", "{\"link_token\":\"link-1\"}");
        reply("/item/public_token/exchange", "{\"access_token\":\"access-secret-1\",\"item_id\":\"i\"}");
        reply("/accounts/get", "{\"accounts\":" + accounts() + "}");
        reply("/transactions/sync", page("c1", false, List.of(), List.of()));
    }

    @Test
    void connectMapAndReadTransactions() throws Exception {
        String s = session("yes@example.com"), h = household(s);
        assertThat(call("POST", h + "/link-token", s, Map.of()).body().path("linkToken").asText()).isEqualTo("link-1");
        String t1 = id(), t2 = id(), old = id(), pending = id();
        reply("/transactions/sync",
            page("c1", true, List.of(tx(t1, "2026-12-20", 12.5, false), tx(old, "2026-11-01", 5, false)), List.of()),
            page("c2", false, List.of(tx(t2, "2026-12-21", -4587.51, false), tx(pending, "2026-12-22", 9, true)), List.of()));

        Reply connected = call("POST", h + "/connect", s, Map.of("publicToken", "public-1", "institution", "Test Bank"));
        assertThat(connected.status()).isEqualTo(200);
        assertThat(connected.raw()).doesNotContain("access-secret-1");
        assertThat(connected.body().at("/connections/0/accounts").size()).as("loans are left out").isEqualTo(1);
        assertThat(connected.body().path("transactions").size()).as("nothing until an account is chosen").isZero();
        assertThat(connected.body().at("/connections/0/accounts/0/balance").decimalValue()).isEqualByComparingTo("100.25");
        BankConnection row = connections.findById(connected.body().at("/connections/0/id").asText()).orElseThrow();
        assertThat(row.getAccessToken()).doesNotContain("access-secret-1");
        assertThat(row.getCursor()).isEqualTo("c2");

        Reply mapped = call("PUT", h + "/accounts/" + acct, s, Map.of("appAccountId", "r", "since", "2026-12-01"));
        assertThat(ids(mapped)).containsExactly(t1, t2);
        assertThat(mapped.body().at("/transactions/1/amount").decimalValue()).isEqualByComparingTo("-4587.51");
        assertThat(mapped.body().at("/transactions/0/accountId").asText()).isEqualTo("r");

        call("POST", h + "/transactions/dismiss", s, Map.of("ids", List.of(t1), "dismissed", true));
        assertThat(ids(call("GET", h, s, null))).containsExactly(t2);
        call("POST", h + "/transactions/dismiss", s, Map.of("ids", List.of(t1), "dismissed", false));
        assertThat(ids(call("GET", h, s, null))).containsExactly(t1, t2);
    }

    @Test
    void laterSyncsUpdateAndRemoveButKeepWhatWasLeftOut() throws Exception {
        String s = session("yes@example.com"), h = household(s);
        String keep = id(), gone = id(), skip = id();
        reply("/transactions/sync", page("c1", false, List.of(tx(keep, "2026-12-20", 10, false), tx(gone, "2026-12-20", 11, false), tx(skip, "2026-12-20", 12, false)), List.of()));
        Reply c = call("POST", h + "/connect", s, Map.of("publicToken", "p", "institution", "Test Bank"));
        call("PUT", h + "/accounts/" + acct, s, Map.of("appAccountId", "r", "since", "2026-12-01"));
        call("POST", h + "/transactions/dismiss", s, Map.of("ids", List.of(skip), "dismissed", true));

        // Too soon: the bank isn't asked again
        long before = CALLS.stream().filter(x -> x.startsWith("/transactions/sync")).count();
        call("POST", h + "/sync", s, Map.of());
        assertThat(CALLS.stream().filter(x -> x.startsWith("/transactions/sync")).count()).isEqualTo(before);

        letTimePass(c);
        reply("/transactions/sync",
            "{\"error_code\":\"TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION\"}",
            page("c2", false, List.of(tx(keep, "2026-12-20", 10.75, false), tx(skip, "2026-12-20", 12.5, false)), List.of(gone)));
        Reply after = call("POST", h + "/sync", s, Map.of());
        assertThat(ids(after)).containsExactly(keep);
        assertThat(after.body().at("/transactions/0/amount").decimalValue()).isEqualByComparingTo("10.75");
        assertThat(CALLS.get(CALLS.size() - 1)).contains("\"cursor\":\"c1\"");
    }

    @Test
    void aBankAskingForANewSignInIsShownAndThenRecovers() throws Exception {
        String s = session("yes@example.com"), h = household(s);
        Reply c = call("POST", h + "/connect", s, Map.of("publicToken", "p", "institution", "Test Bank"));
        letTimePass(c);
        reply("/transactions/sync", "{\"error_code\":\"ITEM_LOGIN_REQUIRED\"}");
        assertThat(call("POST", h + "/sync", s, Map.of()).body().at("/connections/0/status").asText()).isEqualTo("login");
        CALLS.clear();
        String connection = c.body().at("/connections/0/id").asText();
        assertThat(call("POST", h + "/link-token", s, Map.of("connectionId", connection)).status()).isEqualTo(200);
        assertThat(CALLS.get(0)).contains("access-secret-1").doesNotContain("products");
        reply("/transactions/sync", page("c3", false, List.of(), List.of()));
        letTimePass(c);
        assertThat(call("POST", h + "/sync", s, Map.of()).body().at("/connections/0/status").asText()).isEqualTo("ok");
    }

    @Test
    void onlyListedPeopleCanConnectAndOnlyMembersCanSee() throws Exception {
        String yes = session("yes@example.com"), no = session("no@example.com");
        String mine = household(yes), theirs = household(no);
        assertThat(call("GET", theirs, no, null).body().path("enabled").asBoolean()).isFalse();
        assertThat(call("GET", mine, yes, null).body().path("enabled").asBoolean()).isTrue();
        assertThat(call("POST", theirs + "/link-token", no, Map.of()).status()).isEqualTo(403);
        assertThat(call("POST", theirs + "/connect", no, Map.of("publicToken", "p", "institution", "B")).status()).isEqualTo(403);

        Reply c = call("POST", mine + "/connect", yes, Map.of("publicToken", "p", "institution", "Test Bank"));
        String connection = c.body().at("/connections/0/id").asText();
        assertThat(call("GET", mine, null, null).status()).isEqualTo(401);
        for (String path : List.of(mine)) {
            assertThat(call("GET", path, no, null).status()).isEqualTo(404);
            assertThat(call("POST", path + "/sync", no, Map.of()).status()).isEqualTo(404);
            assertThat(call("DELETE", path + "/connections/" + connection, no, null).status()).isEqualTo(404);
        }
        // A connection or account of one household can't be reached through another
        assertThat(call("DELETE", theirs + "/connections/" + connection, no, null).status()).isEqualTo(404);
        assertThat(call("PUT", theirs + "/accounts/" + acct, no, Map.of("appAccountId", "r", "since", "2026-12-01")).status()).isEqualTo(404);
    }

    @Test
    void theSameAccountTwiceIsRefusedAndDisconnectingDeletesEverything() throws Exception {
        String s = session("yes@example.com"), h = household(s);
        String t = id();
        reply("/transactions/sync", page("c1", false, List.of(tx(t, "2026-12-20", 10, false)), List.of()));
        Reply c = call("POST", h + "/connect", s, Map.of("publicToken", "p", "institution", "Test Bank"));
        CALLS.clear();
        assertThat(call("POST", h + "/connect", s, Map.of("publicToken", "p2", "institution", "Test Bank")).status()).isEqualTo(409);
        assertThat(CALLS).anyMatch(x -> x.startsWith("/item/remove"));

        Reply gone = call("DELETE", h + "/connections/" + c.body().at("/connections/0/id").asText(), s, null);
        assertThat(gone.status()).isEqualTo(200);
        assertThat(gone.body().path("connections").size()).isZero();
        assertThat(transactions.findById(t)).isEmpty();
    }

    @Test
    void storedKeysOnlyOpenForTheirOwnConnection() {
        TokenCipher cipher = new TokenCipher("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        String sealed = cipher.encrypt("token", "one");
        assertThat(cipher.decrypt(sealed, "one")).isEqualTo("token");
        assertThat(sealed).isNotEqualTo(cipher.encrypt("token", "one"));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> cipher.decrypt(sealed, "two")).isInstanceOf(IllegalStateException.class);
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    private void letTimePass(Reply connected) {
        BankConnection row = connections.findById(connected.body().at("/connections/0/id").asText()).orElseThrow();
        row.setLastSync(row.getLastSync().minusSeconds(3600));
        connections.save(row);
    }

    private static void reply(String path, String... replies) { REPLIES.put(path, new java.util.concurrent.ConcurrentLinkedDeque<>(List.of(replies))); }
    private static String id() { return "t-" + UUID.randomUUID(); }

    private String accounts() {
        return "[{\"account_id\":\"" + acct + "\",\"name\":\"Everyday Checking\",\"mask\":\"0000\",\"subtype\":\"checking\",\"balances\":{\"current\":100.25}},"
            + "{\"account_id\":\"loan-" + acct + "\",\"name\":\"Car Loan\",\"mask\":\"1\",\"subtype\":\"auto\",\"balances\":{\"current\":9}}]";
    }

    private String tx(String id, String date, double amount, boolean pending) {
        return "{\"transaction_id\":\"" + id + "\",\"account_id\":\"" + acct + "\",\"date\":\"" + date + "\",\"name\":\"HEB #1\",\"merchant_name\":\"H-E-B\",\"amount\":" + amount
            + ",\"pending\":" + pending + ",\"personal_finance_category\":{\"detailed\":\"FOOD_AND_DRINK_GROCERIES\"}}";
    }

    private String page(String cursor, boolean more, List<String> added, List<String> removed) {
        return "{\"accounts\":" + accounts() + ",\"added\":[" + String.join(",", added) + "],\"modified\":[],\"removed\":["
            + String.join(",", removed.stream().map(r -> "{\"transaction_id\":\"" + r + "\"}").toList())
            + "],\"next_cursor\":\"" + cursor + "\",\"has_more\":" + more + ",\"transactions_update_status\":\"HISTORICAL_UPDATE_COMPLETE\"}";
    }

    private static List<String> ids(Reply r) {
        List<String> out = new ArrayList<>();
        r.body().path("transactions").forEach(t -> out.add(t.path("id").asText()));
        return out;
    }

    private String household(String session) throws Exception {
        return "/api/households/" + call("POST", "/api/households", session, Map.of("name", "Home")).body().path("id").asText() + "/bank";
    }

    private String session(String email) throws Exception {
        if (SESSIONS.containsKey(email)) return SESSIONS.get(email);
        String link = call("POST", "/api/auth/signup", null, Map.of("email", email, "password", "a long enough password", "name", "Pat")).body().path("devLink").asText();
        String session = call("POST", "/api/auth/confirm", null, Map.of("token", link.substring(link.indexOf('=') + 1))).body().path("session").asText();
        SESSIONS.put(email, session);
        return session;
    }

    private Reply call(String method, String path, String session, Object body) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header("X-Forwarded-For", address)
            .header("Content-Type", "application/json")
            .method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        if (session != null) b.header("Authorization", "Bearer " + session);
        HttpResponse<String> r = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
        return new Reply(r.statusCode(), r.body().isBlank() ? JSON.createObjectNode() : JSON.readTree(r.body()), r.body());
    }
}
