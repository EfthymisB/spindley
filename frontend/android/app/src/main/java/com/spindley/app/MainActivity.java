package com.spindley.app;

import android.os.Bundle;
import android.content.res.Configuration;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.RenderProcessGoneDetail;
import android.view.ViewGroup;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    // No notifications for messages that arrive while the chat is on the screen
    static volatile boolean visible;

    @Override
    public void onResume() {
        super.onResume();
        visible = true;
    }

    @Override
    public void onPause() {
        visible = false;
        super.onPause();
    }

    // Some WebViews keep the startup media query when Android switches night mode.
    private void syncTheme(WebView view, Configuration config) {
        boolean dark = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), view);
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
        getWindow().getDecorView().setBackgroundColor(dark ? 0xff10121a : 0xfff3f5fc);
        view.evaluateJavascript("document.documentElement.dataset.androidTheme = '" +
            (dark ? "dark" : "light") + "'", null);
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (bridge != null) syncTheme(bridge.getWebView(), config);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        registerPlugin(AlertAudioPlugin.class);
        registerPlugin(VoiceMemoPlugin.class);
        registerPlugin(MessagePreviewsPlugin.class);
        super.onCreate(savedInstanceState);
        // Keep bundled UI assets local, but let WebView handle HTTPS and session cookies.
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // A dead WebView cannot be reused. Capacitor destroys it during activity teardown.
                if (view.getParent() instanceof ViewGroup parent) parent.removeView(view);
                if (!isFinishing() && !isDestroyed()) {
                    Toast.makeText(MainActivity.this, "Reloading Spindley after a display error", Toast.LENGTH_SHORT).show();
                    recreate();
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                syncTheme(view, getResources().getConfiguration());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String path = request.getUrl().getPath();
                if (path != null && (path.startsWith("/api/") || path.startsWith("/socket.io/"))) {
                    return null;
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
        EdgeToEdge.enable(this);
    }
}
