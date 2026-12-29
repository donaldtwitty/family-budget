package com.familybudget.bank;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

/**
 * Encrypts bank keys before they are stored (AES-256-GCM), so a copy of the database or a
 * backup is not enough to reach anyone's bank data. Each value is tied to its own connection.
 */
class TokenCipher {

    private static final int IV_BYTES = 12;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final SecretKeySpec key;

    /** @param base64Key 32 random bytes in Base64: openssl rand -base64 32 */
    TokenCipher(String base64Key) {
        byte[] bytes = Base64.getDecoder().decode(base64Key.trim());
        if (bytes.length != 32) throw new IllegalArgumentException("BANK_DATA_KEY must be 32 bytes in Base64");
        this.key = new SecretKeySpec(bytes, "AES");
    }

    String encrypt(String text, String owner) {
        byte[] iv = new byte[IV_BYTES];
        RANDOM.nextBytes(iv);
        byte[] sealed = run(Cipher.ENCRYPT_MODE, iv, text.getBytes(StandardCharsets.UTF_8), owner);
        byte[] out = Arrays.copyOf(iv, IV_BYTES + sealed.length);
        System.arraycopy(sealed, 0, out, IV_BYTES, sealed.length);
        return Base64.getEncoder().encodeToString(out);
    }

    String decrypt(String stored, String owner) {
        byte[] all = Base64.getDecoder().decode(stored);
        return new String(run(Cipher.DECRYPT_MODE, Arrays.copyOf(all, IV_BYTES),
            Arrays.copyOfRange(all, IV_BYTES, all.length), owner), StandardCharsets.UTF_8);
    }

    private byte[] run(int mode, byte[] iv, byte[] input, String owner) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(owner.getBytes(StandardCharsets.UTF_8));
            return cipher.doFinal(input);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not read or write a stored bank key", e);
        }
    }
}
