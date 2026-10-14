package ro.opentb.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * The two server addresses the user gave: one for the home network, one
 * for the internet. Either may be empty, not both.
 */
final class ServerPrefs {
    private static final String FILE = "servers";
    private static final String HOME = "home";
    private static final String NET = "net";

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
        prefs(c).edit().putString(HOME, home).putString(NET, net).commit();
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
     * The address to use right now: the internet one whenever it answers
     * (the user's choice: one address everywhere, the home one only as a
     * backup), otherwise the home one if that answers (the internet is down,
     * or the server isn't open to it yet). When neither answers, the
     * internet one, so the "can't reach" screen explains the right thing.
     * Blocks for up to ~5.5 s: call off the main thread.
     */
    static String pick(Context c) {
        String home = home(c), net = net(c);
        if (net.isEmpty()) return home;
        if (home.isEmpty()) return net;
        if (reachable(net, 4000)) return net;
        return reachable(home, 1500) ? home : net;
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
