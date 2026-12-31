package com.spindley.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.util.Map;
import org.json.JSONObject;

/** Rings for a direct call while the app is not on the screen. Receives the Decline button. */
public class Ringing extends BroadcastReceiver {
    static final int SECONDS = 40; // RING_SECONDS on the server
    private static final int ID = 1; // Message notifications use 0
    private static volatile String over; // The end of a call can arrive before its start

    static void show(Context context, Map<String, String> data) {
        String call = data.get("call");
        if (!call.matches("[0-9a-f]{32}") || call.equals(over)) return;
        String name = "Spindley";
        try {
            JSONObject room = Previews.load(context).getJSONObject(data.get("route"));
            name = new JSONObject(Previews.openText(room.getString("seal"), data.get("caller"), data.get("route"))).getString("sender");
        } catch (Exception error) {
            Log.w("Spindley", "Caller not available: " + error.getClass().getSimpleName());
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel("calls", "Calls", NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build());
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent screen = PendingIntent.getActivity(context, 0, new Intent(context, IncomingCallActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("call", call).putExtra("name", name), flags);
        Notification notification = new NotificationCompat.Builder(context, "calls")
            .setSmallIcon(R.drawable.spindley)
            .setContentTitle(name)
            .setContentText("Incoming call")
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(new Person.Builder().setName(name).setImportant(true).build(),
                PendingIntent.getBroadcast(context, 0, decline(context, call), flags),
                PendingIntent.getActivity(context, 1, open(context, call, true), flags)))
            .setContentIntent(PendingIntent.getActivity(context, 2, open(context, call, false), flags))
            .setFullScreenIntent(screen, true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setTimeoutAfter(SECONDS * 1000L)
            .build();
        notification.flags |= Notification.FLAG_INSISTENT; // Repeats the ringtone
        manager.notify(call, ID, notification);
    }

    static Intent open(Context context, String call, boolean answer) {
        return new Intent(context, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("call", call).putExtra("answer", answer);
    }

    static Intent decline(Context context, String call) {
        return new Intent(context, Ringing.class).putExtra("call", call);
    }

    static void stop(Context context, String call) {
        over = call;
        context.getSystemService(NotificationManager.class).cancel(call, ID);
        IncomingCallActivity.close(call);
    }

    static void stopAll(Context context) {
        for (StatusBarNotification shown : context.getSystemService(NotificationManager.class).getActiveNotifications()) {
            if (shown.getId() == ID && shown.getTag() != null) stop(context, shown.getTag());
        }
    }

    /** Declines without opening the app, with the session that the app is signed in with. */
    @Override
    public void onReceive(Context context, Intent intent) {
        String call = intent.getStringExtra("call");
        stop(context, call);
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                Server.post(context, "/api/calls/" + call + "/decline", null);
            } catch (Exception error) {
                Log.w("Spindley", "Declining failed: " + error.getClass().getSimpleName());
            } finally {
                pending.finish();
            }
        }).start();
    }
}
