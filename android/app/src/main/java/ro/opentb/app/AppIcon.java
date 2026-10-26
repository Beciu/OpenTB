package ro.opentb.app;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

/**
 * The home-screen icon follows the logo picked in the web app's Settings
 * (A, B, C or D): each is a launcher entry (activity-alias IconA…IconD in
 * the manifest) and only the chosen one is enabled. Switched when the user
 * leaves the app, since switching while it's in front can close it on
 * some launchers, or by {@link #restart}.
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
        String want = wanted(c);
        if (want == null) return;
        // The new one first, so there's never a moment with no icon.
        enable(c, want);
        disableOthers(c, want);
    }

    /**
     * Settings' Restart OpenTB button: turns the new icon on and restarts
     * the app from it (RestartActivity). The old icon goes off only once
     * the app runs from the new one ({@link #settle}): turning it off first
     * makes Android close the task it started, the restarted app with it.
     * MainActivity is singleTask, so the old task must be gone before the
     * app opens again, or Android hands the launch back to it: the
     * restarter gets a task of its own and this one is removed.
     */
    static void restart(Activity a) {
        String want = wanted(a);
        Intent i = new Intent(a, RestartActivity.class)
                .putExtra(RestartActivity.EXTRA_PID, android.os.Process.myPid())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (want != null) {
            enable(a, want);
            i.putExtra(RestartActivity.EXTRA_TARGET, alias(a, want).getClassName())
                    .addFlags(Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
        }
        a.startActivity(i);
        if (want != null) a.finishAndRemoveTask();
    }

    /** Once the app runs from the chosen icon, the other icons go off. */
    static void settle(Activity a) {
        String want = wanted(a);
        if (want != null && alias(a, want).equals(a.getComponentName())) disableOthers(a, want);
    }

    private static String wanted(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("want", null);
    }

    private static void enable(Context c, String style) {
        PackageManager pm = c.getPackageManager();
        ComponentName target = alias(c, style);
        if (pm.getComponentEnabledSetting(target) != PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
            pm.setComponentEnabledSetting(target, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
        }
    }

    private static void disableOthers(Context c, String want) {
        PackageManager pm = c.getPackageManager();
        for (String s : STYLES) {
            if (s.equals(want)) continue;
            ComponentName other = alias(c, s);
            if (pm.getComponentEnabledSetting(other) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
                pm.setComponentEnabledSetting(other, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
        }
    }

    private static ComponentName alias(Context c, String style) {
        return new ComponentName(c, "ro.opentb.app.Icon" + style.toUpperCase());
    }
}
