package com.familybudget.auth;

import com.familybudget.config.FailedAttempts;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Accounts and sign-in: creating an account, confirming the email, signing in with a password
 * or Google, resetting a forgotten password, and the sessions that keep a phone signed in.
 *
 * Answers never reveal whether an email has an account (except to someone who has just proved
 * they know its password), so the app can't be used to find out who uses it.
 */
@Service
@Transactional
public class AuthService {

    public static final Duration SESSION_IDLE   = Duration.ofDays(90);
    public static final Duration SESSION_MAX    = Duration.ofDays(365);
    static final Duration VERIFY_LIFETIME       = Duration.ofDays(2);
    static final Duration RESET_LIFETIME        = Duration.ofHours(1);
    static final int MIN_PASSWORD = 10;
    static final int MAX_PASSWORD = 128;

    private static final Pattern EMAIL = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");

    /** What the app gets back from a successful sign-in. */
    public record SignedIn(String sessionToken, UserAccount user) {}

    private final UserRepository users;
    private final TokenRepository tokens;
    private final Mailer mailer;
    private final GoogleSignIn google;
    private final String appUrl;
    private final Clock clock;
    private final BCryptPasswordEncoder passwords = new BCryptPasswordEncoder(12);
    /** Compared against when an email has no account, so a wrong email takes as long as a wrong password. */
    private final String dummyHash = passwords.encode("not-a-real-password");

    private final FailedAttempts loginFailuresByAddress = new FailedAttempts(20);
    private final FailedAttempts loginFailuresByEmail   = new FailedAttempts(10);
    private final FailedAttempts emailsByAddress        = new FailedAttempts(10);
    private final FailedAttempts linkFailuresByAddress  = new FailedAttempts(20);

    @Autowired
    public AuthService(UserRepository users, TokenRepository tokens, Mailer mailer, GoogleSignIn google,
                       @Value("${app.url:http://localhost:8082}") String appUrl) {
        this(users, tokens, mailer, google, appUrl, Clock.systemUTC());
    }

    AuthService(UserRepository users, TokenRepository tokens, Mailer mailer, GoogleSignIn google, String appUrl, Clock clock) {
        this.users = users;
        this.tokens = tokens;
        this.mailer = mailer;
        this.google = google;
        this.appUrl = appUrl.replaceAll("/+$", "");
        this.clock = clock;
    }

    // ── Create an account ──────────────────────────────────────────────────────

    /**
     * Starts an account and emails a link to confirm the address. If the email already has an
     * account, that person gets an email saying so instead, and the answer here is the same.
     * @return the confirmation link when emails only go to the log (for local testing), else null
     */
    public String signUp(String rawEmail, String password, String rawName, String address) {
        String email = normalEmail(rawEmail);
        String name  = cleanName(rawName);
        checkPassword(password);
        limitEmails(address);

        UserAccount existing = users.findByEmail(email).orElse(null);
        if (existing != null) {
            if (!existing.isEmailVerified()) return sendVerifyLink(existing);
            mailer.send(email, "You already have a Family Budget account",
                "Someone (hopefully you) tried to create a Family Budget account with this email, but it already has one.\n\n"
                + "To sign in, open " + appUrl + "\nIf you forgot your password, use \"Forgot password?\" on the sign-in screen.");
            return null;
        }
        UserAccount user = new UserAccount();
        user.setEmail(email);
        user.setName(name);
        user.setPasswordHash(passwords.encode(password));
        users.save(user);
        return sendVerifyLink(user);
    }

    /** Sends a fresh confirmation link if the email has an unconfirmed account. Same answer either way. */
    public String resendConfirmation(String rawEmail, String address) {
        limitEmails(address);
        return users.findByEmail(normalEmail(rawEmail))
            .filter(u -> !u.isEmailVerified())
            .map(this::sendVerifyLink)
            .orElse(null);
    }

    /** Confirms the email from the link and signs that phone in. */
    public SignedIn confirmEmail(String secret, String address) {
        SecureToken token = useLink(secret, SecureToken.Purpose.VERIFY, address);
        UserAccount user = users.findById(token.getUserId()).orElseThrow(ApiException::notFound);
        user.setEmailVerified(true);
        return new SignedIn(startSession(user), user);
    }

    // ── Sign in ────────────────────────────────────────────────────────────────

    public SignedIn signIn(String rawEmail, String password, String address) {
        String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.ROOT);
        shutOutCheck(loginFailuresByAddress, address);
        shutOutCheck(loginFailuresByEmail, email);

        UserAccount user = users.findByEmail(email).orElse(null);
        String hash = user == null || user.getPasswordHash() == null ? dummyHash : user.getPasswordHash();
        boolean matches = password != null && passwords.matches(password, hash) && hash != dummyHash;
        if (!matches) {
            loginFailuresByAddress.recordFailure(address);
            loginFailuresByEmail.recordFailure(email);
            throw new ApiException(HttpStatus.UNAUTHORIZED, "wrong-password",
                "That email or password is wrong. If you use Google to sign in, use the Google button.");
        }
        loginFailuresByEmail.recordSuccess(email);
        if (!user.isEmailVerified()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "unconfirmed",
                "Please confirm your email first. Check your inbox for the link, or send a new one.");
        }
        return new SignedIn(startSession(user), user);
    }

    /** Signs in with Google, creating the account the first time. */
    public SignedIn signInWithGoogle(String idToken) {
        GoogleSignIn.GoogleProfile profile = google.verify(idToken);
        UserAccount user = users.findByGoogleSubject(profile.subject()).orElse(null);
        if (user == null) {
            String email = profile.email().trim().toLowerCase(Locale.ROOT);
            user = users.findByEmail(email).orElse(null);
            if (user == null) {
                user = new UserAccount();
                user.setEmail(email);
                user.setName(profile.name().isBlank() ? email.substring(0, email.indexOf('@')) : cleanName(profile.name()));
            } else if (!user.isEmailVerified()) {
                // Someone started an account with this email but never confirmed it. Google has just proved
                // who owns the address, so that unconfirmed password goes: it may not be theirs.
                user.setPasswordHash(null);
                tokens.finishAll(user.getId(), SecureToken.Purpose.SESSION, clock.instant());
            }
            user.setGoogleSubject(profile.subject());
            user.setEmailVerified(true);
            users.save(user);
        }
        return new SignedIn(startSession(user), user);
    }

    // ── Forgotten password ─────────────────────────────────────────────────────

    /** Emails a reset link if the email has an account. Same answer either way. */
    public String forgotPassword(String rawEmail, String address) {
        limitEmails(address);
        UserAccount user = users.findByEmail(normalEmail(rawEmail)).orElse(null);
        if (user == null) return null;
        tokens.finishAll(user.getId(), SecureToken.Purpose.RESET, clock.instant());
        String link = appUrl + "/?reset=" + issue(SecureToken.Purpose.RESET, user.getId(), null, RESET_LIFETIME);
        mailer.send(user.getEmail(), "Reset your Family Budget password",
            "To choose a new password, open this link within an hour:\n\n" + link
            + "\n\nIf you didn't ask for this, you can ignore this email. Your password hasn't changed.");
        return mailer.logOnly() ? link : null;
    }

    /** Sets a new password from a reset link, signs out every other phone, and signs this one in. */
    public SignedIn resetPassword(String secret, String newPassword, String address) {
        checkPassword(newPassword);
        SecureToken token = useLink(secret, SecureToken.Purpose.RESET, address);
        UserAccount user = users.findById(token.getUserId()).orElseThrow(ApiException::notFound);
        user.setPasswordHash(passwords.encode(newPassword));
        user.setEmailVerified(true); // they opened a link sent to that address
        tokens.finishAll(user.getId(), SecureToken.Purpose.SESSION, clock.instant());
        return new SignedIn(startSession(user), user);
    }

    // ── Signed-in account ──────────────────────────────────────────────────────

    public UserAccount account(String userId) {
        return users.findById(userId).orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "signed-out", "Please sign in again."));
    }

    public UserAccount rename(String userId, String rawName) {
        UserAccount user = account(userId);
        user.setName(cleanName(rawName));
        return user;
    }

    /** Changes (or, for a Google-only account, adds) a password and signs out every other phone. */
    public void changePassword(AuthUser who, String current, String newPassword) {
        UserAccount user = account(who.userId());
        if (user.getPasswordHash() != null && (current == null || !passwords.matches(current, user.getPasswordHash()))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "wrong-password", "Your current password is wrong.");
        }
        checkPassword(newPassword);
        user.setPasswordHash(passwords.encode(newPassword));
        signOutOthers(who);
    }

    public void signOut(AuthUser who) {
        tokens.findById(who.sessionId()).ifPresent(t -> t.setUsedAt(clock.instant()));
    }

    /** Signs out every phone except this one. */
    public void signOutOthers(AuthUser who) {
        tokens.finishAll(who.userId(), SecureToken.Purpose.SESSION, clock.instant());
        tokens.findById(who.sessionId()).ifPresent(t -> t.setUsedAt(null));
    }

    // ── Sessions ───────────────────────────────────────────────────────────────

    /**
     * The person a session secret belongs to, or null if it's unknown, signed out or expired.
     * A session lasts 90 days from its last use, and at most a year.
     */
    public AuthUser resolveSession(String secret) {
        if (secret == null || secret.isBlank()) return null;
        SecureToken token = tokens.findByTokenHash(Secrets.hash(secret)).orElse(null);
        Instant now = clock.instant();
        if (token == null || token.getPurpose() != SecureToken.Purpose.SESSION || !token.isLive(now)) return null;
        if (Duration.between(token.getLastUsedAt(), now).compareTo(Duration.ofHours(12)) > 0) {
            token.setLastUsedAt(now);
            Instant max = token.getCreatedAt().plus(SESSION_MAX);
            Instant idle = now.plus(SESSION_IDLE);
            token.setExpiresAt(idle.isBefore(max) ? idle : max);
        }
        return new AuthUser(token.getUserId(), token.getId());
    }

    private String startSession(UserAccount user) {
        return issue(SecureToken.Purpose.SESSION, user.getId(), null, SESSION_IDLE);
    }

    // ── Shared helpers ─────────────────────────────────────────────────────────

    /** Stores the hash of a new secret and returns the secret itself (it is never stored). */
    String issue(SecureToken.Purpose purpose, String userId, String householdId, Duration lifetime) {
        String secret = Secrets.newSecret();
        SecureToken token = new SecureToken();
        token.setPurpose(purpose);
        token.setTokenHash(Secrets.hash(secret));
        token.setUserId(userId);
        token.setHouseholdId(householdId);
        Instant now = clock.instant();
        token.setCreatedAt(now);
        token.setLastUsedAt(now);
        token.setExpiresAt(now.plus(lifetime));
        tokens.save(token);
        return secret;
    }

    /** Finds a live link of the given kind and marks it used. Unknown links count as failures. */
    SecureToken useLink(String secret, SecureToken.Purpose purpose, String address) {
        SecureToken token = findLink(secret, purpose, address);
        token.setUsedAt(clock.instant());
        return token;
    }

    /** Finds a live link of the given kind without using it up. */
    SecureToken findLink(String secret, SecureToken.Purpose purpose, String address) {
        shutOutCheck(linkFailuresByAddress, address);
        SecureToken token = secret == null ? null : tokens.findByTokenHash(Secrets.hash(secret)).orElse(null);
        if (token == null || token.getPurpose() != purpose) {
            linkFailuresByAddress.recordFailure(address);
            throw new ApiException(HttpStatus.NOT_FOUND, "bad-link", "This link isn't valid. Ask for a new one.");
        }
        if (!token.isLive(clock.instant())) {
            throw new ApiException(HttpStatus.GONE, "old-link", "This link has expired or was already used. Ask for a new one.");
        }
        return token;
    }

    private String sendVerifyLink(UserAccount user) {
        tokens.finishAll(user.getId(), SecureToken.Purpose.VERIFY, clock.instant());
        String link = appUrl + "/?verify=" + issue(SecureToken.Purpose.VERIFY, user.getId(), null, VERIFY_LIFETIME);
        mailer.send(user.getEmail(), "Confirm your email for Family Budget",
            "Hi " + user.getName() + ",\n\nTo finish creating your Family Budget account, open this link:\n\n" + link
            + "\n\nThe link works for 2 days. If you didn't create an account, you can ignore this email.");
        return mailer.logOnly() ? link : null;
    }

    private void limitEmails(String address) {
        shutOutCheck(emailsByAddress, address);
        emailsByAddress.recordFailure(address); // every email sent counts toward the limit
    }

    private static void shutOutCheck(FailedAttempts attempts, String key) {
        long wait = attempts.secondsShutOut(key);
        if (wait > 0) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "slow-down",
                "Too many tries. Please wait " + Math.max(1, (wait + 59) / 60) + " minutes and try again.");
        }
    }

    static String normalEmail(String raw) {
        String email = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        if (email.length() > 254 || !EMAIL.matcher(email).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-email", "Please enter a valid email address.");
        }
        return email;
    }

    static String cleanName(String raw) {
        String name = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
        if (name.isEmpty() || name.length() > 80) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "bad-name", "Please enter your name (up to 80 characters).");
        }
        return name;
    }

    static void checkPassword(String password) {
        if (password == null || password.length() < MIN_PASSWORD || password.length() > MAX_PASSWORD) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "weak-password",
                "Please use a password of at least " + MIN_PASSWORD + " characters.");
        }
    }
}
