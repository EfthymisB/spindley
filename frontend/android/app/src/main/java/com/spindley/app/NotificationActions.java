package com.spindley.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.widget.Toast;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import org.json.JSONObject;

/** Reply, Mark as read and Mute in the notification of a message. They work without opening the app. */
public class NotificationActions extends BroadcastReceiver {
    /** preview is what the server sealed. canReply: its text opened with the stored key, so key_version is of that key. */
    static void add(Context context, NotificationCompat.Builder builder, String route, JSONObject preview, boolean canReply) {
        Bundle extras = new Bundle();
        extras.putLong("message_id", preview.optLong("id"));
        builder.addExtras(extras);
        Intent intent = new Intent(context, NotificationActions.class)
            .putExtra("route", route)
            .putExtra("message_id", preview.optLong("id"))
            .putExtra("key_version", preview.optString("key_version"));
        if (!preview.isNull("thread")) intent.putExtra("thread_id", preview.optLong("thread"));
        if (canReply) {
            // Android adds the text to the intent
            int mutable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
            builder.addAction(new NotificationCompat.Action.Builder(0, "Reply", pending(context, intent, "reply", mutable))
                .addRemoteInput(new RemoteInput.Builder("text").setLabel("Reply").build())
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                .setShowsUserInterface(false)
                .setAuthenticationRequired(true) // Nobody else writes from the lock screen
                .build());
        }
        builder.addAction(new NotificationCompat.Action.Builder(0, "Mark as read", pending(context, intent, "read", PendingIntent.FLAG_IMMUTABLE))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build());
        builder.addAction(new NotificationCompat.Action.Builder(0, "Mute", pending(context, intent, "mute", PendingIntent.FLAG_IMMUTABLE))
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MUTE)
            .setShowsUserInterface(false)
            .build());
    }

    private static PendingIntent pending(Context context, Intent intent, String action, int flag) {
        return PendingIntent.getBroadcast(context, intent.getStringExtra("route").hashCode(),
            new Intent(intent).setAction(action), PendingIntent.FLAG_UPDATE_CURRENT | flag);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        Bundle input = RemoteInput.getResultsFromIntent(intent);
        String text = input == null ? "" : String.valueOf(input.getCharSequence("text", "")).trim();
        PendingResult pending = goAsync();
        new Thread(() -> {
            boolean done = false;
            try {
                send(context, intent, text);
                done = true;
            } catch (Exception error) {
                Log.w("Spindley", "Notification action failed: " + error.getClass().getSimpleName());
            }
            try {
                update(context, intent, text, done);
            } finally {
                pending.finish();
            }
        }).start();
    }

    private static void send(Context context, Intent intent, String text) throws Exception {
        String action = intent.getAction();
        JSONObject room = Previews.load(context).getJSONObject(intent.getStringExtra("route"));
        JSONObject body = new JSONObject().put("room", room.getString("name")).put("message_id", intent.getLongExtra("message_id", 0));
        if ("reply".equals(action)) {
            if (text.isEmpty()) throw new IllegalArgumentException("Nothing to send");
            body.put("content", Previews.sealText(room.getString("key"), text)).put("key_version", intent.getStringExtra("key_version"));
            if (intent.hasExtra("thread_id")) body.put("thread_id", intent.getLongExtra("thread_id", 0));
        }
        Server.post(context, "/api/push/" + action, body.toString());
    }

    private static void update(Context context, Intent intent, String text, boolean done) {
        boolean reply = "reply".equals(intent.getAction());
        if (!done && !reply) {
            new Handler(Looper.getMainLooper()).post(() ->
                Toast.makeText(context, "Could not reach Spindley. Please try again.", Toast.LENGTH_LONG).show());
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String route = intent.getStringExtra("route");
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            Notification shown = item.getNotification();
            // A newer message may have taken its place
            if (!route.equals(item.getTag()) || shown.extras.getLong("message_id") != intent.getLongExtra("message_id", 0)) continue;
            if (!reply) {
                manager.cancel(route, 0);
                continue;
            }
            // Android waits for an update after a reply, and ignores a cancellation until then
            NotificationCompat.MessagingStyle style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(shown);
            if (style == null) continue;
            style.addMessage(done ? text : "Not sent. Open the chat to try again: " + text, System.currentTimeMillis(), (Person) null);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, shown).setStyle(style).setOnlyAlertOnce(true);
            if (done) builder.setTimeoutAfter(1500);
            manager.notify(route, 0, builder.build());
        }
    }
}
