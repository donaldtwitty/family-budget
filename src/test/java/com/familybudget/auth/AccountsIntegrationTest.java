package com.familybudget.auth;

import com.familybudget.model.AppDataEntity;
import com.familybudget.repository.AppDataRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtException;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Accounts, households and invites, end to end: a real server and database, emails going to
 * the log (so confirmation and reset links come back in the reply, as they do locally).
 * Each test calls from its own address so the per-visitor limits don't spill between tests.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "google.client.id=test-client",
    "budget.api.token=old-household-code",
    "app.url=http://localhost:8082",
    "resend.api.key=",
})
class AccountsIntegrationTest {

    private static final AtomicInteger ADDRESSES = new AtomicInteger();
    private static final String PASSWORD = "a long enough password";
    private static final String PAYLOAD = "{\"accounts\":[],\"ledger\":[{\"id\":\"t1\"}]}";

    @LocalServerPort int port;
    @Autowired AppDataRepository ledgers;
    @Autowired GoogleSignIn google;

    private final String address = "203.0.113." + ADDRESSES.incrementAndGet();
    private final HttpClient http = HttpClient.newHttpClient();
    private final ObjectMapper json = new ObjectMapper();

    record Reply(int status, JsonNode body, HttpResponse<String> raw) {
        String text(String field) { return body.path(field).asText(); }
    }

    // ── Accounts ───────────────────────────────────────────────────────────────

    @Test
    void signUpConfirmAndSignIn() throws Exception {
        String email = newEmail();
        Reply signUp = call("POST", "/api/auth/signup", null, Map.of("email", email, "password", PASSWORD, "name", "Pat"));
        assertThat(signUp.status()).isEqualTo(200);
        assertThat(signUp.text("status")).isEqualTo("check-email");
        assertThat(signUp.text("devLink")).startsWith("http://localhost:8082/?verify=");

        // Not confirmed yet: right password, but asked to confirm first
        Reply early = call("POST", "/api/auth/signin", null, Map.of("email", email, "password", PASSWORD));
        assertThat(early.status()).isEqualTo(403);
        assertThat(early.text("code")).isEqualTo("unconfirmed");

        String link = signUp.text("devLink");
        Reply confirm = call("POST", "/api/auth/confirm", null, Map.of("token", link.substring(link.indexOf('=') + 1)));
        assertThat(confirm.status()).isEqualTo(200);
        assertThat(confirm.text("session")).hasSizeGreaterThan(30);
        assertThat(call("POST", "/api/auth/confirm", null, Map.of("token", link.substring(link.indexOf('=') + 1))).status())
            .as("a confirmation link works once").isEqualTo(410);

        Reply signIn = call("POST", "/api/auth/signin", null, Map.of("email", email.toUpperCase(), "password", PASSWORD));
        assertThat(signIn.status()).isEqualTo(200);
        Reply me = call("GET", "/api/auth/me", signIn.text("session"), null);
        assertThat(me.text("name")).isEqualTo("Pat");
        assertThat(me.text("email")).isEqualTo(email);
        assertThat(me.body().path("households").size()).isZero();
        assertThat(me.raw().headers().firstValue("Referrer-Policy")).contains("no-referrer");

        assertThat(call("POST", "/api/auth/signin", null, Map.of("email", email, "password", "wrong password!")).status()).isEqualTo(401);
    }

    @Test
    void signUpNeverSaysWhetherAnEmailIsTaken() throws Exception {
        String email = newEmail();
        signUp(email, "Pat");
        Reply again = call("POST", "/api/auth/signup", null, Map.of("email", email, "password", PASSWORD, "name", "Someone"));
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.text("status")).isEqualTo("check-email");
        Reply unknown = call("POST", "/api/auth/forgot", null, Map.of("email", newEmail()));
        assertThat(unknown.status()).isEqualTo(200);
        assertThat(unknown.text("status")).isEqualTo("check-email");
    }

    @Test
    void weakPasswordsAndBadEmailsAreRefused() throws Exception {
        assertThat(call("POST", "/api/auth/signup", null, Map.of("email", newEmail(), "password", "short", "name", "Pat")).text("code"))
            .isEqualTo("weak-password");
        assertThat(call("POST", "/api/auth/signup", null, Map.of("email", "not-an-email", "password", PASSWORD, "name", "Pat")).status())
            .isEqualTo(400);
    }

    @Test
    void tooManyWrongPasswordsShutsThatEmailOut() throws Exception {
        String email = newEmail();
        signUp(email, "Pat");
        for (int i = 0; i < 10; i++) {
            assertThat(call("POST", "/api/auth/signin", null, Map.of("email", email, "password", "guess number " + i)).status()).isEqualTo(401);
        }
        Reply shut = call("POST", "/api/auth/signin", null, Map.of("email", email, "password", PASSWORD));
        assertThat(shut.status()).isEqualTo(429);
    }

    @Test
    void resetPasswordEndsEveryOldSession() throws Exception {
        String email = newEmail();
        String oldSession = signUp(email, "Pat");
        Reply forgot = call("POST", "/api/auth/forgot", null, Map.of("email", email));
        String link = forgot.text("devLink");
        assertThat(link).contains("?reset=");

        Reply reset = call("POST", "/api/auth/reset", null, Map.of("token", link.substring(link.indexOf('=') + 1), "password", "a brand new password"));
        assertThat(reset.status()).isEqualTo(200);
        assertThat(call("GET", "/api/auth/me", oldSession, null).status()).isEqualTo(401);
        assertThat(call("GET", "/api/auth/me", reset.text("session"), null).status()).isEqualTo(200);
        assertThat(call("POST", "/api/auth/signin", null, Map.of("email", email, "password", PASSWORD)).status()).isEqualTo(401);
        assertThat(call("POST", "/api/auth/signin", null, Map.of("email", email, "password", "a brand new password")).status()).isEqualTo(200);
    }

    @Test
    void signOutEndsThatSessionOnly() throws Exception {
        String email = newEmail();
        String phone = signUp(email, "Pat");
        String laptop = signIn(email);
        assertThat(call("POST", "/api/auth/signout", phone, null).status()).isEqualTo(200);
        assertThat(call("GET", "/api/auth/me", phone, null).status()).isEqualTo(401);
        assertThat(call("GET", "/api/auth/me", laptop, null).status()).isEqualTo(200);

        String tablet = signIn(email);
        call("POST", "/api/auth/signout-others", laptop, null);
        assertThat(call("GET", "/api/auth/me", tablet, null).status()).isEqualTo(401);
        assertThat(call("GET", "/api/auth/me", laptop, null).status()).isEqualTo(200);
    }

    // ── Google ─────────────────────────────────────────────────────────────────

    @Test
    void googleCreatesAnAccountOnceAndSignsBackIn() throws Exception {
        String email = newEmail();
        fakeGoogle("sub-" + UUID.randomUUID(), email, true);
        Reply first = call("POST", "/api/auth/google", null, Map.of("credential", "token"));
        assertThat(first.status()).isEqualTo(200);
        assertThat(first.body().path("google").asBoolean()).isTrue();
        assertThat(first.body().path("hasPassword").asBoolean()).isFalse();
        Reply again = call("POST", "/api/auth/google", null, Map.of("credential", "token"));
        assertThat(again.text("id")).isEqualTo(first.text("id"));
    }

    @Test
    void googleTakesOverAnUnconfirmedSignUpAndDropsItsPassword() throws Exception {
        String email = newEmail();
        call("POST", "/api/auth/signup", null, Map.of("email", email, "password", PASSWORD, "name", "Not the owner"));
        fakeGoogle("sub-" + UUID.randomUUID(), email, true);
        Reply google = call("POST", "/api/auth/google", null, Map.of("credential", "token"));
        assertThat(google.body().path("hasPassword").asBoolean()).isFalse();
        assertThat(call("POST", "/api/auth/signin", null, Map.of("email", email, "password", PASSWORD)).status()).isEqualTo(401);
    }

    @Test
    void googleRefusesUnconfirmedEmailsAndBadTokens() throws Exception {
        fakeGoogle("sub-x", newEmail(), false);
        assertThat(call("POST", "/api/auth/google", null, Map.of("credential", "token")).status()).isEqualTo(401);
        google.useDecoder(token -> { throw new JwtException("bad signature"); });
        assertThat(call("POST", "/api/auth/google", null, Map.of("credential", "forged")).status()).isEqualTo(401);
    }

    // ── Households ─────────────────────────────────────────────────────────────

    @Test
    void aHouseholdsLedgerIsOnlyForItsMembers() throws Exception {
        String me = signUp(newEmail(), "Pat");
        String stranger = signUp(newEmail(), "Sam");
        String home = call("POST", "/api/households", me, Map.of("name", "Home")).text("id");

        assertThat(call("GET", data(home), me, null).status()).isEqualTo(204);
        assertThat(save(home, me, PAYLOAD, "none").statusCode()).isEqualTo(200);
        assertThat(call("GET", data(home), me, null).raw().body()).isEqualTo(PAYLOAD);

        assertThat(call("GET", data(home), stranger, null).status()).isEqualTo(404);
        assertThat(save(home, stranger, "{}", "none").statusCode()).isEqualTo(404);
        assertThat(call("GET", data(home), null, null).status()).isEqualTo(401);
        assertThat(call("GET", "/api/households/" + home + "/members", stranger, null).status()).isEqualTo(404);
        assertThat(call("POST", "/api/households/" + home + "/invites", stranger, null).status()).isEqualTo(404);
    }

    @Test
    void anInviteAddsOnePersonAndTheOwnerCanRemoveThem() throws Exception {
        String owner = signUp(newEmail(), "Pat");
        String spouse = signUp(newEmail(), "Jordan");
        String home = call("POST", "/api/households", owner, Map.of("name", "The Twins")).text("id");
        save(home, owner, PAYLOAD, "none");

        String link = call("POST", "/api/households/" + home + "/invites", owner, null).text("link");
        String token = link.substring(link.indexOf("invite=") + 7);
        Reply preview = call("POST", "/api/invites/preview", null, Map.of("token", token));
        assertThat(preview.text("householdName")).isEqualTo("The Twins");
        assertThat(preview.text("invitedBy")).isEqualTo("Pat");

        Reply joined = call("POST", "/api/invites/accept", spouse, Map.of("token", token));
        assertThat(joined.text("role")).isEqualTo("MEMBER");
        assertThat(call("GET", data(home), spouse, null).raw().body()).isEqualTo(PAYLOAD);
        assertThat(call("GET", "/api/households/" + home + "/members", owner, null).body().size()).isEqualTo(2);

        String third = signUp(newEmail(), "Riley");
        assertThat(call("POST", "/api/invites/accept", third, Map.of("token", token)).status())
            .as("an invite works once").isEqualTo(410);

        String spouseId = call("GET", "/api/auth/me", spouse, null).text("id");
        String ownerId = call("GET", "/api/auth/me", owner, null).text("id");
        assertThat(call("DELETE", "/api/households/" + home + "/members/" + ownerId, spouse, null).status())
            .as("a member can't remove the owner").isEqualTo(403);
        assertThat(call("DELETE", "/api/households/" + home + "/members/" + spouseId, owner, null).status()).isEqualTo(200);
        assertThat(call("GET", data(home), spouse, null).status()).isEqualTo(404);
        assertThat(call("DELETE", "/api/households/" + home + "/members/" + ownerId, owner, null).status())
            .as("the last person can't leave").isEqualTo(409);
    }

    @Test
    void someoneCanBeInSeveralHouseholdsEachWithItsOwnLedger() throws Exception {
        String me = signUp(newEmail(), "Pat");
        String ours = call("POST", "/api/households", me, Map.of("name", "Ours")).text("id");
        String kids = call("POST", "/api/households", me, Map.of("name", "Kids")).text("id");
        save(ours, me, PAYLOAD, "none");
        assertThat(call("GET", data(kids), me, null).status()).isEqualTo(204);
        assertThat(call("GET", "/api/households", me, null).body().size()).isEqualTo(2);
    }

    @Test
    void theOldBudgetMovesIntoAHouseholdOnceWithTheOldCode() throws Exception {
        AppDataEntity old = new AppDataEntity();
        old.setHouseholdId(HouseholdService.OLD_BUDGET_ID);
        old.setData(PAYLOAD);
        old.setRevision("rev-old");
        ledgers.save(old);
        try {
            String me = signUp(newEmail(), "Pat");
            assertThat(call("GET", "/api/auth/me", me, null).body().path("oldBudgetWaiting").asBoolean()).isTrue();
            assertThat(call("POST", "/api/households/claim-old", me, Map.of("code", "wrong", "name", "Home")).status()).isEqualTo(403);

            Reply claimed = call("POST", "/api/households/claim-old", me, Map.of("code", "old-household-code", "name", "Home"));
            assertThat(claimed.status()).isEqualTo(200);
            assertThat(claimed.body().path("fromOldBudget").asBoolean()).isTrue();
            Reply ledger = call("GET", data(claimed.text("id")), me, null);
            assertThat(ledger.raw().body()).isEqualTo(PAYLOAD);
            assertThat(ledger.raw().headers().firstValue("X-Budget-Revision")).contains("rev-old");

            String someoneElse = signUp(newEmail(), "Sam");
            assertThat(call("POST", "/api/households/claim-old", someoneElse, Map.of("code", "old-household-code", "name", "Mine")).status())
                .as("only once").isEqualTo(404);
        } finally {
            ledgers.findByHouseholdId(HouseholdService.OLD_BUDGET_ID).ifPresent(ledgers::delete);
        }
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    private static String newEmail() { return "person-" + UUID.randomUUID() + "@example.com"; }

    private static String data(String household) { return "/api/households/" + household + "/data"; }

    /** Creates and confirms an account; returns its session. */
    private String signUp(String email, String name) throws Exception {
        String link = call("POST", "/api/auth/signup", null, Map.of("email", email, "password", PASSWORD, "name", name)).text("devLink");
        return call("POST", "/api/auth/confirm", null, Map.of("token", link.substring(link.indexOf('=') + 1))).text("session");
    }

    private String signIn(String email) throws Exception {
        return call("POST", "/api/auth/signin", null, Map.of("email", email, "password", PASSWORD)).text("session");
    }

    private void fakeGoogle(String subject, String email, boolean verified) {
        google.useDecoder(token -> Jwt.withTokenValue(token).header("alg", "RS256").subject(subject)
            .claim("email", email).claim("email_verified", verified).claim("name", "Google Person").build());
    }

    private HttpResponse<String> save(String household, String session, String body, String revision) throws Exception {
        HttpRequest request = base(data(household), session).header("X-Budget-Revision", revision)
            .header("Content-Type", "application/json").PUT(HttpRequest.BodyPublishers.ofString(body)).build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private Reply call(String method, String path, String session, Object body) throws Exception {
        HttpRequest.BodyPublisher publisher = body == null ? HttpRequest.BodyPublishers.noBody()
            : HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body));
        HttpRequest request = base(path, session).header("Content-Type", "application/json").method(method, publisher).build();
        HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
        JsonNode parsed;
        try { parsed = response.body().isBlank() ? json.createObjectNode() : json.readTree(response.body()); }
        catch (Exception e) { parsed = json.createObjectNode(); }
        return new Reply(response.statusCode(), parsed, response);
    }

    private HttpRequest.Builder base(String path, String session) {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header("X-Forwarded-For", address);
        if (session != null) b.header("Authorization", "Bearer " + session);
        return b;
    }
}
