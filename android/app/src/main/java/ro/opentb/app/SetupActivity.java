package ro.opentb.app;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Asks for the server addresses: on first start, from the web app's
 * Settings, or from the "can't reach the server" screen.
 */
public class SetupActivity extends Activity {
    private EditText home, net;
    private TextView status;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_setup);
        Insets.fitSystemBars(this);
        home = findViewById(R.id.home_url);
        net = findViewById(R.id.net_url);
        status = findViewById(R.id.status);
        home.setText(ServerPrefs.home(this));
        net.setText(ServerPrefs.net(this));
        findViewById(R.id.test).setOnClickListener(v -> test());
        findViewById(R.id.save).setOnClickListener(v -> save());
    }

    /** The two addresses as typed, tidied; null (with a message) if invalid. */
    private String[] read() {
        String h = ServerPrefs.normalize(home.getText().toString());
        String n = ServerPrefs.normalize(net.getText().toString());
        if (h == null || n == null) { say(R.string.setup_bad_url, true); return null; }
        if (h.isEmpty() && n.isEmpty()) { say(R.string.setup_need_one, true); return null; }
        home.setText(h);
        net.setText(n);
        return new String[] { h, n };
    }

    private void test() {
        String[] a = read();
        if (a == null) return;
        say(R.string.setup_testing, false);
        io.execute(() -> {
            String h = line(R.string.setup_home_short, a[0]);
            String n = line(R.string.setup_net_short, a[1]);
            main.post(() -> {
                status.setTextColor(getColor(R.color.text1));
                status.setText(h + "\n" + n);
                showMessage();
            });
        });
    }

    /** One message under the fields; something the user got wrong is red. */
    private void say(int res, boolean error) {
        status.setTextColor(getColor(error ? R.color.bad : R.color.text1));
        status.setText(res);
        showMessage();
    }

    /**
     * The message grows the page, which pushed Test and Save off the bottom
     * edge: scroll down so the message and the buttons are both in view.
     */
    private void showMessage() {
        ScrollView scroll = findViewById(R.id.scroll);
        if (scroll != null) scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
    }

    private String line(int label, String url) {
        String state = url.isEmpty() ? getString(R.string.setup_empty)
                : ServerPrefs.reachable(url, 3000) ? getString(R.string.setup_ok)
                : getString(R.string.setup_fail);
        return getString(label) + ": " + state;
    }

    private void save() {
        String[] a = read();
        if (a == null) return;
        ServerPrefs.save(this, a[0], a[1]);
        setResult(RESULT_OK);
        finish();
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }
}
