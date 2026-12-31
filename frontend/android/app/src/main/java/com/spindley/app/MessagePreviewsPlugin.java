package com.spindley.app;

import android.app.NotificationManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

@CapacitorPlugin(name = "MessagePreviews")
public class MessagePreviewsPlugin extends Plugin {
    private NotificationManager notifications() {
        return getContext().getSystemService(NotificationManager.class);
    }

    /** Replaces the stored keys, and removes the notifications of rooms without unread messages. */
    @PluginMethod
    public void sync(PluginCall call) {
        try {
            JSArray rooms = call.getArray("rooms");
            JSONObject stored = new JSONObject();
            for (int i = 0; i < rooms.length(); i++) {
                JSONObject room = rooms.getJSONObject(i);
                String route = room.getString("route");
                stored.put(route, new JSONObject().put("name", room.getString("name"))
                    .put("seal", room.getString("seal")).put("key", room.opt("key")));
                if (room.optInt("unread") == 0) notifications().cancel(route, 0);
            }
            Previews.save(getContext(), stored);
            call.resolve();
        } catch (Exception error) {
            call.reject("Cannot store message previews", error);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        Previews.clear(getContext());
        Photos.clear(getContext());
        notifications().cancelAll();
        call.resolve();
    }
}
