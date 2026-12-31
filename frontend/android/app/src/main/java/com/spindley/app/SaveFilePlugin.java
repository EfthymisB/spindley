package com.spindley.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/** Saves a decrypted file where the person chooses. A WebView cannot download by itself. */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {
    private OutputStream output;
    private Uri file;

    @PluginMethod
    public void create(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "created");
    }

    @ActivityCallback
    private void created(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri chosen = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        try {
            if (chosen != null) {
                file = chosen;
                output = getContext().getContentResolver().openOutputStream(chosen, "wt");
            }
            call.resolve(new JSObject().put("chosen", chosen != null));
        } catch (Exception error) {
            call.reject("Cannot save here", error);
        }
    }

    /** One part of the file. A large file does not fit through the bridge at once. */
    @PluginMethod
    public void write(PluginCall call) {
        try {
            output.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
            call.resolve();
        } catch (Exception error) {
            call.reject("Cannot save the file", error);
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        try {
            output.close();
            call.resolve();
        } catch (Exception error) {
            call.reject("Cannot save the file", error);
        }
    }

    /** Removes what an interrupted save left behind. */
    @PluginMethod
    public void cancel(PluginCall call) {
        try {
            if (output != null) output.close();
        } catch (IOException ignored) {}
        try {
            if (file != null) DocumentsContract.deleteDocument(getContext().getContentResolver(), file);
        } catch (Exception ignored) {}
        call.resolve();
    }
}
