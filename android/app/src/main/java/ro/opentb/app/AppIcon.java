package ro.opentb.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;

/**
 * The home-screen icon follows the logo picked in the web app's Settings
 * (A, B, C or D): each is a launcher entry (activity-alias IconA…IconD in
 * the manifest) and only the chosen one is enabled. Switched when the user
 * leaves the app, since switching while it's in front can close it on
 * some launchers.
 */
final class AppIcon {
    private static final String[] STYLES = { "a", "b", "c", "d" };
    private static final String PREFS = "icon";

    private AppIcon() {}

    /** Remembers the logo to use; applied by {@link #apply}. */
    static void want(Context c, String style) {
        for (String s : STYLES) {
            if (s.equals(style)) {
                c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("want", style).apply();
                return;
            }
        }
    }

    static void apply(Context c) {
        String want = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("want", null);
        if (want == null) return;
        PackageManager pm = c.getPackageManager();
        ComponentName target = alias(c, want);
        if (pm.getComponentEnabledSetting(target) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return;
        // The new one first, so there's never a moment with no icon.
        pm.setComponentEnabledSetting(target, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
        for (String s : STYLES) {
            if (!s.equals(want)) {
                pm.setComponentEnabledSetting(alias(c, s), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
        }
    }

    private static ComponentName alias(Context c, String style) {
        return new ComponentName(c, "ro.opentb.app.Icon" + style.toUpperCase());
    }
}
