package ro.opentb.app;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * The phone's own weather app, for the weather strip on the map, when no
 * app answers to CATEGORY_APP_WEATHER (most phones, Samsung's included).
 * Looks through the home-screen apps (AndroidManifest <queries>): first
 * the weather apps phone makers ship, then a built-in app called Weather,
 * then any app called so, then the weather in the Google app.
 */
final class WeatherApp {
    /** Weather apps phones come with, by maker. */
    private static final List<String> KNOWN = Arrays.asList(
            "com.sec.android.daemonapp",            // Samsung
            "com.google.android.apps.weather",      // Pixel
            "com.miui.weather2",                    // Xiaomi
            "com.huawei.android.totemweather",      // Huawei
            "com.hihonor.android.totemweather",     // Honor
            "com.oplus.weather",                    // Oppo, OnePlus, Realme
            "com.coloros.weather2",
            "net.oneplus.weather",
            "com.vivo.weather",
            "com.motorola.timeweatherwidget",       // Motorola
            "com.nothing.weather",                  // Nothing
            "com.asus.weathertime");                // Asus

    private WeatherApp() { }

    static boolean open(Activity a) {
        // Motorola phones: Moto Widget's forecast screen, rather than its main page.
        if (start(a, new Intent("com.motorola.commandcenter.action.START_WEATHER_APPLICATION")
                .setPackage("com.motorola.timeweatherwidget"))) {
            return true;
        }
        PackageManager pm = a.getPackageManager();
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(home, 0);
        ResolveInfo best = null;
        int bestRank = Integer.MAX_VALUE;
        for (ResolveInfo r : apps) {
            String pkg = r.activityInfo.packageName;
            if (pkg.equals(a.getPackageName())) continue;
            int rank;
            int known = KNOWN.indexOf(pkg);
            if (known >= 0) rank = known;
            else if (!looksLikeWeather(pkg, String.valueOf(r.loadLabel(pm)))) continue;
            else rank = (r.activityInfo.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0 ? 100 : 200;
            if (rank < bestRank) {
                best = r;
                bestRank = rank;
            }
        }
        if (best != null && start(a, new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setComponent(new ComponentName(best.activityInfo.packageName, best.activityInfo.name)))) {
            return true;
        }
        // Phones whose weather lives in the Google app (no icon of its own).
        return start(a, new Intent(Intent.ACTION_VIEW, Uri.parse("dynact://velour/weather/ProxyActivity"))
                .setComponent(new ComponentName("com.google.android.googlequicksearchbox",
                        "com.google.android.apps.gsa.velour.DynamicActivityTrampoline")));
    }

    private static boolean looksLikeWeather(String pkg, String label) {
        String l = label.toLowerCase(Locale.ROOT);
        return pkg.toLowerCase(Locale.ROOT).contains("weather")
                || l.contains("weather") || l.contains("vremea") || l.contains("meteo");
    }

    private static boolean start(Activity a, Intent i) {
        try {
            a.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
