package ro.opentb.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Process;

/**
 * Restarts the app (the browser engine reads its settings only when it
 * starts). Runs in its own process (":restart" in the manifest): it ends the
 * main process, opens the app again and ends itself. A visible activity may
 * start the app, which a closed app can no longer do on Android 10+.
 */
public class RestartActivity extends Activity {
    static final String EXTRA_PID = "pid";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        int pid = getIntent().getIntExtra(EXTRA_PID, -1);
        if (pid > 0) Process.killProcess(pid);
        Intent again = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (again != null) {
            again.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(again);
        }
        finish();
        Runtime.getRuntime().exit(0);
    }
}
