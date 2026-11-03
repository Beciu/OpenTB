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
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Updates the app without leaving it (Settings > App updates, in the web
 * app, finds the newer version and asks for it). The APK for this phone's
 * processor type (BuildConfig.ABI) comes from the OpenTB server the app
 * uses (backend routes/appUpdate), else from the GitHub release. It
 * downloads under a small card over the page, which stays usable, resumes
 * after a dropped connection, is checked against its SHA-256, then goes to
 * Android's installer, which on Android 12+ installs an app's update of
 * itself without asking (UPDATE_PACKAGES_WITHOUT_USER_ACTION; older
 * Android asks once, over the app). Android closes the app to install it, then a
 * notification opens it again. Android only installs an APK signed with
 * the same key.
 */
final class Updater {
    static final String REPO = "Beciu/OpenTB-APK";
    private static final String TAG = "OpenTB";
    private static final String APK = "opentb-update.apk";
    private static final int TRIES = 6;   // about 40 s of no connection
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static volatile boolean busy, cancelled;
    static final int REQ_NOTIFY = 4;
    // Waiting for the notification question, or for "Allow from this source".
    private static String pendingTag, pendingBase;
    private static boolean pendingAllow;
    // The card stays up while Android installs (it closes the app when done).
    private static Card shown;

    private Updater() {}

    /** After the notification question was answered (either way). */
    static void resume(Activity a) {
        String tag = pendingTag;
        pendingTag = null;
        if (tag != null && !pendingAllow) install(a, tag, pendingBase);
    }

    /** Back from Android's "Allow from this source": carry on if it was allowed. */
    static void onResume(Activity a) {
        if (!pendingAllow) return;
        pendingAllow = false;
        String tag = pendingTag;
        pendingTag = null;
        if (tag != null && a.getPackageManager().canRequestPackageInstalls()) install(a, tag, pendingBase);
    }

    /** Downloads and installs version `tag` (e.g. "v0.2.16"), from `base` (the OpenTB server) or GitHub. */
    static void install(Activity a, String tag, String base) {
        if (busy || tag == null || !tag.matches("v?[0-9A-Za-z._-]{1,40}")) return;
        // Android asks once to allow OpenTB to install updates; the update
        // goes on by itself when the user comes back (onResume).
        if (!a.getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(a)
                    .setTitle(R.string.update_title)
                    .setMessage(R.string.update_allow)
                    .setPositiveButton(R.string.update_allow_open, (d, w) -> {
                        pendingTag = tag;
                        pendingBase = base;
                        pendingAllow = true;
                        a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
                    })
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
            pendingBase = base;
            a.requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIFY);
            return;
        }
        busy = true;
        cancelled = false;
        String version = tag.replaceFirst("^v", "");
        Card card = new Card(a, a.getString(R.string.update_downloading, version));
        shown = card;
        new Thread(() -> {
            String error = null;
            boolean handedOver = false;
            File apk = new File(a.getCacheDir(), APK);
            try {
                Source src = null;
                if (base != null) {
                    try { src = fromServer(base, version); } catch (Exception e) { Log.i(TAG, "update: server has none (" + e.getMessage() + "), trying GitHub"); }
                }
                if (src == null) src = fromGitHub(tag);
                download(src, apk, card);
                if (src.sha256 != null && !src.sha256.equalsIgnoreCase(sha256(apk))) {
                    throw new Exception(a.getString(R.string.update_corrupt));
                }
                if (cancelled) throw new Exception("cancelled");
                main.post(() -> card.installing(a.getString(R.string.update_installing)));
                startInstall(a, apk);
                handedOver = true;
            } catch (Exception e) {
                if (!cancelled) Log.w(TAG, "update failed", e);
                error = cancelled ? null : e.getMessage();
            } finally {
                apk.delete();   // the installer has its own copy by now
            }
            String err = error;
            boolean installing = handedOver;
            main.post(() -> {
                busy = false;
                // Installing: the card goes when Android closes the app, or
                // when the install fails or waits for the user (InstallResult);
                // in case neither comes, after two minutes.
                if (installing) { main.postDelayed(() -> dismissCard(), 120_000); return; }
                dismissCard();
                if (err != null) Toast.makeText(a, a.getString(R.string.update_failed, err), Toast.LENGTH_LONG).show();
            });
        }).start();
    }

    private static void dismissCard() {
        if (shown != null) { shown.remove(); shown = null; }
    }

    /** Where the APK comes from, its size and SHA-256 (when known). */
    private static final class Source {
        final String url, sha256;
        final long size;
        Source(String url, long size, String sha256) { this.url = url; this.size = size; this.sha256 = sha256; }
    }

    /** The OpenTB server's APK for this processor type, when it is `version`. */
    private static Source fromServer(String base, String version) throws Exception {
        JSONObject latest = new JSONObject(get(base + "/api/v1/app/latest"));
        JSONArray apks = latest.getJSONArray("apks");
        for (int i = 0; i < apks.length(); i++) {
            JSONObject x = apks.getJSONObject(i);
            if (BuildConfig.ABI.equals(x.getString("abi")) && version.equals(x.getString("version"))) {
                return new Source(base + x.getString("url"), x.optLong("size", 0), x.optString("sha256", null));
            }
        }
        throw new Exception("no " + BuildConfig.ABI + " APK of " + version);
    }

    /** The GitHub release's APK for this processor type. */
    private static Source fromGitHub(String tag) throws Exception {
        JSONObject rel = new JSONObject(get("https://api.github.com/repos/" + REPO + "/releases/tags/" + tag));
        JSONArray assets = rel.getJSONArray("assets");
        for (int i = 0; i < assets.length(); i++) {
            JSONObject x = assets.getJSONObject(i);
            if (x.getString("name").endsWith("-" + BuildConfig.ABI + ".apk")) {
                String digest = x.optString("digest", "");
                return new Source(x.getString("browser_download_url"), x.optLong("size", 0),
                        digest.startsWith("sha256:") ? digest.substring(7) : null);
            }
        }
        throw new Exception("no " + BuildConfig.ABI + " APK in " + tag);
    }

    private static String get(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestProperty("Accept", "application/vnd.github+json, application/json");
        c.setRequestProperty("User-Agent", "OpenTB-Android");
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } finally {
            c.disconnect();
        }
    }

    /** Downloads to `to`; a dropped connection picks up where it broke off (a few times). */
    private static void download(Source src, File to, Card card) throws Exception {
        to.delete();
        long total = src.size;
        for (int attempt = 1; ; attempt++) {
            long have = to.length();
            HttpURLConnection c = (HttpURLConnection) new URL(src.url).openConnection();
            c.setRequestProperty("User-Agent", "OpenTB-Android");
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
            try {
                int code = c.getResponseCode();
                boolean resumed = have > 0 && code == 206;
                if (code != 200 && !resumed) throw new IOException("HTTP " + code);
                if (!resumed) have = 0;   // the server sent it all again
                if (total <= 0) total = have + c.getContentLengthLong();
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to, resumed)) {
                    byte[] buf = new byte[65536];
                    int n;
                    long got = have, shown = -1;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelled) throw new Exception("cancelled");
                        out.write(buf, 0, n);
                        got += n;
                        if (got - shown >= 256 * 1024) { shown = got; card.progress(got, total); }
                    }
                }
                if (total > 0 && to.length() < total) throw new IOException("connection dropped");
                break;
            } catch (IOException e) {
                if (cancelled || attempt >= TRIES) throw e;
                Log.i(TAG, "update download: " + e.getMessage() + ", resuming at " + to.length());
                Thread.sleep(2000L * attempt);
            } finally {
                c.disconnect();
            }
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

    /**
     * Hands the APK to Android's installer. On Android 12+ an app updating
     * itself needs no confirmation; older Android asks the user.
     */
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

    /** The card over the page while the update downloads: progress and Cancel. */
    private static final class Card {
        private final LinearLayout view;
        private final TextView text;
        private final ProgressBar bar;
        private final Button cancel;
        private final String title;

        Card(Activity a, String title) {
            this.title = title;
            float dp = a.getResources().getDisplayMetrics().density;
            view = new LinearLayout(a);
            view.setOrientation(LinearLayout.VERTICAL);
            int pad = (int) (14 * dp);
            view.setPadding(pad, (int) (10 * dp), pad, (int) (6 * dp));
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.parseColor("#1B2027"));
            bg.setCornerRadius(16 * dp);
            view.setBackground(bg);
            view.setElevation(8 * dp);
            view.setClickable(true);   // touches on the card stay on it

            LinearLayout row = new LinearLayout(a);
            row.setGravity(Gravity.CENTER_VERTICAL);
            text = new TextView(a);
            text.setTextColor(Color.WHITE);
            text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            text.setText(title);
            row.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            cancel = new Button(a, null, android.R.attr.borderlessButtonStyle);
            cancel.setText(R.string.prompt_cancel);
            cancel.setTextColor(Color.parseColor("#7ED957"));
            cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            cancel.setMinHeight(0);
            cancel.setMinimumHeight(0);
            cancel.setOnClickListener(v -> { cancelled = true; text.setText(R.string.update_cancelling); cancel.setEnabled(false); });
            row.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            view.addView(row);

            bar = new ProgressBar(a, null, android.R.attr.progressBarStyleHorizontal);
            bar.setIndeterminate(true);
            bar.setMax(1000);
            bar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#33AA44")));
            bar.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#33AA44")));
            view.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
            int m = (int) (10 * dp);
            lp.setMargins(m, m, m, 0);
            a.addContentView(view, lp);
        }

        /** From the download thread. */
        void progress(long got, long total) {
            main.post(() -> {
                if (cancelled) return;
                if (total > 0) {
                    bar.setIndeterminate(false);
                    bar.setProgress((int) (got * 1000 / total));
                    text.setText(String.format(Locale.ROOT, "%s  %d / %d MB", title, got >> 20, total >> 20));
                } else {
                    text.setText(String.format(Locale.ROOT, "%s  %d MB", title, got >> 20));
                }
            });
        }

        void installing(String what) {
            text.setText(what);
            bar.setIndeterminate(true);
            cancel.setVisibility(View.GONE);
        }

        void remove() {
            ViewGroup parent = (ViewGroup) view.getParent();
            if (parent != null) parent.removeView(view);
        }
    }

    /** The installer's answers: show its confirmation, or report a failure. */
    public static class InstallResult extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status != PackageInstaller.STATUS_SUCCESS) main.post(Updater::dismissCard);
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
            new File(c.getCacheDir(), APK).delete();
            Intent open = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
            if (open == null) return;
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { c.startActivity(open); } catch (Exception ignored) { }
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm == null) return;
            // High importance: it pops up over whatever is on screen, so the
            // way back into the app is right there.
            nm.createNotificationChannel(new NotificationChannel("updated", c.getString(R.string.channel_updates), NotificationManager.IMPORTANCE_HIGH));
            PendingIntent pi = PendingIntent.getActivity(c, 7, open, PendingIntent.FLAG_IMMUTABLE);
            String v;
            try { v = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception e) { v = ""; }
            try {
                nm.notify("updated", 1, new Notification.Builder(c, "updated")
                        .setSmallIcon(R.drawable.ic_notify)
                        .setContentTitle(c.getString(R.string.update_done, v))
                        .setContentText(c.getString(R.string.update_done_open))
                        .setContentIntent(pi)
                        .setAutoCancel(true)
                        .setTimeoutAfter(120_000)
                        .build());
            } catch (SecurityException ignored) { }
        }
    }
}
