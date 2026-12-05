package ro.opentb.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.mozilla.geckoview.AllowOrDeny;
import org.mozilla.geckoview.GeckoResult;
import org.mozilla.geckoview.GeckoSession;
import org.mozilla.geckoview.GeckoSession.PermissionDelegate.ContentPermission;
import org.mozilla.geckoview.GeckoSession.PromptDelegate;
import org.mozilla.geckoview.GeckoSessionSettings;
import org.mozilla.geckoview.GeckoView;
import org.mozilla.geckoview.WebRequestError;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Shows the OpenTB server's web app in GeckoView. Picks the home or the
 * internet address (ServerPrefs), switches when the network changes, opens
 * links to other sites in the phone's own apps, and asks for the server
 * addresses on first start or from the web app's Settings
 * ("opentb-app://settings").
 */
public class MainActivity extends Activity {
    private static final int REQ_SETUP = 1;
    private static final int REQ_PERMS = 2;
    private static final int REQ_NOTIFY = 3;
    private static final int REQ_FILES = 4;
    static final String APP_SCHEME = "opentb-app:";

    private GeckoSession session;
    private View offline;
    private View loading;
    private static final long LOAD_TIMEOUT_MS = 45_000;
    /** No page after 45 s (the engine itself gives up on a dead server after 15 s): show "can't reach the server" instead of waiting. */
    private final Runnable loadTimeout = () -> {
        if (loading.getVisibility() != View.VISIBLE) return;
        if (session != null) session.stop();
        showOffline();
    };
    private String base;          // the server address in use
    private String currentUrl;    // the page showing now
    private boolean blanked;      // showing about:blank: no address proved to be the server (connect)
    private String openPath;      // a page to open next (from a notification)

    // A path from an intent, without any #fragment: the page reads its own
    // commands (#opentb-state=, #opentb-id=) from there, and only the app
    // may add them.
    private static String pathOnly(String p) {
        if (p == null || !p.startsWith("/")) return null;
        int i = p.indexOf('#');
        return i >= 0 ? p.substring(0, i) : p;
    }
    private String adminLink;     // an admin link code to hand the page (opentb://admin-link)
    private boolean sentName;     // the phone's name went to the page
    private boolean canGoBack;
    private GeckoSession.PermissionDelegate.Callback pendingPerms;
    // The page's file picker waiting for the phone's (Prompts.onFilePrompt).
    private PromptDelegate.FilePrompt filePrompt;
    private GeckoResult<PromptDelegate.PromptResponse> fileResult;
    private boolean checkedLocation;   // asked about Location once this open
    private ConnectivityManager.NetworkCallback netCallback;
    private BroadcastReceiver saverReceiver;   // battery saver switched on or off
    private OnBackInvokedCallback backCallback;
    private SmsTicket sms;   // SMS tickets the app sends itself

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.activity_main);
        sms = new SmsTicket(this);
        Insets.fitSystemBars(this);
        offline = findViewById(R.id.offline);
        loading = findViewById(R.id.loading);
        findViewById(R.id.offline_retry).setOnClickListener(v -> connect(true));
        findViewById(R.id.offline_change).setOnClickListener(v -> openSetup());

        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = this::goBack;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        }

        netCallback = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { main.postDelayed(() -> connect(false), 1500); }
            @Override public void onLost(Network n) { main.postDelayed(() -> connect(false), 1500); }
        };
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm != null) cm.registerDefaultNetworkCallback(netCallback);

        // Battery saver switched on or off: the page hears it at once
        // (sendSaver), and stops keeping the GPS on between its pages.
        saverReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) { sendSaver(); }
        };
        IntentFilter saverFilter = new IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(saverReceiver, saverFilter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(saverReceiver, saverFilter);

        openPath = pathOnly(getIntent().getStringExtra(PushCheck.EXTRA_PATH));
        adminLink = adminLinkCode(getIntent());
        if (adminLink != null) openPath = ADMIN_PAGE;
        if (ServerPrefs.configured(this)) { startBrowser(); connect(true); }
        else openSetup();
    }

    /**
     * The phone's own name, as set in Android's settings ("Andrei's phone"),
     * or its model when none is set; the web app fills the AC tab's device
     * name with it when that is empty.
     */
    private String deviceName() {
        String n = null;
        try { n = android.provider.Settings.Global.getString(getContentResolver(), android.provider.Settings.Global.DEVICE_NAME); }
        catch (Exception ignored) { }
        if (n == null || n.trim().isEmpty()) {
            String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
            String model = Build.MODEL == null ? "" : Build.MODEL;
            n = model.toLowerCase().startsWith(maker.toLowerCase()) ? model : maker + " " + model;
        }
        return n.trim();
    }

    /**
     * The id the OpenTB server knows this phone by (the web app's
     * lib/deviceId). Neither apps nor web pages can read the MAC address
     * (Android hides it since 6.0), so it is made from Android's own id
     * for this app, which stays the same after clearing the app's data or
     * reinstalling it; hashed, so the server never sees Android's id.
     */
    private String deviceId() {
        try {
            String aid = android.provider.Settings.Secure.getString(getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
            if (aid == null || aid.isEmpty()) return null;
            byte[] h = java.security.MessageDigest.getInstance("SHA-256")
                .digest(("opentb-device:" + aid).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder("a");
            for (int i = 0; i < 16; i++) sb.append(String.format("%02x", h[i]));
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * opentb://admin-link?code=…: the phone's browser handing its admin to
     * the app (the web app's Settings → Admins). The page redeems the code.
     */
    private static final String ADMIN_PAGE = "/settings/admins";
    private static String adminLinkCode(Intent i) {
        Uri d = i == null ? null : i.getData();
        if (d == null || !"opentb".equals(d.getScheme()) || !"admin-link".equals(d.getHost())) return null;
        String code = d.getQueryParameter("code");
        return code != null && code.matches("[A-Za-z0-9-]{12,20}") ? code : null;
    }

    /** A notification tapped, or an admin link opened, while the app is open. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String code = adminLinkCode(intent);
        if (code != null) {
            if (session != null && base != null) session.loadUri(base + ADMIN_PAGE + "#opentb-admin-link=" + Uri.encode(code));
            else { adminLink = code; openPath = ADMIN_PAGE; }
            return;
        }
        String path = pathOnly(intent.getStringExtra(PushCheck.EXTRA_PATH));
        if (path != null && path.startsWith("/") && session != null && base != null) session.loadUri(base + path);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Notifications waiting on the server show as soon as the app opens.
        if (PushCheck.on(this)) {
            PushCheck.schedule(this);
            io.execute(() -> PushCheck.run(this));
        }
        checkLocationOn();
        AppIcon.settle(this);   // after Restart OpenTB, the old icon goes off
        Updater.onResume(this); // back from "Allow from this source": the update goes on
    }

    /**
     * The map finds the phone as soon as it opens; with the phone's Location
     * switched off it never can, and the page can't tell why. Once each time
     * the app opens, offer the switch.
     */
    private void checkLocationOn() {
        if (checkedLocation || session == null) return;
        checkedLocation = true;
        LocationManager lm = getSystemService(LocationManager.class);
        boolean on = lm == null
                || (Build.VERSION.SDK_INT >= 28 ? lm.isLocationEnabled()
                    : lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                        || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
        if (on) return;
        new AlertDialog.Builder(this)
                .setTitle(R.string.location_off_title)
                .setMessage(R.string.location_off_text)
                .setPositiveButton(R.string.location_off_open, (d, w) ->
                        tryStart(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS)))
                .setNegativeButton(R.string.location_off_later, null)
                .show();
    }

    @Override
    protected void onStop() {
        super.onStop();
        AppIcon.apply(this);   // the logo picked in Settings, once the user has left
    }

    /** opentb-app://… from the web app (lib/androidApp.ts). */
    private void handleAppMessage(String uri) {
        Uri u = Uri.parse(uri);
        String what = (u.getHost() == null ? "" : u.getHost()) + (u.getPath() == null ? "" : u.getPath());
        switch (what) {
            case "settings": openSetup(); break;
            case "notify/on":
                PushCheck.enable(this, u.getQueryParameter("id"));
                if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIFY);
                }
                break;
            case "notify/off": PushCheck.disable(this); break;
            case "update/install": Updater.install(this, u.getQueryParameter("tag"), base); break;
            case "notify/check": main.postDelayed(() -> io.execute(() -> PushCheck.run(this)), 800); break;
            case "state": AppState.offer(this, u.getQueryParameter("d")); break;
            case "restart": AppIcon.restart(this); break;
            case "browser": {
                // A page of this server in the phone's browser (an admin link).
                String url = u.getQueryParameter("url");
                if (url != null && ServerPrefs.isServer(this, url)) openExternal(url);
                break;
            }
            default:
                if (what.startsWith("icon/")) AppIcon.want(this, what.substring(5));
        }
    }

    /** Starts the engine; only once an address exists (see OpenTBApp). */
    private void startBrowser() {
        if (session != null) return;
        session = new GeckoSession(new GeckoSessionSettings.Builder()
                // Lets the web app know it runs inside the Android app.
                // "OpenTBRestart": this app understands opentb-app://restart.
                // "OpenTBServerUpdate": it updates itself from the OpenTB server (Updater).
                // "OpenTBAdminLink": it opens a server page in the phone's browser
                // (opentb-app://browser) and takes opentb://admin-link links.
                .userAgentOverride(GeckoSession.getDefaultUserAgent() + " OpenTBAndroid/" + versionName()
                        + " OpenTBRestart OpenTBServerUpdate OpenTBAdminLink")
                .build());
        session.setNavigationDelegate(new Navigation());
        session.setProgressDelegate(new Progress());
        session.setPermissionDelegate(new Permissions());
        session.setPromptDelegate(new Prompts());
        session.setContentDelegate(new Content());
        session.open(OpenTBApp.runtime(this));
        ((GeckoView) findViewById(R.id.gecko)).setSession(session);
    }

    /**
     * The engine reads which home host counts as secure when it starts, so a
     * new home address needs a fresh start of the app: restart it.
     */
    private boolean restartIfHomeChanged() {
        if (session == null) return false;
        String host = Uri.parse(ServerPrefs.home(this)).getHost();
        if ((host == null ? "" : host).equals(OpenTBApp.secureHost)) return false;
        startActivity(new Intent(this, RestartActivity.class)
                .putExtra(RestartActivity.EXTRA_PID, android.os.Process.myPid())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        return true;
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "1";
        }
    }

    /**
     * Picks the address to use and loads it. With force, always (re)loads;
     * otherwise only when the address changed (a network switch), keeping
     * the page the user was on.
     */
    private void connect(boolean force) {
        if (!ServerPrefs.configured(this) || session == null) return;
        io.execute(() -> {
            String picked = ServerPrefs.pick(this);
            main.post(() -> {
                if (picked == null) {
                    // No address proves to be this app's server: leave the
                    // page (its calls would go to whatever answers) and say why.
                    if (offline.getVisibility() != View.VISIBLE) {
                        if (openPath == null && base != null) openPath = pathOf(currentUrl, base);
                        base = null;    // nothing (an admin link, a notification) goes to it now
                        blanked = true;
                        session.loadUri("about:blank");
                        showOffline();
                    }
                    return;
                }
                boolean changed = !picked.equals(base);
                if (!force && !changed && offline.getVisibility() != View.VISIBLE) return;
                String path = openPath != null && openPath.startsWith("/") ? openPath : pathOf(currentUrl, base);
                openPath = null;
                base = picked;
                blanked = false;
                offline.setVisibility(View.GONE);
                showLoading();
                // The #fragment never reaches the server. The first page of
                // this run carries the phone's name (see deviceName); every
                // page carries the newest favourites and settings, so they
                // follow the app between the home and internet addresses.
                StringBuilder hash = new StringBuilder();
                if (!sentName) hash.append("opentb-device=").append(Uri.encode(deviceName()));
                sentName = true;
                // Every page: the id the server knows this phone by (deviceId).
                String id = deviceId();
                if (id != null) {
                    if (hash.length() > 0) hash.append('&');
                    hash.append("opentb-id=").append(id);
                }
                // Every page: whether battery saver is on (lib/powerSave).
                if (hash.length() > 0) hash.append('&');
                hash.append("opentb-saver=").append(saverFlag());
                String state = AppState.get(MainActivity.this);
                if (state != null) {
                    if (hash.length() > 0) hash.append('&');
                    hash.append("opentb-state=").append(Uri.encode(state));
                }
                if (adminLink != null) {
                    if (hash.length() > 0) hash.append('&');
                    hash.append("opentb-admin-link=").append(Uri.encode(adminLink));
                    adminLink = null;
                }
                session.loadUri(base + path + (path.contains("#") || hash.length() == 0 ? "" : "#" + hash));
            });
        });
    }

    private void showLoading() {
        loading.setVisibility(View.VISIBLE);
        main.removeCallbacks(loadTimeout);
        main.postDelayed(loadTimeout, LOAD_TIMEOUT_MS);
    }

    /**
     * The "can't reach the server" screen, saying why and what to do: no
     * connection at all, not on the home Wi-Fi (and no internet address, or
     * one that doesn't answer: the server isn't open to the internet yet),
     * or a page that failed although the server answers.
     */
    private void showOffline() {
        hideLoading();
        TextView text = findViewById(R.id.offline_text);
        text.setText(R.string.offline_checking);
        offline.setVisibility(View.VISIBLE);
        String home = ServerPrefs.home(this), net = ServerPrefs.net(this);
        io.execute(() -> {
            boolean online = hasConnection();
            boolean wrong = online && (ServerPrefs.wrongServer(this, home, 2000) || ServerPrefs.wrongServer(this, net, 5000));
            boolean homeOk = online && ServerPrefs.reachable(home, 2000);
            boolean netOk = online && !homeOk && ServerPrefs.reachable(net, 5000);
            String msg;
            if (!online) msg = getString(R.string.offline_no_network);
            else if (wrong) msg = getString(R.string.offline_wrong_server);
            else if (homeOk || netOk) msg = getString(R.string.offline_page);
            else if (!home.isEmpty() && net.isEmpty()) msg = getString(R.string.offline_home_only, home);
            else if (!home.isEmpty()) msg = getString(R.string.offline_both, net);
            else msg = getString(R.string.offline_net_only, net);
            main.post(() -> text.setText(msg));
        });
    }

    private boolean hasConnection() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return true;
        android.net.NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    private void hideLoading() {
        main.removeCallbacks(loadTimeout);
        loading.setVisibility(View.GONE);
    }

    /** The page's process crashed or was killed: start a new one, reload. */
    private void restartSession() {
        if (session != null) session.close();
        session = null;
        startBrowser();
        connect(true);
    }

    /** The path of a page on the old server, to reopen it on the new one. */
    private static String pathOf(String url, String oldBase) {
        if (url == null || oldBase == null || !url.startsWith(oldBase)) return "/";
        String p = url.substring(oldBase.length());
        return p.startsWith("/") ? p : "/";
    }

    private void openSetup() {
        startActivityForResult(new Intent(this, SetupActivity.class), REQ_SETUP);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == REQ_FILES) { filesPicked(result == RESULT_OK ? data : null); return; }
        if (request != REQ_SETUP) return;
        if (result == RESULT_OK) {
            if (restartIfHomeChanged()) return;
            startBrowser();
            base = null;
            currentUrl = null;
            connect(true);
        } else if (!ServerPrefs.configured(this)) {
            finish();   // first start, closed without an address
        }
    }

    /**
     * Hands the files picked on the phone to the page. The engine reads
     * files, not Android's content links, so each is copied into the app's
     * cache first, under its own name (the one the page shows and sends).
     */
    private void filesPicked(Intent data) {
        PromptDelegate.FilePrompt p = filePrompt;
        GeckoResult<PromptDelegate.PromptResponse> res = fileResult;
        filePrompt = null;
        fileResult = null;
        if (p == null || res == null) return;
        List<Uri> picked = new ArrayList<>();
        if (data != null && data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) picked.add(data.getClipData().getItemAt(i).getUri());
        } else if (data != null && data.getData() != null) {
            picked.add(data.getData());
        }
        if (picked.isEmpty()) { res.complete(p.dismiss()); return; }
        io.execute(() -> {
            // Each pick gets its own folder: the page may still hold the files
            // of an earlier pick. Picks older than a day are cleared here.
            File root = new File(getCacheDir(), "picked");
            File[] old = root.listFiles();
            if (old != null) for (File k : old) {
                if (System.currentTimeMillis() - k.lastModified() > 86_400_000L) deleteTree(k);
            }
            File dir = new File(root, String.valueOf(System.nanoTime()));
            List<Uri> files = new ArrayList<>();
            for (int i = 0; i < picked.size(); i++) {
                File f = new File(new File(dir, String.valueOf(i)), displayName(picked.get(i)));
                if (copyTo(picked.get(i), f)) files.add(Uri.fromFile(f));
            }
            main.post(() -> {
                if (files.isEmpty()) res.complete(p.dismiss());
                else if (p.type == PromptDelegate.FilePrompt.Type.MULTIPLE) res.complete(p.confirm(this, files.toArray(new Uri[0])));
                else res.complete(p.confirm(this, files.get(0)));
            });
        });
    }

    private String displayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        if (name == null || name.trim().isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.trim().isEmpty()) name = "file";
        name = name.replaceAll("[/\\\\:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (name.indexOf('.') < 0) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(getContentResolver().getType(uri));
            if (ext != null) name += "." + ext;
        }
        return name.length() > 120 ? name.substring(name.length() - 120) : name;
    }

    private boolean copyTo(Uri from, File to) {
        File parent = to.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) return false;
        try (InputStream in = getContentResolver().openInputStream(from);
             OutputStream out = new FileOutputStream(to)) {
            if (in == null) return false;
            byte[] buf = new byte[64 * 1024];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private void openExternal(String uri) {
        Intent i;
        try {
            i = uri.startsWith("intent:")
                    ? Intent.parseUri(uri, Intent.URI_INTENT_SCHEME)
                    : new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
        } catch (java.net.URISyntaxException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show();
            return;
        }
        // "The phone's weather app" and the like: an app category, which
        // Android finds through a selector (the app's own launcher entry).
        java.util.Set<String> cats = i.getCategories();
        if (Intent.ACTION_MAIN.equals(i.getAction()) && cats != null && cats.size() == 1
                && cats.iterator().next().startsWith("android.intent.category.APP_")) {
            Intent sel = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, cats.iterator().next());
            sel.putExtras(i);
            i = sel;
        }
        if (tryStart(i)) return;
        // Most phones mark no app as their weather app: look for it.
        if (cats != null && cats.contains(Intent.CATEGORY_APP_WEATHER) && WeatherApp.open(this)) return;
        // Nothing on the phone answers: the page's own fallback, in the
        // browser, like Chrome does.
        String fallback = i.getStringExtra("browser_fallback_url");
        if (fallback != null && tryStart(new Intent(Intent.ACTION_VIEW, Uri.parse(fallback)))) return;
        Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show();
    }

    private boolean tryStart(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }

    private void goBack() {
        if (session == null || offline.getVisibility() == View.VISIBLE || !canGoBack) finish();
        else session.goBack();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {   // Android 12 and older
        goBack();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] perms, int[] results) {
        super.onRequestPermissionsResult(request, perms, results);
        if (request == Updater.REQ_NOTIFY) { Updater.resume(this); return; }
        if (request == SmsTicket.REQ_SMS) {
            sms.onPermission(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
            return;
        }
        if (request != REQ_PERMS || pendingPerms == null) return;
        boolean all = results.length > 0;
        for (int r : results) all &= r == PackageManager.PERMISSION_GRANTED;
        if (all) pendingPerms.grant(); else pendingPerms.reject();
        pendingPerms = null;
    }

    /** "1" with Android's battery saver on, else "0". */
    private String saverFlag() {
        PowerManager pm = getSystemService(PowerManager.class);
        return pm != null && pm.isPowerSaveMode() ? "1" : "0";
    }

    /**
     * Tells the page showing now that battery saver changed: the same page
     * with a new #fragment, which doesn't load again (the page reads it on
     * hashchange), in place of the current history entry so Back is not
     * spent on it. A page still loading is told a little later: its own
     * #fragment (the phone's name, the device id) must reach it first.
     */
    private void sendSaver() {
        if (session == null || currentUrl == null || !ServerPrefs.isServer(this, currentUrl)) return;
        if (loading.getVisibility() == View.VISIBLE) { main.postDelayed(this::sendSaver, 2000); return; }
        int i = currentUrl.indexOf('#');
        String page = i >= 0 ? currentUrl.substring(0, i) : currentUrl;
        session.load(new GeckoSession.Loader()
                .uri(page + "#opentb-saver=" + saverFlag())
                .flags(GeckoSession.LOAD_FLAGS_REPLACE_HISTORY));
    }

    @Override
    protected void onDestroy() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm != null && netCallback != null) cm.unregisterNetworkCallback(netCallback);
        if (saverReceiver != null) unregisterReceiver(saverReceiver);
        if (Build.VERSION.SDK_INT >= 33 && backCallback != null)
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        if (session != null) session.close();
        sms.close();
        io.shutdownNow();
        super.onDestroy();
    }

    // ---- browser engine callbacks -------------------------------------------

    private class Navigation implements GeckoSession.NavigationDelegate {
        @Override
        public GeckoResult<AllowOrDeny> onLoadRequest(GeckoSession s, LoadRequest req) {
            String uri = req.uri;
            if (uri.startsWith(APP_SCHEME)) {
                main.post(() -> handleAppMessage(uri));
                return GeckoResult.deny();
            }
            if (uri.startsWith("about:") || uri.startsWith("data:") || uri.startsWith("blob:")
                    || ServerPrefs.isServer(MainActivity.this, uri)) {
                return GeckoResult.allow();
            }
            // Another site, an SMS ticket, the weather…: the phone's own apps.
            main.post(() -> openExternal(uri));
            return GeckoResult.deny();
        }

        @Override
        public GeckoResult<GeckoSession> onNewSession(GeckoSession s, String uri) {
            if (ServerPrefs.isServer(MainActivity.this, uri)) main.post(() -> session.loadUri(uri));
            else main.post(() -> openExternal(uri));
            return null;
        }

        @Override
        public void onCanGoBack(GeckoSession s, boolean can) { canGoBack = can; }

        @Override
        public void onLocationChange(GeckoSession s, String url,
                                     List<GeckoSession.PermissionDelegate.ContentPermission> perms,
                                     Boolean hasUserGesture) {
            currentUrl = url;
        }

        @Override
        public GeckoResult<String> onLoadError(GeckoSession s, String uri, WebRequestError error) {
            if (uri == null || ServerPrefs.isServer(MainActivity.this, uri)) {
                main.post(MainActivity.this::showOffline);
            }
            return null;
        }
    }

    private class Progress implements GeckoSession.ProgressDelegate {
        @Override
        public void onPageStop(GeckoSession s, boolean success) {
            // The blank page left behind by connect() keeps the offline screen up.
            if (success && !blanked) { offline.setVisibility(View.GONE); hideLoading(); }
        }
    }

    private class Content implements GeckoSession.ContentDelegate {
        @Override
        public void onFirstContentfulPaint(GeckoSession s) { main.post(MainActivity.this::hideLoading); }

        @Override
        public void onCrash(GeckoSession s) { main.post(MainActivity.this::restartSession); }

        @Override
        public void onKill(GeckoSession s) { main.post(MainActivity.this::restartSession); }
    }

    private class Permissions implements GeckoSession.PermissionDelegate {
        @Override
        public void onAndroidPermissionsRequest(GeckoSession s, String[] permissions, Callback cb) {
            List<String> missing = new ArrayList<>();
            if (permissions != null) {
                for (String p : permissions) {
                    if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
                }
            }
            if (missing.isEmpty()) { cb.grant(); return; }
            pendingPerms = cb;
            requestPermissions(missing.toArray(new String[0]), REQ_PERMS);
        }

        @Override
        public GeckoResult<Integer> onContentPermissionRequest(GeckoSession s, ContentPermission perm) {
            // Only our own server's page asks; location is what it needs.
            boolean ok = perm.permission == PERMISSION_GEOLOCATION
                    || perm.permission == PERMISSION_PERSISTENT_STORAGE;
            return GeckoResult.fromValue(ok ? ContentPermission.VALUE_ALLOW : ContentPermission.VALUE_DENY);
        }
    }

    /** alert(), confirm(), prompt(), <select> lists and file pickers. */
    private class Prompts implements PromptDelegate {
        /** <input type=file>: the phone's own picker (filesPicked). */
        @Override
        public GeckoResult<PromptResponse> onFilePrompt(GeckoSession s, FilePrompt p) {
            if (fileResult != null) fileResult.complete(filePrompt.dismiss());
            List<String> types = new ArrayList<>();
            if (p.mimeTypes != null) {
                for (String m : p.mimeTypes) {
                    String t = m == null ? null : m.trim().toLowerCase();
                    if (t != null && t.startsWith(".")) t = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1));
                    if (t != null && t.contains("/") && !types.contains(t)) types.add(t);
                }
            }
            Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(types.size() == 1 ? types.get(0) : "*/*");
            if (types.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            if (p.type == FilePrompt.Type.MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(i, REQ_FILES);
            } catch (ActivityNotFoundException e) {
                Toast.makeText(MainActivity.this, R.string.no_app, Toast.LENGTH_SHORT).show();
                return GeckoResult.fromValue(p.dismiss());
            }
            filePrompt = p;
            fileResult = new GeckoResult<>();
            return fileResult;
        }

        @Override
        public GeckoResult<PromptResponse> onAlertPrompt(GeckoSession s, AlertPrompt p) {
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(p.title).setMessage(p.message)
                    .setPositiveButton(R.string.prompt_ok, null)
                    .setOnDismissListener(d -> res.complete(p.dismiss()))
                    .show();
            return res;
        }

        @Override
        public GeckoResult<PromptResponse> onButtonPrompt(GeckoSession s, ButtonPrompt p) {
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(p.title).setMessage(p.message)
                    .setPositiveButton(R.string.prompt_ok, (d, w) -> res.complete(p.confirm(ButtonPrompt.Type.POSITIVE)))
                    .setNegativeButton(R.string.prompt_cancel, (d, w) -> res.complete(p.confirm(ButtonPrompt.Type.NEGATIVE)))
                    .setOnCancelListener(d -> res.complete(p.dismiss()))
                    .show();
            return res;
        }

        @Override
        public GeckoResult<PromptResponse> onTextPrompt(GeckoSession s, TextPrompt p) {
            // The page asking the app something (lib/smsTicket): answered
            // at once, with nothing shown.
            if (p.message != null && p.message.startsWith(APP_SCHEME)) {
                return GeckoResult.fromValue(p.confirm(sms.answer(p.message.substring(APP_SCHEME.length()))));
            }
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            EditText input = new EditText(MainActivity.this);
            input.setInputType(InputType.TYPE_CLASS_TEXT);
            if (p.defaultValue != null) input.setText(p.defaultValue);
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(p.title).setMessage(p.message).setView(input)
                    .setPositiveButton(R.string.prompt_ok, (d, w) -> res.complete(p.confirm(input.getText().toString())))
                    .setNegativeButton(R.string.prompt_cancel, (d, w) -> res.complete(p.dismiss()))
                    .setOnCancelListener(d -> res.complete(p.dismiss()))
                    .show();
            return res;
        }

        @Override
        public GeckoResult<PromptResponse> onChoicePrompt(GeckoSession s, ChoicePrompt p) {
            GeckoResult<PromptResponse> res = new GeckoResult<>();
            List<ChoicePrompt.Choice> flat = new ArrayList<>();
            flatten(p.choices, flat);
            String[] labels = new String[flat.size()];
            int checked = -1;
            for (int i = 0; i < flat.size(); i++) {
                labels[i] = flat.get(i).label;
                if (flat.get(i).selected) checked = i;
            }
            new AlertDialog.Builder(MainActivity.this)
                    .setTitle(p.title)
                    .setSingleChoiceItems(labels, checked, (d, which) -> {
                        res.complete(p.confirm(flat.get(which)));
                        d.dismiss();
                    })
                    .setOnCancelListener(d -> res.complete(p.dismiss()))
                    .show();
            return res;
        }

        private void flatten(ChoicePrompt.Choice[] choices, List<ChoicePrompt.Choice> out) {
            if (choices == null) return;
            for (ChoicePrompt.Choice c : choices) {
                if (c.items != null) flatten(c.items, out);
                else if (!c.disabled && !c.separator) out.add(c);
            }
        }
    }
}
