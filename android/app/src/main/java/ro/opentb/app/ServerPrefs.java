package ro.opentb.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;

/**
 * The two server addresses the user gave: one for the home network, one
 * for the internet. Either may be empty, not both.
 */
final class ServerPrefs {
    private static final String FILE = "servers";
    private static final String HOME = "home";
    private static final String NET = "net";
    // The server's public key, kept the first time it proved it (see verify).
    private static final String KEY = "key";

    private ServerPrefs() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String home(Context c) { return prefs(c).getString(HOME, ""); }
    static String net(Context c) { return prefs(c).getString(NET, ""); }

    static boolean configured(Context c) {
        return !home(c).isEmpty() || !net(c).isEmpty();
    }

    /**
     * commit(), not apply(): a new home address restarts the app at once
     * (MainActivity.restartIfHomeChanged ends this process), and apply()'s
     * write to disk hadn't happened yet, so the old addresses came back.
     */
    static void save(Context c, String home, String net) {
        SharedPreferences.Editor e = prefs(c).edit().putString(HOME, home).putString(NET, net);
        // New addresses may be a new server: learn its key again.
        if (!home.equals(home(c)) || !net.equals(net(c))) e.remove(KEY);
        e.commit();
    }

    /**
     * Tidies what was typed: trims, drops a trailing slash, and adds the
     * scheme when it was left out (http:// for a local address, https://
     * otherwise). Returns null when it still isn't an http(s) address.
     */
    static String normalize(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) return "";
        if (!s.contains("://")) s = (looksLocal(s) ? "http://" : "https://") + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        Uri u = Uri.parse(s);
        String scheme = u.getScheme();
        if (scheme == null || !(scheme.equals("http") || scheme.equals("https"))) return null;
        if (u.getHost() == null || u.getHost().isEmpty()) return null;
        return s;
    }

    /**
     * Whether a scheme-less address is a machine on the local network, which
     * almost always serves plain http. A name with no dot in it ("pi2w",
     * "beciunas") is a LAN hostname: guessing https for those sent people to
     * a port that isn't listening and then told them the server was down.
     */
    private static boolean looksLocal(String s) {
        String h = s.split("[:/]")[0].toLowerCase();
        if (h.isEmpty()) return false;
        if (!h.contains(".")) return true;                       // single-label LAN name
        for (String suffix : new String[]{".local", ".lan", ".home", ".internal", ".localdomain"}) {
            if (h.endsWith(suffix)) return true;
        }
        return h.equals("localhost") || h.startsWith("192.168.") || h.startsWith("10.")
                || h.startsWith("127.") || h.matches("172\\.(1[6-9]|2\\d|3[01])\\..*");
    }

    /** Whether an OpenTB server answers at this address (a short API call). */
    static boolean reachable(String base, int timeoutMs) {
        if (base == null || base.isEmpty()) return false;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(base + "/api/v1/ac-reports/sharing").openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(true);
            if (conn.getResponseCode() != 200) return false;
            byte[] buf = new byte[512];
            int n;
            try (InputStream in = conn.getInputStream()) { n = in.read(buf); }
            return n > 0 && new String(buf, 0, n, StandardCharsets.UTF_8).contains("\"shared\"");
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * The public key of the server at this address, once it has signed a
     * fresh random nonce with it (backend GET /api/v1/server/identity):
     * base64 SPKI. "" for an older server without that call that still
     * answers as OpenTB; null when nothing proves to be an OpenTB server.
     */
    static String identity(String base, int timeoutMs) {
        if (base == null || base.isEmpty()) return null;
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        StringBuilder nonce = new StringBuilder();
        for (byte b : raw) nonce.append(String.format("%02x", b));
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(base + "/api/v1/server/identity?nonce=" + nonce).openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setInstanceFollowRedirects(false);
            int code = conn.getResponseCode();
            if (code == 404) return reachable(base, timeoutMs) ? "" : null;
            if (code != 200) return null;
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[1024];
                for (int n; (n = in.read(buf)) > 0 && body.size() < 8192; ) body.write(buf, 0, n);
            }
            JSONObject j = new JSONObject(body.toString("UTF-8"));
            String key = j.getString("key");
            PublicKey pub = KeyFactory.getInstance("EC")
                    .generatePublic(new X509EncodedKeySpec(android.util.Base64.decode(key, android.util.Base64.DEFAULT)));
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initVerify(pub);
            s.update(("opentb-server-identity:" + nonce).getBytes(StandardCharsets.UTF_8));
            return s.verify(android.util.Base64.decode(j.getString("sig"), android.util.Base64.DEFAULT)) ? key : null;
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * Whether the server at this address is this app's server: it proves
     * the key kept the first time (trust on first use; addresses saved
     * again forget it). Only then does the app hand it the page's settings,
     * admin key and device id. A machine that merely sits at the same home
     * address on another network (192.168.x.y is everywhere) can't.
     */
    static boolean verify(Context c, String base, int timeoutMs) {
        String key = identity(base, timeoutMs);
        if (key == null) return false;
        String kept = prefs(c).getString(KEY, "");
        if (kept.isEmpty()) {
            if (!key.isEmpty()) prefs(c).edit().putString(KEY, key).commit();
            return true;    // first sight, or a server too old to prove itself
        }
        return kept.equals(key);
    }

    /** Whether something answers at this address, but not with the kept key. */
    static boolean wrongServer(Context c, String base, int timeoutMs) {
        String kept = prefs(c).getString(KEY, "");
        if (kept.isEmpty() || base == null || base.isEmpty()) return false;
        String key = identity(base, timeoutMs);
        return key != null ? !key.equals(kept) : reachable(base, timeoutMs);
    }

    /**
     * The address to use right now: the internet one whenever it answers
     * (the user's choice: one address everywhere, the home one only as a
     * backup), otherwise the home one if that answers (the internet is down,
     * or the server isn't open to it yet). Either must prove it is this
     * app's server (verify). null when neither does: the "can't reach"
     * screen explains. Blocks for up to ~8 s: call off the main thread.
     */
    static String pick(Context c) {
        String home = home(c), net = net(c);
        if (!net.isEmpty() && verify(c, net, home.isEmpty() ? 8000 : 4000)) return net;
        if (!home.isEmpty() && verify(c, home, net.isEmpty() ? 8000 : 1500)) return home;
        return null;
    }

    /** Whether a URL belongs to one of the configured servers. */
    static boolean isServer(Context c, String url) {
        return sameOrigin(url, home(c)) || sameOrigin(url, net(c));
    }

    private static boolean sameOrigin(String url, String base) {
        if (base == null || base.isEmpty() || url == null) return false;
        Uri a = Uri.parse(url), b = Uri.parse(base);
        return a.getScheme() != null && a.getScheme().equals(b.getScheme())
                && a.getHost() != null && a.getHost().equalsIgnoreCase(b.getHost())
                && port(a) == port(b);
    }

    private static int port(Uri u) {
        if (u.getPort() != -1) return u.getPort();
        return "https".equals(u.getScheme()) ? 443 : 80;
    }
}
