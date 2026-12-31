package com.spindley.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/** Keeps the microphone and the connection of a call while another app is open or the screen is off. */
public class CallService extends Service {
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && "hangup".equals(intent.getAction())) {
            CallsPlugin.hangUp();
            return START_NOT_STICKY;
        }
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("ongoing_call", "Ongoing calls", NotificationManager.IMPORTANCE_LOW));
        Notification notification = new NotificationCompat.Builder(this, "ongoing_call")
            .setSmallIcon(R.drawable.spindley)
            .setContentTitle("Spindley")
            .setContentText("Call in progress")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 3, new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE))
            .addAction(0, "Hang up", PendingIntent.getService(this, 0,
                new Intent(this, CallService.class).setAction("hangup"), PendingIntent.FLAG_IMMUTABLE))
            .build();
        try {
            ServiceCompat.startForeground(this, 2, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } catch (RuntimeException error) { // Refused when the app left the screen meanwhile. The call goes on without it
            Log.w("Spindley", "Call may stop in the background: " + error.getClass().getSimpleName());
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
