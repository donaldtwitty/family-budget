package com.familybudget.config;

import jakarta.servlet.http.HttpServletRequest;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Counts failures (wrong passwords, codes, or too many emails asked for) per key, such as a
 * visitor's address or an email address, and shuts that key out for a while after too many,
 * so passwords and codes can't be found by trying one guess after another.
 * While shut out, even the right answer is refused.
 */
public class FailedAttempts {

    static final int      MAX_FAILURES = 10;
    static final Duration WINDOW       = Duration.ofMinutes(15);
    private static final int MAX_TRACKED = 10_000;

    private record Entry(int failures, Instant since) {}

    private final Map<String, Entry> byVisitor = new ConcurrentHashMap<>();
    private final Clock clock;
    private final int maxFailures;

    public FailedAttempts() { this(MAX_FAILURES); }

    /** @param maxFailures how many failures in WINDOW shut a visitor out */
    public FailedAttempts(int maxFailures) { this(Clock.systemUTC(), maxFailures); }

    FailedAttempts(Clock clock) { this(clock, MAX_FAILURES); }

    FailedAttempts(Clock clock, int maxFailures) { this.clock = clock; this.maxFailures = maxFailures; }

    /** @return seconds until the visitor may try again, or 0 if not shut out */
    public long secondsShutOut(String key) {
        Entry e = current(key);
        if (e == null || e.failures() < maxFailures) return 0;
        return Math.max(1, Duration.between(clock.instant(), e.since().plus(WINDOW)).toSeconds());
    }

    public void recordFailure(String visitor) {
        if (byVisitor.size() > MAX_TRACKED) forgetExpired();
        Instant now = clock.instant();
        byVisitor.compute(visitor, (k, e) -> e == null || expired(e, now) ? new Entry(1, now) : new Entry(e.failures() + 1, e.since()));
    }

    public void recordSuccess(String visitor) { byVisitor.remove(visitor); }

    private Entry current(String visitor) {
        Entry e = byVisitor.get(visitor);
        if (e != null && expired(e, clock.instant())) { byVisitor.remove(visitor, e); return null; }
        return e;
    }

    private boolean expired(Entry e, Instant now) { return !now.isBefore(e.since().plus(WINDOW)); }

    private void forgetExpired() {
        Instant now = clock.instant();
        byVisitor.values().removeIf(e -> expired(e, now));
    }

    /**
     * The visitor's address. Behind Railway's proxy every request arrives from the proxy, so the
     * address the proxy appended last to X-Forwarded-For is used. Earlier entries can be faked.
     */
    public static String visitorOf(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) {
            String[] hops = forwarded.split(",");
            return hops[hops.length - 1].trim();
        }
        return request.getRemoteAddr();
    }
}
