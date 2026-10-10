package ro.opentb.app;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.EditText;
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
        if (h == null || n == null) { status.setText(R.string.setup_bad_url); return null; }
        if (h.isEmpty() && n.isEmpty()) { status.setText(R.string.setup_need_one); return null; }
        home.setText(h);
        net.setText(n);
        return new String[] { h, n };
    }

    private void test() {
        String[] a = read();
        if (a == null) return;
        status.setText(R.string.setup_testing);
        io.execute(() -> {
            String h = line(R.string.setup_home_short, a[0]);
            String n = line(R.string.setup_net_short, a[1]);
            main.post(() -> status.setText(h + "\n" + n));
        });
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
