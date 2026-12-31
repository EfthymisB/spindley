package com.spindley.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
import org.json.JSONObject;

/** Google delivers previews sealed. This opens them on the device, also while the app is closed. */
public class PushService extends MessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String call = data.get("call");
        if (call != null) {
            if (data.get("over") != null) Ringing.stop(this, call);
            else if (!MainActivity.visible) Ringing.show(this, data);
        } else if (data.get("route") == null || data.get("preview") == null) super.onMessageReceived(message);
        else if (!MainActivity.visible) show(this, data);
    }

    static void show(Context context, Map<String, String> data) {
        String route = data.get("route");
        String title = "Spindley";
        String text = "New message";
        int unread = 0;
        // Every step that fails, such as a room key that changed since the app was open, leaves the general text
        try {
            JSONObject room = Previews.load(context).getJSONObject(route);
            JSONObject preview = new JSONObject(Previews.openText(room.getString("seal"), data.get("preview"), route));
            title = preview.getString("sender") + (preview.isNull("room") ? "" : " · " + preview.getString("room"));
            unread = preview.getInt("unread");
            text = preview.optString("text", describe(preview.optString("type")));
            if (!preview.isNull("content")) text = Previews.openText(room.getString("key"), preview.getString("content"), null);
        } catch (Exception error) {
            Log.w("Spindley", "Preview not available: " + error.getClass().getSimpleName());
        }
        Intent open = new Intent(context, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("google.message_id", route) // How the push plugin recognises a tapped notification
            .putExtra("route", route);
        NotificationCompat.Builder general = builder(context, data).setContentTitle("Spindley").setContentText("New message");
        Notification notification = builder(context, data)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setNumber(unread)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(general.build())
            .setContentIntent(PendingIntent.getActivity(context, route.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE))
            .build();
        context.getSystemService(NotificationManager.class).notify(route, 0, notification);
    }

    private static NotificationCompat.Builder builder(Context context, Map<String, String> data) {
        return new NotificationCompat.Builder(context, "messages_quiet".equals(data.get("channel")) ? "messages_quiet" : "messages")
            .setSmallIcon(R.drawable.spindley);
    }

    private static String describe(String type) {
        switch (type) {
            case "image": return "Photo";
            case "gif": return "GIF";
            case "video": return "Video";
            case "document": return "File";
            case "voice_memo": return "Voice memo";
            case "poll": return "Poll";
            default: return "New message";
        }
    }
}
