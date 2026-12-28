package com.pdfreadermaker.app;

import android.Manifest;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.view.WindowManager;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Saving, sharing, printing, opening files from other apps, device lock and read-aloud. */
@CapacitorPlugin(
    name = "DeviceBridge",
    permissions = @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
)
public class DeviceBridgePlugin extends Plugin {

    private static final String HANDLED = "com.pdfreadermaker.app.HANDLED";
    private final List<Uri> incoming = new ArrayList<>();
    private TextToSpeech tts;
    private int speechRun = 0;

    @Override
    public void load() {
        deleteOld(new File(getContext().getCacheDir(), "outgoing"));
        deleteOld(new File(getContext().getCacheDir(), "incoming"));
        collect(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (collect(intent)) notifyListeners("incoming", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
        tts = null;
        super.handleOnDestroy();
    }

    @PluginMethod
    public void insets(PluginCall call) {
        MainActivity a = (MainActivity) getActivity();
        a.runOnUiThread(() -> {
            int[] px = a.currentInsets();
            if (px == null) {
                call.reject("Not measured yet");
                return;
            }
            JSObject r = new JSObject();
            r.put("top", px[0]);
            r.put("bottom", px[1]);
            call.resolve(r);
        });
    }

    /* ---------- Files going out ---------- */

    @PluginMethod
    public void fileBegin(PluginCall call) {
        String id = UUID.randomUUID().toString();
        File dir = new File(new File(getContext().getCacheDir(), "outgoing"), id);
        try {
            if (!dir.mkdirs() || !new File(dir, safeName(call.getString("name"))).createNewFile()) throw new IOException();
        } catch (IOException e) {
            call.reject("Not enough free storage on this device");
            return;
        }
        JSObject r = new JSObject();
        r.put("id", id);
        call.resolve(r);
    }

    @PluginMethod
    public void fileAppend(PluginCall call) {
        File file = outgoing(call);
        if (file == null) return;
        try (FileOutputStream out = new FileOutputStream(file, true)) {
            out.write(Base64.decode(call.getString("data", ""), Base64.NO_WRAP));
            call.resolve();
        } catch (IOException e) {
            call.reject("Not enough free storage on this device");
        }
    }

    @PluginMethod
    public void fileFinish(PluginCall call) {
        File file = outgoing(call);
        if (file == null) return;
        String action = call.getString("action", "save");
        if ("share".equals(action)) share(call, file);
        else if ("print".equals(action)) print(call, file);
        else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED)
            requestPermissionForAlias("storage", call, "storageAnswer");
        else save(call, file);
    }

    @PermissionCallback
    private void storageAnswer(PluginCall call) {
        File file = outgoing(call);
        if (file == null) return;
        if (getPermissionState("storage") == PermissionState.GRANTED) save(call, file);
        else call.reject("Storage permission is needed to save files");
    }

    private void save(PluginCall call, File file) {
        String mime = call.getString("mime", "application/octet-stream");
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver cr = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, file.getName());
                v.put(MediaStore.Downloads.MIME_TYPE, mime);
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                v.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new IOException("insert failed");
                try (InputStream in = new FileInputStream(file); OutputStream out = cr.openOutputStream(uri)) {
                    copy(in, out);
                } catch (IOException e) {
                    cr.delete(uri, null, null);
                    throw e;
                }
                v.clear();
                v.put(MediaStore.Downloads.IS_PENDING, 0);
                cr.update(uri, v, null, null);
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                dir.mkdirs();
                String name = file.getName();
                int dot = name.lastIndexOf('.');
                String base = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
                File target = new File(dir, name);
                for (int i = 1; target.exists(); i++) target = new File(dir, base + " (" + i + ")" + ext);
                try (InputStream in = new FileInputStream(file); OutputStream out = new FileOutputStream(target)) {
                    copy(in, out);
                }
            }
            remove(file.getParentFile());
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Could not save to Downloads");
        }
    }

    private void share(PluginCall call, File file) {
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(call.getString("mime", "application/octet-stream"))
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(file.getName(), uri));
            getActivity().startActivity(Intent.createChooser(send, file.getName()));
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("Could not open the share menu");
        }
    }

    private void print(PluginCall call, File file) {
        getActivity().runOnUiThread(() -> {
            try {
                PrintManager pm = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                pm.print(file.getName(), new PrintDocumentAdapter() {
                    @Override
                    public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle b) {
                        if (c.isCanceled()) cb.onLayoutCancelled();
                        else cb.onLayoutFinished(new PrintDocumentInfo.Builder(file.getName())
                            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build(), !n.equals(o));
                    }

                    @Override
                    public void onWrite(PageRange[] p, ParcelFileDescriptor dest, CancellationSignal c, WriteResultCallback cb) {
                        new Thread(() -> {
                            try (InputStream in = new FileInputStream(file);
                                 OutputStream out = new FileOutputStream(dest.getFileDescriptor())) {
                                copy(in, out);
                                cb.onWriteFinished(new PageRange[] { PageRange.ALL_PAGES });
                            } catch (IOException e) {
                                cb.onWriteFailed("Could not read the document");
                            }
                        }).start();
                    }
                }, null);
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Printing is not available on this device");
            }
        });
    }

    private File outgoing(PluginCall call) {
        String id = call.getString("id", "");
        File[] files = id.matches("[0-9a-f-]{36}")
            ? new File(new File(getContext().getCacheDir(), "outgoing"), id).listFiles() : null;
        if (files == null || files.length != 1) {
            call.reject("The file is no longer available");
            return null;
        }
        return files[0];
    }

    /* ---------- Files coming in ---------- */

    @SuppressWarnings("deprecation")
    private boolean collect(Intent intent) {
        if (intent == null || intent.getBooleanExtra(HANDLED, false)
            || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        List<Uri> found = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            found.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            found.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) found.addAll(many);
        } else return false;
        intent.putExtra(HANDLED, true);
        boolean any = false;
        synchronized (incoming) {
            for (Uri u : found) {
                // Only documents handed over by other apps. This app's own files are never accepted from outside.
                if (u == null || !"content".equals(u.getScheme()) || u.getAuthority() == null
                    || u.getAuthority().contains(getContext().getPackageName())) continue;
                if (incoming.size() < 100) incoming.add(u);
                any = true;
            }
        }
        return any;
    }

    @PluginMethod
    public void takeIncoming(PluginCall call) {
        List<Uri> list;
        synchronized (incoming) {
            list = new ArrayList<>(incoming);
            incoming.clear();
        }
        new Thread(() -> {
            JSArray files = new JSArray();
            ContentResolver cr = getContext().getContentResolver();
            for (Uri uri : list) {
                File dir = new File(new File(getContext().getCacheDir(), "incoming"), UUID.randomUUID().toString());
                try {
                    String mime = cr.getType(uri);
                    if (mime == null) mime = "application/octet-stream";
                    String name = "Document";
                    try (Cursor c = cr.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                        if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
                    }
                    if (!dir.mkdirs()) throw new IOException();
                    File target = new File(dir, "file");
                    try (InputStream in = cr.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
                        if (in == null) throw new IOException();
                        copy(in, out);
                    }
                    JSObject f = new JSObject();
                    f.put("name", name);
                    f.put("mime", mime);
                    f.put("path", target.getAbsolutePath());
                    files.put(f);
                } catch (IOException | RuntimeException e) {
                    remove(dir);
                }
            }
            if (files.length() == 0 && !list.isEmpty()) {
                call.reject("That file could not be opened");
                return;
            }
            JSObject r = new JSObject();
            r.put("files", files);
            call.resolve(r);
        }).start();
    }

    /* ---------- Device lock ---------- */

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void confirmDeviceLock(PluginCall call) {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        Intent ask = km != null && km.isDeviceSecure()
            ? km.createConfirmDeviceCredentialIntent(call.getString("title"), call.getString("message")) : null;
        if (ask == null) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("available", false);
            call.resolve(r);
        } else startActivityForResult(call, ask, "deviceLockAnswer");
    }

    @ActivityCallback
    private void deviceLockAnswer(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        r.put("ok", result.getResultCode() == android.app.Activity.RESULT_OK);
        r.put("available", true);
        call.resolve(r);
    }

    /* ---------- Reading ---------- */

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        if (tts != null) {
            say(call, text);
            return;
        }
        tts = new TextToSpeech(getContext(), status -> {
            if (status == TextToSpeech.SUCCESS) say(call, text);
            else {
                tts = null;
                call.reject("Install a text-to-speech voice in your phone settings");
            }
        });
    }

    private void say(PluginCall call, String text) {
        int run = ++speechRun;
        List<String> parts = new ArrayList<>();
        int max = Math.min(3000, TextToSpeech.getMaxSpeechInputLength() - 1);
        for (int i = 0; i < text.length(); ) {
            int end = Math.min(text.length(), i + max);
            if (end < text.length()) {
                int space = text.lastIndexOf(' ', end);
                if (space > i) end = space;
            }
            parts.add(text.substring(i, end));
            i = end;
        }
        String last = run + ":" + (parts.size() - 1);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {}
            @Override public void onDone(String id) { if (last.equals(id)) ended(); }
            @Override public void onError(String id) { ended(); }
            private void ended() { if (run == speechRun) notifyListeners("speechEnd", new JSObject()); }
        });
        for (int i = 0; i < parts.size(); i++)
            tts.speak(parts.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, run + ":" + i);
        call.resolve();
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        speechRun++;
        if (tts != null) tts.stop();
        call.resolve();
    }

    /* ---------- Helpers ---------- */

    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        while (n.startsWith(".")) n = n.substring(1);
        if (n.length() > 120) {
            int dot = n.lastIndexOf('.');
            String ext = dot > n.length() - 6 && dot > 0 ? n.substring(dot) : "";
            n = n.substring(0, 110) + ext;
        }
        return n.isEmpty() ? "Document.pdf" : n;
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        out.flush();
    }

    /** Shared and printed files must outlive the call, so they are cleared a day later instead. */
    private static void deleteOld(File dir) {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) if (System.currentTimeMillis() - f.lastModified() > 86_400_000L) remove(f);
    }

    private static void remove(File f) {
        File[] list = f.listFiles();
        if (list != null) for (File c : list) c.delete();
        f.delete();
    }
}
