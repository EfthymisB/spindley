package com.spindley.app;

import android.content.Context;
import android.webkit.CookieManager;
import com.getcapacitor.CapConfig;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Requests while the app is closed, with the session that the app is signed in with. */
final class Server {
    private Server() {}

    /** The caller disconnects it. */
    static HttpURLConnection open(Context context, String path) throws IOException {
        CapConfig config = CapConfig.loadDefault(context);
        String origin = config.getAndroidScheme() + "://" + config.getHostname();
        HttpURLConnection request = (HttpURLConnection) new URL(origin + path).openConnection();
        request.setConnectTimeout(4000);
        request.setReadTimeout(4000);
        request.setInstanceFollowRedirects(false);
        request.setRequestProperty("Origin", origin);
        request.setRequestProperty("X-Chat-Request", "1");
        request.setRequestProperty("Cookie", CookieManager.getInstance().getCookie(origin));
        return request;
    }

    static void post(Context context, String path, String json) throws IOException {
        HttpURLConnection request = open(context, path);
        try {
            request.setRequestMethod("POST");
            if (json != null) {
                request.setRequestProperty("Content-Type", "application/json");
                request.setDoOutput(true);
                try (OutputStream body = request.getOutputStream()) {
                    body.write(json.getBytes(StandardCharsets.UTF_8));
                }
            }
            if (request.getResponseCode() != 200) throw new IOException("HTTP " + request.getResponseCode());
        } finally {
            request.disconnect();
        }
    }
}
