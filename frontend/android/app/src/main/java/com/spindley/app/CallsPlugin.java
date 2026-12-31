package com.spindley.app;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Calls")
public class CallsPlugin extends Plugin {
    private static volatile CallsPlugin current;

    @Override
    public void load() {
        current = this;
        handleOnNewIntent(getActivity().getIntent());
    }

    /** Opened from a ringing notification. Kept until the web app listens. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        String call = intent == null ? null : intent.getStringExtra("call");
        if (call == null) return;
        Ringing.stop(getContext(), call);
        notifyListeners("opened", new JSObject().put("id", call).put("answer", intent.getBooleanExtra("answer", false)), true);
    }

    static void hangUp() {
        CallsPlugin plugin = current;
        if (plugin != null) plugin.notifyListeners("hangup", new JSObject());
    }

    @PluginMethod
    public void start(PluginCall call) {
        try {
            getContext().startService(new Intent(getContext(), CallService.class));
            call.resolve();
        } catch (IllegalStateException error) { // The app is already in the background
            call.reject("Cannot keep the call in the background", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), CallService.class));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (current == this) current = null;
        getContext().stopService(new Intent(getContext(), CallService.class));
    }
}
