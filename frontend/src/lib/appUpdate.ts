// New versions arrive on their own. A page left open (a home-screen app
// brought back from the background never loads afresh) asks for the
// service worker again whenever it comes back and every 30 minutes; the
// new worker downloads the new build in the background and takes over.
// The page still runs the old build then, so it reloads into the new one
// at a moment that doesn't interrupt: while it's in the background, or
// on the next change of tab, which loads the new tab instead. Typed text
// or a file being picked holds the background reload back. After the
// reload the "what's new" card (WhatsNew) shows by itself.
//
// In the Android app with a newer APK waiting (lib/apkUpdate), the page
// stays as it is: the app starts afresh once that is installed.
import { apkWaiting } from './apkUpdate';

const CHECK_EVERY_MS = 30 * 60_000;
const MIN_GAP_MS = 60_000;

// Set just before reloading into a new version, with the address and
// the time, so the page coming back can put back what was open (MapPage
// reopens its stops).
export const UPDATE_RELOAD_KEY = 'opentb-update-reload';

let ready = false;
let lastCheck = 0;
let typedIn: EventTarget | null = null;

function check(): void {
  if (Date.now() - lastCheck < MIN_GAP_MS) return;
  lastCheck = Date.now();
  navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => { /* offline: next time */ });
}

// Something the rider would lose: text typed into a field still on
// screen, or the feedback form with its file picker.
function busy(): boolean {
  if (document.querySelector('input[type="file"]')) return true;
  const el = typedIn as HTMLInputElement | HTMLTextAreaElement | null;
  return !!el && el.isConnected && !!el.value;
}

function reloadNow(): void {
  try { sessionStorage.setItem(UPDATE_RELOAD_KEY, JSON.stringify({ path: location.pathname, at: Date.now() })); } catch { /* reloads all the same */ }
  location.reload();
}

/** True once a new version has taken over and the page should reload into it. */
export function updateReady(): boolean {
  return ready && !apkWaiting();
}

export function startAppUpdates(): void {
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  // The very first worker taking over a fresh visit is no update.
  let controlled = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (controlled) {
      ready = true;
      if (document.visibilityState === 'hidden' && updateReady() && !busy()) reloadNow();
    }
    controlled = true;
  });
  document.addEventListener('input', (e) => { typedIn = e.target; }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
    else if (updateReady() && !busy()) reloadNow();
  });
  setInterval(() => { if (document.visibilityState === 'visible') check(); }, CHECK_EVERY_MS);
  // A tap on a link while an update waits becomes a plain page load, so
  // the new tab opens in the new version (the app's router never sees it).
  document.addEventListener('click', (e) => {
    if (!updateReady() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.target || a.origin !== location.origin || a.pathname === location.pathname) return;
    e.stopPropagation();
  }, true);
}
