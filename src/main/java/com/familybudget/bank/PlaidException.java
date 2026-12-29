package com.familybudget.bank;

/** Plaid refused a call or couldn't be reached. Holds only Plaid's error code, never request details. */
class PlaidException extends RuntimeException {
    private final String code;

    PlaidException(String code) {
        super("Plaid: " + code);
        this.code = code;
    }

    String code() { return code; }
}
