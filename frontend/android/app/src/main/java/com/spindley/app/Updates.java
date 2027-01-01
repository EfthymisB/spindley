package com.spindley.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.app.NotificationCompat;

/** Hears from Android how an update went, also in the new version. */
public class Updates extends BroadcastReceiver {
    private static final String TAG = "updated";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            UpdatePlugin.onStatus(intent);
            return;
        }
        Intent open = new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("updates", "Updates", NotificationManager.IMPORTANCE_HIGH));
        manager.notify(TAG, 0, new NotificationCompat.Builder(context, "updates")
            .setSmallIcon(R.drawable.spindley)
            .setContentTitle("Spindley is up to date")
            .setContentText("Tap to open it again")
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 3, open, PendingIntent.FLAG_IMMUTABLE))
            .build());
        context.startActivity(open); // Since Android 10 the notification has to do, unless Android allows this
    }

    static void clear(Context context) {
        context.getSystemService(NotificationManager.class).cancel(TAG, 0);
    }
}
