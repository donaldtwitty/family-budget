package com.familybudget.auth;

import com.familybudget.config.FailedAttempts;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Sign-up, sign-in and account endpoints under /api/auth.
 * Everything here is open except /me, /password and the sign-out calls, which need a session.
 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    public record SignUpRequest(String email, String password, String name) {}
    public record SignInRequest(String email, String password) {}
    public record EmailRequest(String email) {}
    public record LinkRequest(String token) {}
    public record ResetRequest(String token, String password) {}
    public record GoogleRequest(String credential) {}
    public record NameRequest(String name) {}
    public record PasswordRequest(String current, String password) {}

    private final AuthService auth;
    private final HouseholdService households;
    private final GoogleSignIn google;
    private final Mailer mailer;
    private final boolean prod;

    public AuthController(AuthService auth, HouseholdService households, GoogleSignIn google, Mailer mailer, Environment env) {
        this.auth = auth;
        this.households = households;
        this.google = google;
        this.mailer = mailer;
        this.prod = env.acceptsProfiles(Profiles.of("prod"));
    }

    /** What the sign-in screen needs to know before anyone signs in. */
    @GetMapping("/config")
    public Map<String, Object> config() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("googleClientId", google.enabled() ? google.clientId() : null);
        out.put("emailsInLog", mailer.logOnly());
        return out;
    }

    @PostMapping("/signup")
    public Map<String, Object> signUp(@RequestBody SignUpRequest req, HttpServletRequest http) {
        return checkEmail(auth.signUp(req.email(), req.password(), req.name(), FailedAttempts.visitorOf(http)));
    }

    @PostMapping("/resend")
    public Map<String, Object> resend(@RequestBody EmailRequest req, HttpServletRequest http) {
        return checkEmail(auth.resendConfirmation(req.email(), FailedAttempts.visitorOf(http)));
    }

    @PostMapping("/confirm")
    public Map<String, Object> confirm(@RequestBody LinkRequest req, HttpServletRequest http) {
        return signedIn(auth.confirmEmail(req.token(), FailedAttempts.visitorOf(http)));
    }

    @PostMapping("/signin")
    public Map<String, Object> signIn(@RequestBody SignInRequest req, HttpServletRequest http) {
        return signedIn(auth.signIn(req.email(), req.password(), FailedAttempts.visitorOf(http)));
    }

    @PostMapping("/google")
    public Map<String, Object> google(@RequestBody GoogleRequest req) {
        return signedIn(auth.signInWithGoogle(req.credential()));
    }

    @PostMapping("/forgot")
    public Map<String, Object> forgot(@RequestBody EmailRequest req, HttpServletRequest http) {
        return checkEmail(auth.forgotPassword(req.email(), FailedAttempts.visitorOf(http)));
    }

    @PostMapping("/reset")
    public Map<String, Object> reset(@RequestBody ResetRequest req, HttpServletRequest http) {
        return signedIn(auth.resetPassword(req.token(), req.password(), FailedAttempts.visitorOf(http)));
    }

    // ── Needs a session ────────────────────────────────────────────────────────

    @GetMapping("/me")
    public Map<String, Object> me(@AuthenticationPrincipal AuthUser who) {
        Map<String, Object> out = account(auth.account(who.userId()));
        out.put("households", households.listFor(who.userId()));
        out.put("oldBudgetWaiting", households.oldBudgetWaiting());
        return out;
    }

    @PutMapping("/me")
    public Map<String, Object> rename(@AuthenticationPrincipal AuthUser who, @RequestBody NameRequest req) {
        return account(auth.rename(who.userId(), req.name()));
    }

    @PostMapping("/password")
    public Map<String, Object> password(@AuthenticationPrincipal AuthUser who, @RequestBody PasswordRequest req) {
        auth.changePassword(who, req.current(), req.password());
        return Map.of("status", "changed");
    }

    @PostMapping("/signout")
    public Map<String, Object> signOut(@AuthenticationPrincipal AuthUser who) {
        auth.signOut(who);
        return Map.of("status", "signed-out");
    }

    @PostMapping("/signout-others")
    public Map<String, Object> signOutOthers(@AuthenticationPrincipal AuthUser who) {
        auth.signOutOthers(who);
        return Map.of("status", "signed-out");
    }

    // ── Replies ────────────────────────────────────────────────────────────────

    /**
     * "Check your email". When emails only go to the server log and this isn't production,
     * the link is included too, so the app can be tried locally without an email service.
     */
    private Map<String, Object> checkEmail(String link) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("status", "check-email");
        if (link != null && !prod) out.put("devLink", link);
        return out;
    }

    private static Map<String, Object> signedIn(AuthService.SignedIn s) {
        Map<String, Object> out = account(s.user());
        out.put("session", s.sessionToken());
        return out;
    }

    private static Map<String, Object> account(UserAccount u) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", u.getId());
        out.put("email", u.getEmail());
        out.put("name", u.getName());
        out.put("hasPassword", u.getPasswordHash() != null);
        out.put("google", u.getGoogleSubject() != null);
        return out;
    }
}
