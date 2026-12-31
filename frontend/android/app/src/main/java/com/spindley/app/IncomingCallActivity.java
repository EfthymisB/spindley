package com.spindley.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The incoming call on a locked phone. */
public class IncomingCallActivity extends Activity {
    private static volatile IncomingCallActivity shown;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private String call;

    static void close(String call) {
        IncomingCallActivity activity = shown;
        if (activity != null && call.equals(activity.call)) activity.runOnUiThread(activity::finish);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        call = getIntent().getStringExtra("call");
        shown = this;
        timer.postDelayed(this::finish, Ringing.SECONDS * 1000L);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        page.setBackgroundColor(0xff10121a);
        page.addView(text(getIntent().getStringExtra("name"), 32));
        page.addView(text("Incoming call", 18));
        LinearLayout buttons = new LinearLayout(this);
        buttons.setGravity(Gravity.CENTER);
        buttons.setPadding(0, dp(64), 0, 0);
        buttons.addView(button("Decline", 0xffc62828, view -> {
            sendBroadcast(Ringing.decline(this, call));
            finish();
        }));
        buttons.addView(button("Answer", 0xff2e7d32, view -> answer()));
        page.addView(buttons);
        setContentView(page);
    }

    private void answer() {
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        if (!keyguard.isKeyguardLocked()) {
            open();
            return;
        }
        keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override
            public void onDismissSucceeded() {
                open();
            }
        });
    }

    private void open() {
        startActivity(Ringing.open(this, call, true));
        finish();
    }

    private int dp(int size) {
        return Math.round(size * getResources().getDisplayMetrics().density);
    }

    private TextView text(String value, int size) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER);
        view.setPadding(dp(16), dp(8), dp(16), dp(8));
        return view;
    }

    private Button button(String label, int color, View.OnClickListener action) {
        Button view = new Button(this);
        view.setText(label);
        view.setTextColor(Color.WHITE);
        view.setBackgroundTintList(android.content.res.ColorStateList.valueOf(color));
        view.setOnClickListener(action);
        LinearLayout.LayoutParams size = new LinearLayout.LayoutParams(dp(128), dp(64));
        size.setMargins(dp(12), 0, dp(12), 0);
        view.setLayoutParams(size);
        return view;
    }

    @Override
    protected void onDestroy() {
        timer.removeCallbacksAndMessages(null);
        if (shown == this) shown = null;
        super.onDestroy();
    }
}
