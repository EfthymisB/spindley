package com.spindley.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;

/** Downloads the new version of the app from its own server and hands it to Android. */
@CapacitorPlugin(name = "AppUpdate")
public class UpdatePlugin extends Plugin {
    private static UpdatePlugin current;
    private PluginCall waiting;

    @Override
    public void load() {
        current = this;
    }

    /** Only returns when it did not work. Otherwise Android ends the app to replace it. */
    @PluginMethod
    public void install(PluginCall call) {
        if (waiting != null) {
            call.reject("An update is running");
            return;
        }
        waiting = call;
        new Thread(() -> {
            try {
                download();
            } catch (Exception error) {
                fail("Cannot download the new version", null);
            }
        }).start();
    }

    private void download() throws IOException {
        Context context = getContext();
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId());

        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        // Android refuses any other app, and one that is signed with another key
        params.setAppPackageName(context.getPackageName());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        HttpURLConnection request = Server.open(context, "/android/spindley.apk");
        try (PackageInstaller.Session session = installer.openSession(id)) {
            request.setReadTimeout(30000);
            request.setRequestProperty("Accept-Encoding", "identity"); // Or its size is not known
            if (request.getResponseCode() != 200) throw new IOException("HTTP " + request.getResponseCode());
            long size = request.getContentLengthLong();
            try (InputStream in = request.getInputStream(); OutputStream out = session.openWrite("spindley", 0, size)) {
                byte[] part = new byte[65536];
                long done = 0;
                int percent = 0;
                for (int read; (read = in.read(part)) > 0; ) {
                    out.write(part, 0, read);
                    done += read;
                    if (size <= 0 || done * 100 / size == percent) continue;
                    percent = (int) (done * 100 / size);
                    notifyListeners("progress", new JSObject().put("percent", percent));
                }
                session.fsync(out);
            }
            // Android fills in the result, so it has to be able to change the intent
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            session.commit(PendingIntent.getBroadcast(context, id, new Intent(context, Updates.class), flags).getIntentSender());
        } catch (IOException | RuntimeException error) {
            installer.abandonSession(id);
            throw error;
        } finally {
            request.disconnect();
        }
    }

    private void fail(String message, String code) {
        PluginCall call = waiting;
        waiting = null;
        if (call != null) call.reject(message, code);
    }

    static void onStatus(Intent result) {
        if (current == null) return;
        int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Android asks. In this task, so the question is still there when someone leaves the app and returns
            Activity activity = current.getActivity();
            activity.startActivity(result.getParcelableExtra(Intent.EXTRA_INTENT));
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            current.fail("Android did not install the new version",
                status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : null);
        }
    }
}
