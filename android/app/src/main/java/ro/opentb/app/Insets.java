package ro.opentb.app;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;

/**
 * Android 15+ draws apps edge to edge, under the status bar, the navigation
 * bar and the keyboard: pad the screen by their size so nothing hides behind
 * them. Older Android versions already do this (the padding is then 0).
 */
final class Insets {
    private Insets() {}

    static void fitSystemBars(Activity a) {
        if (Build.VERSION.SDK_INT < 30) return;
        View content = a.findViewById(android.R.id.content);
        content.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsets.CONSUMED;
        });
        content.requestApplyInsets();
    }
}
