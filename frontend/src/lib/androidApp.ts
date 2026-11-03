// Inside the OpenTB Android app (android/: GeckoView shell), whose browser
// engine adds "OpenTBAndroid/<version>" to the user agent.
export const isAndroidApp = (): boolean =>
  typeof navigator !== 'undefined' && /OpenTBAndroid\//.test(navigator.userAgent);

// Opens the app's own server-address screen (MainActivity catches it).
export const ANDROID_SERVER_SETTINGS = 'opentb-app://settings';

// Messages to the app: a navigation to opentb-app://… that MainActivity
// catches and cancels, so the page stays. Sent one at a time, a little
// apart, so a second one can't cut the first short.
const queue: string[] = [];
let sending = false;
export function tellApp(path: string): void {
  if (!isAndroidApp()) return;
  queue.push(path);
  if (sending) return;
  sending = true;
  const next = () => {
    const p = queue.shift();
    if (p == null) { sending = false; return; }
    window.location.href = `opentb-app://${p}`;
    setTimeout(next, 400);
  };
  next();
}

// The home-screen icon follows the logo picked in Settings.
let lastIcon: string | null = null;
export function syncAppIcon(style: string): void {
  if (!isAndroidApp() || style === lastIcon) return;
  lastIcon = style;
  tellApp(`icon/${style}`);
}

// Apps that can restart themselves (from 0.3.0's APKs) add
// "OpenTBRestart" to the user agent; older ones ignore the message.
export const canRestartApp = (): boolean =>
  isAndroidApp() && /\bOpenTBRestart\b/.test(navigator.userAgent);

// Restarts the app, switching the home-screen icon to the chosen logo first.
export function restartApp(): void {
  if (canRestartApp()) tellApp('restart');
}

// The app hands the phone's own name ("Andrei's phone", from Android's
// settings) to the page in the address's #fragment, which never reaches
// the server. It fills the device's name when that is still empty, kept
// to the characters the server accepts (backend services/devices).
const DEVICE_PARAM = 'opentb-device=';
export function takeDeviceNameFromApp(current: string, set: (name: string) => void): void {
  if (!isAndroidApp()) return;
  const parts = window.location.hash.replace(/^#/, '').split('&');
  const mine = parts.find((p) => p.startsWith(DEVICE_PARAM));
  if (!mine) return;
  let name = '';
  try { name = decodeURIComponent(mine.slice(DEVICE_PARAM.length)); } catch { /* bad encoding */ }
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));
  name = name.replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N} ._'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  if (!current.trim() && name) set(name);
}

// ---- App updates (Settings > App updates) ---------------------------------
// The app's own version, from the user agent ("OpenTBAndroid/0.2.5").
export const appVersion = (): string | null =>
  /OpenTBAndroid\/([0-9][0-9A-Za-z.-]*)/.exec(navigator.userAgent)?.[1] ?? null;

// The APKs live in their own public repository (since 0.4.4).
const RELEASES = 'https://api.github.com/repos/Beciu/OpenTB-APK/releases/latest';
// The APKs this server hands out (backend routes/appUpdate).
const SERVER_LATEST = '/api/v1/app/latest';

// Apps that download updates from the OpenTB server ("OpenTBServerUpdate",
// from 0.3.0's APKs). Older ones only ask GitHub, which hides the
// releases since the repository went private.
export const updatesFromServer = (): boolean =>
  isAndroidApp() && /\bOpenTBServerUpdate\b/.test(navigator.userAgent);

// 1 if a > b, -1 if a < b, 0 if equal ("0.2.10" > "0.2.9").
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export type AppUpdate = { current: string; latest: string; tag: string; newer: boolean };

// The newest APK on this server, else the latest release on GitHub
// (tagged "v<version>"), compared with this app.
export async function checkAppUpdate(): Promise<AppUpdate> {
  const current = appVersion() ?? '0';
  try {
    const res = await fetch(SERVER_LATEST, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const v = res.ok ? ((await res.json()) as { version?: string }).version : undefined;
    if (v) return { current, latest: v, tag: `v${v}`, newer: compareVersions(v, current) > 0 };
  } catch { /* GitHub then */ }
  const res = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const rel = await res.json() as { tag_name?: string };
  const tag = rel.tag_name ?? '';
  const latest = tag.replace(/^(android-)?v/, '');
  return { current, latest, tag, newer: /^v\d/.test(tag) && compareVersions(latest, current) > 0 };
}

// The app downloads the release's APK and opens Android's installer.
export const installAppUpdate = (tag: string) => tellApp(`update/install?tag=${encodeURIComponent(tag)}`);

// ---- Admin links between the app and the phone's browser ------------------
// Apps that open a page of this server in the phone's browser
// (opentb-app://browser) add "OpenTBAdminLink"; the browser opens the app
// with opentb://admin-link?code=… (MainActivity).
export const canOpenBrowser = (): boolean =>
  isAndroidApp() && /\bOpenTBAdminLink\b/.test(navigator.userAgent);
export const openInBrowser = (url: string) => tellApp(`browser?url=${encodeURIComponent(url)}`);
/** A browser on an Android phone, where the OpenTB app may be installed too. */
export const androidBrowser = (): boolean =>
  !isAndroidApp() && /Android/i.test(navigator.userAgent);
export const appLinkUrl = (code: string) => `opentb://admin-link?code=${encodeURIComponent(code)}`;
