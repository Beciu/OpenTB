import { create } from 'zustand';
import { checkAppUpdate, installAppUpdate, updatesFromServer, type AppUpdate } from './androidApp';

// A newer APK for the Android app, offered by the bar above the tabs
// (components/ApkUpdateBar). While one waits to be installed, What's New
// stays shut and the app doesn't reload itself into new pages (WhatsNew,
// lib/appUpdate): both come once it runs. The pages come from the server,
// so the next start of the app has the newest ones either way.
//
// Browsers, and apps too old to update themselves, never have one waiting.

/** Later puts the bar off for a day; a version after that one shows at once. */
export const LATER_MS = 24 * 3600_000;
/** After Update the bar makes room for the download's own card, and is
 *  back if the app still runs the old version after this long. */
export const RETRY_MS = 10 * 60_000;
const CHECK_EVERY_MS = 60 * 60_000;
const CHECK_TIMEOUT_MS = 8_000;
const LATER_KEY = 'opentb-apk-later';

// `checked`: false until the first answer (or no answer in time).
type ApkState = { checked: boolean; offer: AppUpdate | null; bar: boolean };
export const useApkUpdate = create<ApkState>(() => ({ checked: !updatesFromServer(), offer: null, bar: false }));

export const apkWaiting = (): boolean => useApkUpdate.getState().offer != null;

export function barShows(version: string | null, later: string | null, startedAt: number, now: number): boolean {
  if (!version || now - startedAt < RETRY_MS) return false;
  try {
    const put = JSON.parse(later ?? 'null') as { version?: string; at?: number } | null;
    const ago = now - (put?.at ?? 0);
    return !(put?.version === version && ago >= 0 && ago < LATER_MS);
  } catch { return true; }
}

let startedAt = 0;
let lastCheck = 0;

function show(): void {
  let later: string | null = null;
  try { later = localStorage.getItem(LATER_KEY); } catch { /* private window */ }
  const { offer } = useApkUpdate.getState();
  useApkUpdate.setState({ bar: barShows(offer?.latest ?? null, later, startedAt, Date.now()) });
}

async function check(): Promise<void> {
  if (Date.now() - lastCheck < CHECK_EVERY_MS) return show();
  lastCheck = Date.now();
  try {
    const info = await checkAppUpdate();
    useApkUpdate.setState({ offer: info.newer ? info : null });
  } catch { lastCheck = 0; /* offline: asked again when the app comes back */ }
  useApkUpdate.setState({ checked: true });
  show();
}

export function startApkUpdates(): void {
  if (!updatesFromServer()) return;
  void check();
  // No answer yet: What's New waits no longer than this.
  setTimeout(() => useApkUpdate.setState({ checked: true }), CHECK_TIMEOUT_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check(); });
}

export function installApk(): void {
  const { offer } = useApkUpdate.getState();
  if (!offer) return;
  startedAt = Date.now();
  installAppUpdate(offer.tag);
  show();
  setTimeout(show, RETRY_MS);
}

export function apkLater(): void {
  const { offer } = useApkUpdate.getState();
  try { localStorage.setItem(LATER_KEY, JSON.stringify({ version: offer?.latest, at: Date.now() })); } catch { /* back at the next start */ }
  useApkUpdate.setState({ bar: false });
}
