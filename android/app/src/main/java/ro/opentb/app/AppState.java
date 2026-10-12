package ro.opentb.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

/**
 * The page's favourites and settings, carried between the server's two
 * addresses. The engine keeps a separate storage per address, so without
 * this a stop starred on the home Wi-Fi was missing over the internet
 * address. The page sends its copy whenever it changes (opentb-app://state,
 * see frontend lib/appState.ts); the newest one is kept here and handed to
 * whichever address the app opens next, in the #fragment.
 */
final class AppState {
    private static final String PREFS = "app_state";
    private AppState() {}

    /** Keeps the page's copy if it's newer than the one already kept. */
    static void offer(Context c, String json) {
        if (json == null || json.isEmpty() || json.length() > 200_000) return;
        long at;
        try {
            at = new JSONObject(json).optLong("at", 0);
        } catch (Exception e) {
            return;
        }
        SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (at < p.getLong("at", 0)) return;
        // commit(), not apply(): on disk before the app can be swiped away.
        p.edit().putLong("at", at).putString("json", json).commit();
    }

    /** The newest copy, or null before any page has sent one. */
    static String get(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("json", null);
    }
}
