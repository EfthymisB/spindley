package com.spindley.app;

import static org.junit.Assert.*;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Map;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Needs notifications allowed and switched on in the app. Run it as ANDROID.md describes, which keeps the app's data. */
@RunWith(AndroidJUnit4.class)
public class PushServiceTest {
    private static final String ROUTE = "54b46769aaada671b53e07aedd1ffddb3a86619e204a8a22d94640c08113c3ed";
    private static final String SEAL = "J/tegsFp4P5JhFrB5nrwG7VZJeAa/rksbckhmuln7hs=";
    private static final String ROOM_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
    private static final Map<String, String> PUSH = Map.of("route", ROUTE, "channel", "messages_quiet", "preview",
        "gDGtng8iOlYtzrRFZjNVd+mGVamiyfF8KEZKcEu0gopVgaPwR2n1W2cNxpx6gsr7io1S956BiveTx2qTMYWXpsZPr+/MTSl4CRv2nFgxvv1tXZdgo8gNajaIzgqAL/zDYux0rq8TJ1WFBN0XcRbPDF6SaaYoXxOIES3Heh/9tw91td9Ql615VGmYDUDxv7p107Pq+1pVLDg3rB4KE1hh9ZAjsLUhgxHy");

    private final Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final NotificationManager manager = context.getSystemService(NotificationManager.class);
    private JSONObject before;

    @Before
    public void keepStoredKeys() throws Exception {
        before = Previews.load(context);
    }

    @After
    public void restoreStoredKeys() throws Exception {
        manager.cancel(ROUTE, 0);
        Previews.save(context, before);
    }

    private Notification shown(JSONObject rooms) throws Exception {
        Previews.save(context, rooms);
        PushService.show(context, PUSH);
        return find(ROUTE);
    }

    private Notification find(String tag) throws Exception {
        for (int i = 0; i < 50; i++) {
            for (StatusBarNotification item : manager.getActiveNotifications()) {
                if (tag.equals(item.getTag())) return item.getNotification();
            }
            Thread.sleep(100);
        }
        throw new AssertionError("No notification");
    }

    private static void check(Notification notification, String title, String text, int number) {
        assertEquals(title, notification.extras.getString(Notification.EXTRA_TITLE));
        assertEquals(text, notification.extras.getString(Notification.EXTRA_TEXT));
        assertEquals(number, notification.number);
    }

    @Test
    public void showsSenderRoomTextAndUnreadCount() throws Exception {
        Notification notification = shown(new JSONObject().put(ROUTE, new JSONObject().put("seal", SEAL).put("key", ROOM_KEY)));
        check(notification, "Zoë · Family", "See you at 8 👋", 3);
        check(notification.publicVersion, "Spindley", "New message", 0);
    }

    @Test
    public void namesTheSenderWithoutTheRoomKey() throws Exception {
        check(shown(new JSONObject().put(ROUTE, new JSONObject().put("seal", SEAL))), "Zoë · Family", "New message", 3);
    }

    @Test
    public void ringsUntilTheCallIsOver() throws Exception {
        String call = "0123456789abcdef0123456789abcdef";
        Map<String, String> push = Map.of("call", call, "route", ROUTE, "caller", PUSH.get("preview"));
        Previews.save(context, new JSONObject().put(ROUTE, new JSONObject().put("seal", SEAL)));
        Ringing.show(context, push);
        Notification notification = find(call);
        assertEquals("Zoë", notification.extras.getString(Notification.EXTRA_TITLE));
        assertEquals(Notification.CATEGORY_CALL, notification.category);
        assertNotNull(notification.fullScreenIntent);
        assertTrue((notification.flags & Notification.FLAG_INSISTENT) != 0);
        assertEquals(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE),
            manager.getNotificationChannel("calls").getSound());
        Ringing.stop(context, call);
        Ringing.show(context, push); // Late, after the end
        Thread.sleep(500);
        for (StatusBarNotification item : manager.getActiveNotifications()) assertNotEquals(call, item.getTag());
    }

    @Test
    public void staysGeneralWithoutKeys() throws Exception {
        check(shown(new JSONObject()), "Spindley", "New message", 0);
    }
}
