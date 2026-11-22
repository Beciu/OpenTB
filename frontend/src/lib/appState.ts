// Favourites and settings: kept safe, and carried between the Android
// app's two addresses. Imported first in main.tsx and by every store, and
// it waits (top-level await) until storage is right, so no store reads it
// before then.
//
// Kept safe: phones write page storage (localStorage) to disk a few
// seconds late, so a change made just before the app was closed (swiped
// away) was lost. Every change is also written to IndexedDB, which is on
// disk once its write completes; the next start puts back a copy from
// there that is newer than what localStorage kept.
//
// Carried over: the app opens the server by its home address on the home
// Wi-Fi and by its internet address everywhere else. To the browser engine
// those are two different sites, each with its own storage, so a stop
// starred at home was missing away from it. The page hands everything it
// keeps (the opentb-* keys) to the app whenever it changes; the app passes
// the newest copy to whichever address it opens next, in the #fragment
// (which never reaches the server), and the page takes it here.

import { isAndroidApp, tellApp } from './androidApp';

const PREFIX = 'opentb-';
const STAMP = 'opentb-state-at';     // when this copy last changed (ms)
const PARAM = 'opentb-state';
// Writes in the first moments of a page are the stores loading and
// re-saving themselves, not the user changing anything: they don't make
// this copy "newer", or a stale address could overwrite a fresh one.
const SETTLE_MS = 3000;

type Snapshot = { at: number; data: Record<string, string> };

function ownKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX) && k !== STAMP) keys.push(k);
  }
  return keys;
}

function stamp(): number {
  return Number(localStorage.getItem(STAMP) || 0) || 0;
}

function snapshot(): Snapshot {
  const data: Record<string, string> = {};
  for (const k of ownKeys()) data[k] = localStorage.getItem(k) ?? '';
  return { at: stamp(), data };
}

function valid(snap: unknown): snap is Snapshot {
  const s = snap as Snapshot | null;
  // A copy from the future would win over every later change for good.
  return !!s && typeof s.at === 'number' && s.at <= Date.now() + 5 * 60_000 && !!s.data && typeof s.data === 'object';
}

/** Puts a newer copy in place of this one: keys it lacks go too. */
function adopt(snap: Snapshot): void {
  if (snap.at <= stamp()) return;
  for (const k of ownKeys()) if (!(k in snap.data)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(snap.data)) {
    if (k.startsWith(PREFIX) && k !== STAMP && typeof v === 'string') localStorage.setItem(k, v);
  }
  localStorage.setItem(STAMP, String(snap.at));
}

/* ---- IndexedDB copy ---- */

const DB = 'opentb-keep';
const STORE = 'state';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let db: Promise<IDBDatabase> | null = null;
const database = () => (db ??= openDb());

function readKept(): Promise<Snapshot | null> {
  return database().then((d) => new Promise((resolve) => {
    const req = d.transaction(STORE).objectStore(STORE).get('copy');
    req.onsuccess = () => resolve(valid(req.result) ? req.result : null);
    req.onerror = () => resolve(null);
  }));
}

function writeKept(snap: Snapshot): void {
  database().then((d) => {
    d.transaction(STORE, 'readwrite').objectStore(STORE).put(snap, 'copy');
  }).catch(() => undefined);
}

/* ---- The Android app's copy ---- */

/** Takes the copy the app brought from the other address, if it's newer. */
function takeFromApp(): void {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return;
  const parts = hash.split('&');
  const mine = parts.find((p) => p.startsWith(`${PARAM}=`));
  if (!mine) return;
  // Leave the rest of the fragment (the phone's name) for its own reader.
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));

  let snap: unknown = null;
  try { snap = JSON.parse(decodeURIComponent(mine.slice(PARAM.length + 1))); } catch { return; }
  if (valid(snap)) adopt(snap);
}

/* ---- Start ---- */

const inApp = isAndroidApp();
const bootedAt = Date.now();

let appTimer: ReturnType<typeof setTimeout> | undefined;
function tellAppSoon(delay: number): void {
  if (!inApp) return;
  clearTimeout(appTimer);
  appTimer = setTimeout(() => tellApp(`state?d=${encodeURIComponent(JSON.stringify(snapshot()))}`), delay);
}

// Several keys often change in one go: one copy for all of them.
let keepQueued = false;
function keepSoon(): void {
  if (keepQueued) return;
  keepQueued = true;
  setTimeout(() => { keepQueued = false; writeKept(snapshot()); }, 0);
}

try {
  // Never hold the page up for long: storage that doesn't answer in time
  // only means no copy is put back this once.
  const kept = await Promise.race([
    readKept().catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 1500)),
  ]);
  if (kept) adopt(kept);
  if (inApp) takeFromApp();

  // Every real change to an opentb-* key marks this copy newer, goes to
  // IndexedDB at once and, shortly after, to the app.
  const set = Storage.prototype.setItem;
  const remove = Storage.prototype.removeItem;
  const changed = (storage: Storage, key: string, before: string | null) => {
    if (storage !== window.localStorage || !key.startsWith(PREFIX) || key === STAMP) return;
    if (storage.getItem(key) === before) return;
    if (Date.now() - bootedAt < SETTLE_MS) return;
    set.call(storage, STAMP, String(Date.now()));
    keepSoon();
    tellAppSoon(800);
  };
  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    const before = this.getItem(key);
    set.call(this, key, value);
    changed(this, key, before);
  };
  Storage.prototype.removeItem = function (this: Storage, key: string) {
    const before = this.getItem(key);
    remove.call(this, key);
    changed(this, key, before);
  };
  // Once the stores have settled, IndexedDB and the app get this copy, so
  // there is something to put back, or to bring to the other address,
  // even if nothing changes.
  setTimeout(keepSoon, SETTLE_MS + 500);
  tellAppSoon(SETTLE_MS + 500);
} catch {
  // Storage blocked: the page works, it just won't keep or carry over.
}
