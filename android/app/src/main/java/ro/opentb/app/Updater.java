package ro.opentb.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.widget.ProgressBar;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Updates the app from its GitHub releases without leaving it (Settings >
 * App updates, in the web app, finds the newer release and asks for it):
 * downloads this phone's APK (same processor type as the one installed,
 * BuildConfig.ABI) with a progress bar, checks its SHA-256 against
 * GitHub's, then hands it to Android's installer, which asks for one
 * confirmation over the app. Afterwards the app reopens by itself.
 * Android only installs it if it is signed with the same key.
 */
final class Updater {
    static final String REPO = "Beciu/OpenTB";
    private static final String TAG = "OpenTB";
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static boolean busy;
    static final int REQ_NOTIFY = 4;
    private static String pendingTag;

    /** After the notification question was answered (either way). */
    static void resume(Activity a) {
        String tag = pendingTag;
        pendingTag = null;
        if (tag != null) install(a, tag);
    }

    private Updater() {}

    /** Downloads and installs release `tag` (e.g. "v0.2.6"). */
    static void install(Activity a, String tag) {
        if (busy || tag == null || !tag.matches("v?[0-9A-Za-z._-]{1,40}")) return;
        // Android asks once to allow OpenTB to install updates.
        if (!a.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(a)
                    .setTitle(R.string.update_title)
                    .setMessage(R.string.update_allow)
                    .setPositiveButton(R.string.update_allow_open, (d, w) -> a.startActivity(
                            new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName()))))
                    .setNegativeButton(R.string.prompt_cancel, null)
                    .show();
            return;
        }
        // Android 10+ doesn't let an app reopen itself after updating, so a
        // notification ("OpenTB updated, tap to open") brings the user back:
        // ask once for notifications first, then carry on (resume()).
        if (Build.VERSION.SDK_INT >= 33
                && a.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
                && !a.getSharedPreferences("update", Context.MODE_PRIVATE).getBoolean("askedNotify", false)) {
            a.getSharedPreferences("update", Context.MODE_PRIVATE).edit().putBoolean("askedNotify", true).apply();
            pendingTag = tag;
            a.requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIFY);
            return;
        }
        busy = true;
        ProgressBar bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setPadding(48, 24, 48, 24);
        AlertDialog dialog = new AlertDialog.Builder(a)
                .setTitle(a.getString(R.string.update_downloading, tag.replaceFirst("^v", "")))
                .setView(bar)
                .setCancelable(false)
                .show();
        new Thread(() -> {
            String error = null;
            try {
                JSONObject asset = findAsset(tag);
                File apk = new File(a.getCacheDir(), "opentb-update.apk");
                download(asset.getString("browser_download_url"), apk, asset.optLong("size", 0), bar);
                String digest = asset.optString("digest", "");
                if (digest.startsWith("sha256:") && !digest.substring(7).equalsIgnoreCase(sha256(apk))) {
                    throw new Exception(a.getString(R.string.update_corrupt));
                }
                main.post(() -> bar.setIndeterminate(true));
                startInstall(a, apk);
            } catch (Exception e) {
                Log.w(TAG, "update failed", e);
                error = e.getMessage();
            }
            String err = error;
            main.post(() -> {
                busy = false;
                dialog.dismiss();
                if (err != null) Toast.makeText(a, a.getString(R.string.update_failed, err), Toast.LENGTH_LONG).show();
            });
        }).start();
    }

    /** The release's APK for this processor type. */
    private static JSONObject findAsset(String tag) throws Exception {
        JSONObject rel = new JSONObject(get("https://api.github.com/repos/" + REPO + "/releases/tags/" + tag));
        JSONArray assets = rel.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject x = assets.getJSONObject(i);
            if (x.getString("name").endsWith("-" + BuildConfig.ABI + ".apk")) return x;
        }
        throw new Exception("no " + BuildConfig.ABI + " APK in " + tag);
    }

    private static String get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setRequestProperty("User-Agent", "OpenTB-Android");
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } finally {
            c.disconnect();
        }
    }

    private static void download(String url, File to, long size, ProgressBar bar) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestProperty("User-Agent", "OpenTB-Android");
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        long total = size > 0 ? size : c.getContentLengthLong();
        if (total > 0) main.post(() -> { bar.setIndeterminate(false); bar.setMax(1000); });
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[65536];
            long got = 0;
            int n, last = -1;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                got += n;
                int p = total > 0 ? (int) (got * 1000 / total) : 0;
                if (p != last) { last = p; main.post(() -> bar.setProgress(p)); }
            }
        } finally {
            c.disconnect();
        }
        if (to.length() < 1_000_000) throw new Exception("download too small");
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    /** Hands the APK to Android's installer (it asks the user to confirm). */
    private static void startInstall(Context c, File apk) throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (OutputStream out = s.openWrite("opentb.apk", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent result = new Intent(c, InstallResult.class);
            PendingIntent pending = PendingIntent.getBroadcast(c, id, result,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
            s.commit(pending.getIntentSender());
        }
    }

    /** The installer's answers: show its confirmation, or report a failure. */
    public static class InstallResult extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) c.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else if (status != PackageInstaller.STATUS_SUCCESS) {
                String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                Log.w(TAG, "install failed: " + status + " " + msg);
                if (status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                    Toast.makeText(c, c.getString(R.string.update_failed, msg == null ? String.valueOf(status) : msg), Toast.LENGTH_LONG).show();
                }
            }
        }
    }

    /** After the update: open the app again (or, where Android won't allow
     *  that from the background, a notification that opens it). */
    public static class Updated extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            if (open == null) return;
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { c.startActivity(open); } catch (Exception ignored) { }
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm == null) return;
            nm.createNotificationChannel(new NotificationChannel("updates", c.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT));
            PendingIntent pi = PendingIntent.getActivity(c, 7, open, PendingIntent.FLAG_IMMUTABLE);
            String v;
            try { v = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception e) { v = ""; }
            try {
                nm.notify("updated", 1, new Notification.Builder(c, "updates")
                        .setSmallIcon(R.drawable.ic_notify)
                        .setContentTitle(c.getString(R.string.update_done, v))
                        .setContentText(c.getString(R.string.update_done_open))
                        .setContentIntent(pi)
                        .setAutoCancel(true)
                        .setTimeoutAfter(60_000)
                        .build());
            } catch (SecurityException ignored) { }
        }
    }
}
