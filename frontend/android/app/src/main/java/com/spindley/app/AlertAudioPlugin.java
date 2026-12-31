package com.spindley.app;

import android.content.res.AssetFileDescriptor;
import android.media.MediaPlayer;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashMap;
import java.util.Map;

// BlueStacks WebView crashes after releasing an HTML audio stream.
@CapacitorPlugin(name = "AlertAudio")
public class AlertAudioPlugin extends Plugin {
    private final Map<String, MediaPlayer> players = new HashMap<>();

    private void release(String name) {
        MediaPlayer player = players.remove(name);
        if (player != null) player.release();
    }

    @PluginMethod
    public void play(PluginCall call) {
        String name = call.getString("name", "");
        if (!name.matches("message_received|call_requested|call_received|call_declined")) {
            call.reject("Unknown alert");
            return;
        }
        getActivity().runOnUiThread(() -> {
            release(name);
            try (AssetFileDescriptor file = getContext().getAssets().openFd("public/audio/" + name + ".mp3")) {
                MediaPlayer player = new MediaPlayer();
                players.put(name, player);
                player.setDataSource(file);
                float volume = name.equals("message_received") ? 0.5f : 1f;  // As in alertAudio.js
                player.setVolume(volume, volume);
                player.setLooping(name.equals("call_requested") || name.equals("call_received"));
                player.setOnCompletionListener(done -> {
                    if (players.get(name) == done) release(name);
                });
                player.prepare();
                player.start();
                call.resolve();
            } catch (Exception error) {
                release(name);
                call.reject("Cannot play alert", error);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            release(call.getString("name"));
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        for (MediaPlayer player : players.values()) player.release();
        players.clear();
    }
}
