package com.spindley.app;

import android.media.MediaDataSource;
import android.media.MediaPlayer;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Keep decrypted memos in memory. Capacitor logging is disabled to protect bridge payloads.
@CapacitorPlugin(name = "VoiceMemo")
public class VoiceMemoPlugin extends Plugin {
    private MediaPlayer player;
    private String owner;

    private static class MemorySource extends MediaDataSource {
        private final byte[] bytes;

        MemorySource(String data) {
            bytes = Base64.decode(data, Base64.DEFAULT);
        }

        public int readAt(long offset, byte[] buffer, int start, int size) {
            if (offset < 0 || offset >= bytes.length) return -1;
            int count = Math.min(size, bytes.length - (int) offset);
            System.arraycopy(bytes, (int) offset, buffer, start, count);
            return count;
        }

        public long getSize() { return bytes.length; }
        public void close() { java.util.Arrays.fill(bytes, (byte) 0); }
    }

    private void release() {
        if (player != null) player.release();
        player = null;
        owner = null;
    }

    @PluginMethod
    public synchronized void play(PluginCall call) {
        release();
        try {
            owner = call.getString("id");
            player = new MediaPlayer();
            player.setDataSource(new MemorySource(call.getString("data")));
            player.prepare();
            update(call);
            player.start();
            call.resolve();
        } catch (Exception error) {
            release();
            call.reject("Unable to play this voice memo", error);
        }
    }

    private void update(PluginCall call) {
        Integer position = call.getInt("position");
        if (position != null && (position > 0 || player.isPlaying())) player.seekTo(position, MediaPlayer.SEEK_CLOSEST);
        Float speed = call.getFloat("speed");
        if (speed != null) player.setPlaybackParams(player.getPlaybackParams().setSpeed(speed));
    }

    @PluginMethod
    public synchronized void control(PluginCall call) {
        JSObject result = new JSObject();
        if (player != null && owner.equals(call.getString("id"))) {
            try {
                if (call.getBoolean("stop", false) || !player.isPlaying()) {
                    release();
                } else {
                    update(call);
                    result.put("position", player.getCurrentPosition());
                }
            } catch (RuntimeException error) {
                release();
                call.reject("Unable to control voice memo", error);
                return;
            }
        }
        call.resolve(result);
    }

    @Override
    protected synchronized void handleOnDestroy() { release(); }
}
