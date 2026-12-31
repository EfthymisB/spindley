package com.spindley.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/** The keys that open message previews while the app is closed, sealed by a key that never leaves Android's Keystore. */
final class Previews {
    private static final String ALIAS = "message_previews";

    private Previews() {}

    /** AES-GCM with the 12 byte nonce in front, as crypto.js and push.py write it. */
    static byte[] open(Key key, String sealed, String context) throws GeneralSecurityException {
        byte[] bytes = Base64.getDecoder().decode(sealed);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, bytes, 0, 12));
        if (context != null) cipher.updateAAD(context.getBytes(StandardCharsets.UTF_8));
        return cipher.doFinal(bytes, 12, bytes.length - 12);
    }

    static String openText(String key, String sealed, String context) throws GeneralSecurityException {
        return new String(open(new SecretKeySpec(Base64.getDecoder().decode(key), "AES"), sealed, context), StandardCharsets.UTF_8);
    }

    /** The nonce in front, then the text. */
    private static String seal(Cipher cipher, String text) throws GeneralSecurityException {
        byte[] sealed = cipher.doFinal(text.getBytes(StandardCharsets.UTF_8));
        byte[] bytes = Arrays.copyOf(cipher.getIV(), 12 + sealed.length);
        System.arraycopy(sealed, 0, bytes, 12, sealed.length);
        return Base64.getEncoder().encodeToString(bytes);
    }

    /** Encrypts a message as encryptForGroup in crypto.js does. */
    static String sealText(String key, String text) throws GeneralSecurityException {
        byte[] nonce = new byte[12];
        new SecureRandom().nextBytes(nonce);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(Base64.getDecoder().decode(key), "AES"), new GCMParameterSpec(128, nonce));
        return seal(cipher, text);
    }

    private static SharedPreferences file(Context context) {
        return context.getSharedPreferences(ALIAS, Context.MODE_PRIVATE);
    }

    private static Key deviceKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        Key key = store.getKey(ALIAS, null);
        if (key != null) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    static void save(Context context, JSONObject rooms) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, deviceKey());
        file(context).edit().putString("rooms", seal(cipher, rooms.toString())).apply();
    }

    static JSONObject load(Context context) throws Exception {
        String sealed = file(context).getString("rooms", null);
        return sealed == null ? new JSONObject() : new JSONObject(new String(open(deviceKey(), sealed, null), StandardCharsets.UTF_8));
    }

    static void clear(Context context) {
        file(context).edit().clear().apply();
    }
}
