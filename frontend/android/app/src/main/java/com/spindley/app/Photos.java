package com.spindley.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;
import android.util.Log;
import androidx.core.graphics.drawable.IconCompat;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/** Profile photos in notifications. A changed photo has a new name, so a copy is never out of date. */
final class Photos {
    private Photos() {}

    private static File folder(Context context) {
        return new File(context.getCacheDir(), "photos");
    }

    /** Null without a photo, and Android draws the first letter of the name. */
    static IconCompat load(Context context, String path) {
        if (!path.matches("/api/avatars/[\\w-]+\\.jpg")) return null;
        try {
            File file = new File(folder(context), path.substring(path.lastIndexOf('/') + 1));
            if (!file.exists()) download(context, path, file);
            Bitmap photo = BitmapFactory.decodeFile(file.getPath());
            int size = Math.min(photo.getWidth(), photo.getHeight());
            Bitmap round = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setShader(new BitmapShader(photo, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
            new Canvas(round).drawCircle(size / 2f, size / 2f, size / 2f, paint);
            return IconCompat.createWithBitmap(round);
        } catch (Exception error) {
            Log.w("Spindley", "Photo not available: " + error.getClass().getSimpleName());
            return null;
        }
    }

    private static void download(Context context, String path, File file) throws IOException {
        HttpURLConnection request = Server.open(context, path);
        try (InputStream photo = request.getInputStream()) {
            if (request.getResponseCode() != 200) throw new IOException("HTTP " + request.getResponseCode());
            Files.createDirectories(folder(context).toPath());
            File part = File.createTempFile("photo", null, folder(context));
            Files.copy(photo, part.toPath(), StandardCopyOption.REPLACE_EXISTING);
            if (!part.renameTo(file)) throw new IOException("Cannot store the photo");
        } finally {
            request.disconnect();
        }
    }

    static void clear(Context context) {
        File[] photos = folder(context).listFiles();
        if (photos != null) for (File photo : photos) photo.delete();
    }
}
