// Favourite-stop notifications, browser side (server: services/pushNotify).
// Turning them on asks the browser for permission and a push address,
// then hands the server that address with the preferences: the general
// setting, one entry per favourite stop and one per line followed with
// the bell. Whenever the preferences or the favourites change, the server
// copy is updated; turned off everywhere, the browser unsubscribes and
// the server forgets it.

import { STOP_NOTIFY_DEFAULT, useSettings } from '../store';
import { useFavourites } from './favourites';
import { resolveLang } from './i18n';
import { isAndroidApp, tellApp } from './androidApp';
import { DEVICE_HEADER, deviceId } from './deviceId';

export type PushState = 'unsupported' | 'denied' | 'ok' | 'failed';

export function pushSupported(): boolean {
  // The Android app's engine has no push service: it collects its
  // notifications from the server instead (see "Android app" below).
  if (isAndroidApp()) return true;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function prefsPayload() {
  const s = useSettings.getState();
  const ids = useFavourites.getState().ids;
  return {
    general: { mode: s.notifyMode, routeChanges: s.notifyRouteChanges },
    stops: ids.map((stopId) => ({ stopId, ...STOP_NOTIFY_DEFAULT, ...s.notifyStops[stopId] })),
    lines: Object.entries(s.notifyLines).map(([routeId, n]) => ({ routeId, ...STOP_NOTIFY_DEFAULT, ...n })),
  };
}

// Off everywhere: nothing followed would notify (a followed stop or line
// left on "same as general" follows the general setting).
function offEverywhere(): boolean {
  const p = prefsPayload();
  const items = [...p.stops, ...p.lines];
  return items.every((it) => (it.mode === 'default' ? p.general.mode : it.mode) === 'off')
    && (items.length > 0 || p.general.mode === 'off');
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  // The current one first: `ready` keeps answering with a registration
  // even after resetAndTestPush has removed it.
  const current = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
  if (current?.active) return current;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 5_000)),
  ]);
}

// Re-registering the same service worker never checks for a new one, and
// a browser can keep an old worker for a long time (Firefox after a hard
// reload, for one). A worker from before notifications existed receives
// pushes and shows nothing, so ask the browser to fetch the current one;
// the app's worker activates straight away (autoUpdate).
async function freshWorker(reg: ServiceWorkerRegistration): Promise<void> {
  await Promise.race([
    reg.update().catch(() => undefined),
    new Promise((r) => setTimeout(r, 4_000)),
  ]);
}

// ---- Android app -------------------------------------------------------
// Its engine (GeckoView) can't receive browser pushes. It subscribes with
// an endpoint of its own, "opentb-app:<uuid>"; the server keeps matching
// notifications in an inbox the app checks every 15 minutes and whenever
// it opens (android/ PushCheck), and shows them as phone notifications.
const APP_ID = 'opentb-app-push-id';
const APP_ON = 'opentb-app-push-on';
function appEndpoint(): string {
  let id = localStorage.getItem(APP_ID);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(APP_ID, id); }
  return `opentb-app:${id}`;
}
async function enableAppPush(): Promise<PushState> {
  const endpoint = appEndpoint();
  const ok = await saveJSON({ endpoint, keys: {} }).catch(() => false);
  if (!ok) return 'failed';
  localStorage.setItem(APP_ON, '1');
  // The app asks Android for permission to notify and starts checking.
  tellApp(`notify/on?id=${encodeURIComponent(endpoint.slice('opentb-app:'.length))}`);
  return 'ok';
}

// Asks for permission (from a tap), subscribes and saves the preferences.
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (isAndroidApp()) return enableAppPush();
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  try {
    const reg = await registration();
    if (!reg) return 'failed';
    await freshWorker(reg);
    const sub = (await reg.pushManager.getSubscription()) ?? (await newSubscription(reg));
    if (!sub) return 'failed';
    return (await save(sub)) ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}

async function newSubscription(reg: ServiceWorkerRegistration): Promise<PushSubscription | null> {
  const res = await fetch('/api/v1/push/key');
  if (!res.ok) return null;
  const { publicKey } = await res.json() as { publicKey: string };
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
}

async function save(sub: PushSubscription): Promise<boolean> {
  return saveJSON(sub.toJSON());
}

async function saveJSON(subscription: unknown): Promise<boolean> {
  const res = await fetch('/api/v1/push/subscription', {
    method: 'PUT',
    // Which device it is on: an admin can message one device.
    headers: { 'Content-Type': 'application/json', [DEVICE_HEADER]: deviceId },
    body: JSON.stringify({ subscription, prefs: prefsPayload(), lang: resolveLang(useSettings.getState().language) }),
  });
  return res.ok;
}

// Brings the server copy in line with the current settings, if this
// browser is subscribed; unsubscribes when everything is off. Runs one
// at a time: an older sync still saving after a newer one said "forget
// me" would put the subscription back. A call made while one runs makes
// it go round once more with the latest settings.
let syncing: Promise<void> | null = null;
let syncAgain = false;
export function syncPush(): Promise<void> {
  if (syncing) { syncAgain = true; return syncing; }
  syncing = (async () => {
    do { syncAgain = false; await syncOnce(); } while (syncAgain);
  })().finally(() => { syncing = null; });
  return syncing;
}

async function syncOnce(): Promise<void> {
  if (isAndroidApp()) {
    if (!localStorage.getItem(APP_ON)) return;
    const endpoint = appEndpoint();
    if (offEverywhere()) {
      await fetch('/api/v1/push/subscription', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }).catch(() => undefined);
      localStorage.removeItem(APP_ON);
      tellApp('notify/off');
      return;
    }
    await saveJSON({ endpoint, keys: {} }).catch(() => undefined);
    return;
  }
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const reg = await registration();
  if (!reg) return;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    // Permission is there but the browser dropped the push address (it
    // renews them now and then): take a new one, or nothing arrives again.
    if (offEverywhere()) return;
    sub = await newSubscription(reg).catch(() => null);
    if (!sub) return;
  }
  if (offEverywhere()) {
    await fetch('/api/v1/push/subscription', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
    return;
  }
  await save(sub).catch(() => undefined);
}

// The Settings test button. Sets notifications up first (asking for
// permission, subscribing, saving) so a test works whatever state the
// browser is in: permission never asked, or a push address the browser
// dropped.
// What happened to a test, as far as this page can tell:
//   shown          the worker got the push and the notification exists
//   hidden         the worker got it and showed it without an error, but
//                  the browser lists no notification (dropped or paused)
//   show-error     the worker got it, showing it threw `error`
//   not-received   the server sent it, the worker never got it
export type TestResult =
  | { kind: 'shown' | 'hidden' | 'not-received' }
  | { kind: 'show-error'; error: string }
  | { kind: Exclude<PushState, 'ok'> };

// Starts this browser over: forgets its push address (here and on the
// server), removes OpenTB's service worker and installs a fresh one, then
// runs the test again. For when pushes are accepted but never arrive: a
// stale address, or a browser stuck on an old worker that has no push
// handler (seen in Firefox, which kept a broken worker through updates).
export async function resetAndTestPush(): Promise<TestResult> {
  if (isAndroidApp()) return sendTestPush();
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      const old = await reg.pushManager.getSubscription().catch(() => null);
      if (old) {
        await fetch('/api/v1/push/subscription', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: old.endpoint }),
        }).catch(() => undefined);
        await old.unsubscribe().catch(() => undefined);
      }
      await reg.unregister().catch(() => undefined);
    }
    const fresh = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await activated(fresh);
  } catch { /* a fresh subscribe below still helps */ }
  return sendTestPush();
}

// Resolves once the registration has an active worker (or after 20 s).
function activated(reg: ServiceWorkerRegistration): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    setTimeout(done, 20_000);
    if (reg.active) return done();
    const w = reg.installing ?? reg.waiting;
    w?.addEventListener('statechange', () => { if (w.state === 'activated') done(); });
  });
}

export async function sendTestPush(): Promise<TestResult> {
  const ready = await enablePush();
  if (ready !== 'ok') return { kind: ready };
  if (isAndroidApp()) {
    // The server puts the test in the app's inbox; the app collects it now.
    const res = await fetch('/api/v1/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: appEndpoint() }),
    }).catch(() => null);
    if (!res?.ok) return { kind: 'failed' };
    tellApp('notify/check');
    return { kind: 'shown' };
  }
  try {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (!reg || !sub) return { kind: 'failed' };
    // public/opentb-worker.js tells open pages when a push arrives, then how showing
    // it went.
    let arrived = false;
    const heard = new Promise<{ error: string | null }>((resolve) => {
      const on = (e: MessageEvent) => {
        const d = e.data as { type?: string; tag?: string; stage?: string; error?: string | null };
        if (d?.type !== 'opentb-push' || d.tag !== 'opentb-test') return;
        if (d.stage === 'received') { arrived = true; return; }
        navigator.serviceWorker.removeEventListener('message', on);
        resolve({ error: d.error ?? null });
      };
      navigator.serviceWorker.addEventListener('message', on);
    });
    const res = await fetch('/api/v1/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    if (!res.ok) return { kind: 'failed' };
    const got = await Promise.race([heard, new Promise<null>((r) => setTimeout(() => r(null), 15_000))]);
    if (!got) return arrived ? { kind: 'show-error', error: 'stuck while showing the notification' } : { kind: 'not-received' };
    if (got.error) return { kind: 'show-error', error: got.error };
    const listed = await reg.getNotifications({ tag: 'opentb-test' });
    return { kind: listed.length > 0 ? 'shown' : 'hidden' };
  } catch {
    return { kind: 'failed' };
  }
}

// Keeps the server in step: on start, and (debounced) on every change to
// the notification settings, the language or the favourites.
export function startPushSync(): void {
  if (!pushSupported()) return;
  if (!isAndroidApp()) registration().then((reg) => reg && freshWorker(reg)).catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { syncPush().catch(() => undefined); }, 1_500);
  };
  useSettings.subscribe((s, prev) => {
    if (s.notifyMode !== prev.notifyMode || s.notifyRouteChanges !== prev.notifyRouteChanges
      || s.notifyStops !== prev.notifyStops || s.notifyLines !== prev.notifyLines || s.language !== prev.language) later();
  });
  useFavourites.subscribe((s, prev) => { if (s.ids !== prev.ids) later(); });
  later();
}
