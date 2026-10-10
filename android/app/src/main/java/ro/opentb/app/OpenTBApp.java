package ro.opentb.app;

import android.app.Application;
import android.content.Context;
import android.net.Uri;
import android.util.Log;

import org.mozilla.geckoview.GeckoRuntime;
import org.mozilla.geckoview.GeckoRuntimeSettings;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** Holds the one browser engine (GeckoRuntime) the app may create. */
public class OpenTBApp extends Application {
    private static GeckoRuntime runtime;
    /** The home host the running engine treats as secure (see below). */
    static String secureHost = "";

    static synchronized GeckoRuntime runtime(Context c) {
        if (runtime == null) {
            GeckoRuntimeSettings settings = new GeckoRuntimeSettings.Builder()
                    // The page's console messages go to logcat (tag "GeckoConsole").
                    .consoleOutput(true)
                    .configFilePath(writeConfig(c))
                    .build();
            runtime = GeckoRuntime.create(c.getApplicationContext(), settings);
        }
        return runtime;
    }

    /**
     * Engine preferences. A home server is usually plain http on the local
     * network, which browsers don't treat as secure, so location and the
     * offline cache wouldn't work there: the home address the user entered
     * (and only it) is treated as secure. Read once, when the engine starts.
     */
    private static String writeConfig(Context c) {
        String host = Uri.parse(ServerPrefs.home(c)).getHost();
        secureHost = host == null ? "" : host;
        File f = new File(c.getFilesDir(), "geckoview-config.yaml");
        // Treating an http host as secure makes its own images "mixed
        // content", which the engine would upgrade to https (that the home
        // server doesn't have): keep them on http.
        String yaml = "prefs:\n"
                + "  dom.securecontext.allowlist: \"" + secureHost.replace("\"", "") + "\"\n"
                + "  security.mixed_content.upgrade_display_content: false\n"
                + "  security.mixed_content.upgrade_display_content.image: false\n"
                + "  security.mixed_content.upgrade_display_content.audio: false\n"
                + "  security.mixed_content.upgrade_display_content.video: false\n"
                // A server that doesn't answer (a closed port drops the
                // connection silently) gives up after 15 s, not 90.
                + "  network.http.connection-timeout: 15\n";
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(yaml.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            Log.w("OpenTB", "couldn't write the engine config", e);
        }
        return f.getAbsolutePath();
    }
}
