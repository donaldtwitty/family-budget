package com.familybudget.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FailedAttemptsTest {

    /** A clock the test can move forward. */
    static class TestClock extends Clock {
        Instant now = Instant.parse("2026-12-17T12:00:00Z");
        @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(java.time.ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    @Test
    void shutsOutAfterTenWrongCodesForFifteenMinutes() {
        TestClock clock = new TestClock();
        FailedAttempts attempts = new FailedAttempts(clock);
        for (int i = 0; i < 9; i++) attempts.recordFailure("1.1.1.1");
        assertEquals(0, attempts.secondsShutOut("1.1.1.1"));
        attempts.recordFailure("1.1.1.1");
        assertTrue(attempts.secondsShutOut("1.1.1.1") > 14 * 60);
        assertEquals(0, attempts.secondsShutOut("2.2.2.2"), "other visitors are not affected");
        clock.now = clock.now.plus(Duration.ofMinutes(15));
        assertEquals(0, attempts.secondsShutOut("1.1.1.1"));
    }

    @Test
    void theRightCodeClearsEarlierMistakes() {
        FailedAttempts attempts = new FailedAttempts(new TestClock());
        for (int i = 0; i < 9; i++) attempts.recordFailure("1.1.1.1");
        attempts.recordSuccess("1.1.1.1");
        for (int i = 0; i < 9; i++) attempts.recordFailure("1.1.1.1");
        assertEquals(0, attempts.secondsShutOut("1.1.1.1"));
    }

    @Test
    void usesTheAddressTheProxyAddedLast() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.0.0.1");
        assertEquals("10.0.0.1", FailedAttempts.visitorOf(request));
        request.addHeader("X-Forwarded-For", "6.6.6.6, 203.0.113.9");
        assertEquals("203.0.113.9", FailedAttempts.visitorOf(request), "the first entry can be faked by the sender");
    }
}
