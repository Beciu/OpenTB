package ro.opentb.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * Disruption notifications in the app. GeckoView can't receive browser
 * pushes, so the app subscribes with its own endpoint ("opentb-app:<id>",
 * set up by the web app's Settings) and the server keeps matching
 * notifications in an inbox. This collects them (every 15 minutes in the
 * background, when the app opens, and right after a test) and shows them
 * as Android notifications; a tap opens the stop or line.
 */
final class PushCheck {
    private static final String PREFS = "push";
    private static final String WORK = "opentb-notifications";
    private static final String CHANNEL_PROBLEMS = "problems";
    private static final String CHANNEL_OTHER = "other";
    static final String EXTRA_PATH = "path";

    private PushCheck() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean on(Context c) { return prefs(c).getString("id", null) != null; }

    /** Notifications turned on in the web app's Settings. */
    static void enable(Context c, String id) {
        if (id == null || !id.matches("[0-9a-f-]{36}")) return;
        prefs(c).edit().putString("id", id).apply();
        schedule(c);
    }

    static void disable(Context c) {
        prefs(c).edit().remove("id").apply();
        WorkManager.getInstance(c).cancelUniqueWork(WORK);
    }

    /** Every 15 minutes (Android's minimum) while online; survives reboots. */
    static void schedule(Context c) {
        if (!on(c)) return;
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(Job.class, 15, TimeUnit.MINUTES)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req);
    }

    /** Collects and shows waiting notifications. Blocking: off the main thread. */
    static void run(Context c) {
        String id = prefs(c).getString("id", null);
        if (id == null || !ServerPrefs.configured(c)) return;
        String base = ServerPrefs.pick(c);
        if (base == null) return;      // no address proves to be this app's server
        HttpURLConnection conn = null;
        try {
            String endpoint = URLEncoder.encode("opentb-app:" + id, "UTF-8");
            conn = (HttpURLConnection) new URL(base + "/api/v1/push/inbox?endpoint=" + endpoint).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            int code = conn.getResponseCode();
            if (code == 404) { disable(c); return; }   // the server forgot this phone
            if (code != 200) return;
            JSONArray list = new JSONObject(read(conn.getInputStream())).getJSONArray("messages");
            for (int i = 0; i < list.length(); i++) show(c, list.getJSONObject(i));
        } catch (Exception e) {
            Log.w("OpenTB", "notification check failed", e);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void show(Context c, JSONObject m) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        boolean problem = "high".equals(m.optString("urgency"));
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL_PROBLEMS,
                    c.getString(R.string.channel_problems), NotificationManager.IMPORTANCE_HIGH));
            nm.createNotificationChannel(new NotificationChannel(CHANNEL_OTHER,
                    c.getString(R.string.channel_other), NotificationManager.IMPORTANCE_DEFAULT));
        }
        String tag = m.optString("tag", "opentb");
        Intent open = new Intent(c, MainActivity.class)
                .putExtra(EXTRA_PATH, m.optString("url", "/"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, tag.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String body = m.optString("body", "");
        Notification n = new Notification.Builder(c, problem ? CHANNEL_PROBLEMS : CHANNEL_OTHER)
                .setSmallIcon(R.drawable.ic_notify)
                .setColor(0xFF33AA44)
                .setContentTitle(m.optString("title", "OpenTB"))
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();
        try {
            nm.notify(tag, 1, n);
        } catch (SecurityException e) {
            Log.w("OpenTB", "notifications not allowed", e);   // permission refused on Android 13+
        }
    }

    private static String read(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        return out.toString(StandardCharsets.UTF_8.name());
    }

    /** The background job WorkManager runs. */
    public static class Job extends Worker {
        public Job(Context c, WorkerParameters p) { super(c, p); }

        @Override
        public Result doWork() {
            run(getApplicationContext());
            return Result.success();
        }
    }
}
