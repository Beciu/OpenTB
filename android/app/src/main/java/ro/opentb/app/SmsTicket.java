package ro.opentb.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.telephony.SmsManager;
import android.telephony.SmsMessage;
import android.widget.CheckBox;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * SMS tickets sent by the app itself (the web app's lib/smsTicket), so the
 * page can tell a bought ticket from a slip of the finger without reading
 * any message: Android reports whether the SMS left the phone and, where
 * the network says so, whether it reached STB.
 *
 * Only STB's own number and its ticket codes can be sent, and only after
 * the app's own dialog says what will be sent and where; nothing the page
 * sends can change the number or the text beyond those codes. The rider
 * can pick the SMS app instead, and is sent there if the SMS permission is
 * refused.
 *
 * The rider may tick "Don't ask again" in that dialog: tickets then go at
 * a tap. Even then the dialog comes back for an SMS within 30 s of the
 * last one, so a page can't buy tickets in a loop.
 *
 * The page asks through prompt() (MainActivity.Prompts): "sms/send" starts
 * one, "sms/status" reads how it went, "sms/noask" says whether the dialog
 * is skipped ("on"/"off") and "sms/askagain" brings it back.
 */
final class SmsTicket {
    static final int REQ_SMS = 5;
    private static final String NUMBER = "7458";
    private static final Set<String> TEXTS = new HashSet<>(Arrays.asList("C", "AB1", "AB3", "AB7", "AB3 DA", "AB7 DA"));
    private static final String ACTION_SENT = "ro.opentb.app.SMS_SENT";
    private static final String ACTION_DELIVERED = "ro.opentb.app.SMS_DELIVERED";
    private static final String PREFS = "sms", NO_ASK = "no_ask", LAST = "last_send";
    private static final long REPEAT_ASK_MS = 30_000;

    private final Activity a;
    /** id → how it went; the last few only. */
    private final Map<String, JSONObject> status = new LinkedHashMap<String, JSONObject>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, JSONObject> e) { return size() > 20; }
    };
    private String waitingId, waitingText;   // waiting for the SMS permission
    private BroadcastReceiver receiver;
    private int requestCode;

    SmsTicket(Activity a) { this.a = a; }

    /** The page's question ("sms/send?…" or "sms/status?…"); the answer goes back as the prompt's text. */
    String answer(String path) {
        Uri u = Uri.parse("opentb-app://" + path);
        String what = (u.getHost() == null ? "" : u.getHost()) + (u.getPath() == null ? "" : u.getPath());
        if (what.equals("sms/noask")) return prefs().getBoolean(NO_ASK, false) ? "on" : "off";
        if (what.equals("sms/askagain")) { prefs().edit().putBoolean(NO_ASK, false).apply(); return "ok"; }
        String id = u.getQueryParameter("id");
        if (id == null || !id.matches("[A-Za-z0-9]{1,40}")) return "bad";
        if (what.equals("sms/status")) {
            JSONObject s = status.get(id);
            return s == null ? "{\"state\":\"unknown\"}" : s.toString();
        }
        if (!what.equals("sms/send")) return "bad";
        String text = u.getQueryParameter("text");
        if (text == null || !TEXTS.contains(text)) return "bad";
        set(id, "asking", null);
        a.runOnUiThread(() -> ask(id, text));
        return "asked";
    }

    private SharedPreferences prefs() { return a.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private void ask(String id, String text) {
        long since = System.currentTimeMillis() - prefs().getLong(LAST, 0);
        if (prefs().getBoolean(NO_ASK, false) && (since < 0 || since >= REPEAT_ASK_MS)) {
            send(id, text);
            return;
        }
        CheckBox noAsk = new CheckBox(a);
        noAsk.setText(R.string.sms_no_ask);
        FrameLayout box = new FrameLayout(a);
        int pad = Math.round(20 * a.getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(noAsk);
        new AlertDialog.Builder(a)
                .setTitle(a.getString(R.string.sms_title, text, NUMBER))
                .setMessage(R.string.sms_text)
                .setView(box)
                .setPositiveButton(R.string.sms_send, (d, w) -> {
                    if (noAsk.isChecked()) prefs().edit().putBoolean(NO_ASK, true).apply();
                    send(id, text);
                })
                .setNeutralButton(R.string.sms_use_app, (d, w) -> openSmsApp(id, text, null))
                .setNegativeButton(R.string.prompt_cancel, (d, w) -> set(id, "cancelled", null))
                .setOnCancelListener(d -> set(id, "cancelled", null))
                .show();
    }

    private void send(String id, String text) {
        if (!a.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)) {
            set(id, "failed", "no-phone");
            return;
        }
        if (a.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            waitingId = id;
            waitingText = text;
            a.requestPermissions(new String[] { Manifest.permission.SEND_SMS }, REQ_SMS);
            return;
        }
        listen();
        prefs().edit().putLong(LAST, System.currentTimeMillis()).apply();
        try {
            SmsManager sm = Build.VERSION.SDK_INT >= 31 ? a.getSystemService(SmsManager.class) : SmsManager.getDefault();
            sm.sendTextMessage(NUMBER, null, text, report(ACTION_SENT, id), report(ACTION_DELIVERED, id));
            set(id, "sending", null);
        } catch (Exception e) {
            set(id, "failed", "error");
        }
    }

    /** MainActivity.onRequestPermissionsResult for REQ_SMS. */
    void onPermission(boolean granted) {
        String id = waitingId, text = waitingText;
        waitingId = null;
        waitingText = null;
        if (id == null) return;
        if (granted) send(id, text);
        else openSmsApp(id, text, "denied");   // refused, or held back by Android (restricted settings)
    }

    /** The phone's messages app with the text written; `why` says why it isn't the app sending it. */
    private void openSmsApp(String id, String text, String why) {
        set(id, "messages", why);
        Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + NUMBER)).putExtra("sms_body", text);
        try {
            a.startActivity(i);
        } catch (Exception e) {
            set(id, "failed", "no-phone");
        }
    }

    private PendingIntent report(String action, String id) {
        Intent i = new Intent(action).setPackage(a.getPackageName()).putExtra("id", id);
        return PendingIntent.getBroadcast(a, ++requestCode, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
    }

    private void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                String id = i.getStringExtra("id");
                if (id == null) return;
                if (ACTION_SENT.equals(i.getAction())) {
                    int r = getResultCode();
                    if (r == Activity.RESULT_OK) set(id, "sent", null);
                    else set(id, "failed", sendError(r));
                } else if (ACTION_DELIVERED.equals(i.getAction())) {
                    // TP-Status from the network: 0x00–0x1F done, 0x20+ still trying, 0x40+ failed.
                    int st = -1;
                    byte[] pdu = i.getByteArrayExtra("pdu");
                    if (pdu != null) {
                        try { st = SmsMessage.createFromPdu(pdu, i.getStringExtra("format")).getStatus(); }
                        catch (Exception ignored) { }
                    }
                    JSONObject cur = status.get(id);
                    if (st >= 0 && st < 0x20 && cur != null && !"failed".equals(cur.optString("state"))) {
                        set(id, "delivered", null);
                    }
                }
            }
        };
        IntentFilter f = new IntentFilter();
        f.addAction(ACTION_SENT);
        f.addAction(ACTION_DELIVERED);
        if (Build.VERSION.SDK_INT >= 33) a.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else a.registerReceiver(receiver, f);
    }

    private static String sendError(int r) {
        switch (r) {
            case SmsManager.RESULT_ERROR_NO_SERVICE: return "no-service";
            case SmsManager.RESULT_ERROR_RADIO_OFF: return "radio-off";
            case 7: case 8: return "short-code-blocked";   // RESULT_ERROR_SHORT_CODE_(NOT|NEVER)_ALLOWED
            default: return "error-" + r;
        }
    }

    private void set(String id, String state, String error) {
        try {
            JSONObject j = new JSONObject().put("state", state).put("at", System.currentTimeMillis());
            if (error != null) j.put("error", error);
            synchronized (status) { status.put(id, j); }
        } catch (Exception ignored) { }
    }

    void close() {
        if (receiver != null) {
            try { a.unregisterReceiver(receiver); } catch (Exception ignored) { }
            receiver = null;
        }
    }
}
