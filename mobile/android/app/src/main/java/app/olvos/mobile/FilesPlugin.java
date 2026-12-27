// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
package app.olvos.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.widget.Toast;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Saving a file the app made (an export, a backup, recovery codes). A web view has no downloads of its own, so the
 * page hands the file's name, kind and text here (src/lib/api.ts, saveFile). It goes to the phone's Downloads, and the
 * page is told only once it is written: a file that couldn't be saved is never reported as saved.
 */
@CapacitorPlugin(name = "Files")
public class FilesPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String name = safeName(call.getString("name"));
        String type = safeType(call.getString("type"));
        String text = call.getString("text");
        if (text == null) {
            call.reject("Nothing to save.");
            return;
        }
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        ContentResolver files = getContext().getContentResolver();
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, type);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            // Hidden from other apps until it is whole.
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            uri = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IllegalStateException("no place to save");
            try (OutputStream out = files.openOutputStream(uri)) {
                if (out == null) throw new IllegalStateException("no place to save");
                out.write(bytes);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            if (files.update(uri, done, null, null) != 1) throw new IllegalStateException("not finished");
            say(getContext().getString(R.string.saved_to_downloads, name));
            call.resolve();
        } catch (Exception error) {
            discard(files, uri);
            say(getContext().getString(R.string.could_not_save));
            call.reject("The file could not be saved.");
        }
    }

    /** Half a file is worse than none: what was started is taken away. */
    private static void discard(ContentResolver files, Uri uri) {
        if (uri == null) return;
        try {
            files.delete(uri, null, null);
        } catch (Exception ignored) {
            // Still marked pending, so no other app shows it, and Android removes it in time.
        }
    }

    private void say(String message) {
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show());
    }

    /** A plain file name: no folders, nothing a file system minds, never empty or hidden. */
    static String safeName(String name) {
        String plain = name == null ? "" : name.replaceAll("[^A-Za-z0-9._ -]", "_").replaceAll("^[. ]+", "");
        if (plain.length() > 120) plain = plain.substring(plain.length() - 120);
        return plain.isEmpty() ? "olvos-export.txt" : plain;
    }

    /** A plain media type, or the general one. */
    static String safeType(String type) {
        return type != null && type.matches("[A-Za-z0-9.+-]+/[A-Za-z0-9.+-]+") ? type : "application/octet-stream";
    }
}
