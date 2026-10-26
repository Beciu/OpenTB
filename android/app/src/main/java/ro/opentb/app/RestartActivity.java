package ro.opentb.app;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import java.util.List;

/**
 * Restarts the app (the browser engine reads its settings only when it
 * starts). Runs in its own process (":restart" in the manifest): it ends the
 * main process, opens the app again and ends itself. A visible activity may
 * start the app, which a closed app can no longer do on Android 10+.
 */
public class RestartActivity extends Activity {
    static final String EXTRA_PID = "pid";
    /** The launcher entry to open again (a new logo's icon), else the current one. */
    static final String EXTRA_TARGET = "target";
    private static final long WAIT_MS = 3000, STEP_MS = 100, AFTER_MS = 300;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        int pid = getIntent().getIntExtra(EXTRA_PID, -1);
        if (pid > 0) Process.killProcess(pid);
        String target = getIntent().getStringExtra(EXTRA_TARGET);
        if (target == null) {
            Intent again = getPackageManager().getLaunchIntentForPackage(getPackageName());
            if (again != null) {
                startActivity(again.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
            }
            finish();
            Runtime.getRuntime().exit(0);
            return;
        }
        // From a new icon: the old app (singleTask) must be fully gone first,
        // or Android hands the launch to it as it dies. AppIcon.restart has
        // already removed its task; wait for its process to end too.
        Intent again = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setClassName(this, target)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        Handler h = new Handler(Looper.getMainLooper());
        long until = System.currentTimeMillis() + WAIT_MS;
        h.post(new Runnable() {
            @Override public void run() {
                if (alive(pid) && System.currentTimeMillis() < until) { h.postDelayed(this, STEP_MS); return; }
                h.postDelayed(() -> {
                    startActivity(again);
                    finishAndRemoveTask();
                    Runtime.getRuntime().exit(0);
                }, AFTER_MS);
            }
        });
    }

    private boolean alive(int pid) {
        if (pid <= 0) return false;
        List<ActivityManager.RunningAppProcessInfo> ps =
                ((ActivityManager) getSystemService(ACTIVITY_SERVICE)).getRunningAppProcesses();
        if (ps != null) for (ActivityManager.RunningAppProcessInfo p : ps) if (p.pid == pid) return true;
        return false;
    }
}
