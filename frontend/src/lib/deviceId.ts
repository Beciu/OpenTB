// This device's id, which the server knows it by (backend services/devices):
// AC reports count per device, and the info.stb throttle log says which
// devices made the calls. A browser can't read the phone's MAC address,
// and the Android app can't either (Android hides it), so:
//   - in a browser, a random id made the first time and kept in storage
//     (with the settings, so the IndexedDB copy keeps it too, lib/appState);
//   - in the Android app, the id the app hands over in the #fragment,
//     derived from Android's own id for the app: it stays the same after
//     clearing the app's data or reinstalling, and at both of the app's
//     addresses.
// Every API call carries it in the X-OpenTB-Device header (api.ts).

import './appState';
import { isAndroidApp } from './androidApp';

const KEY = 'opentb-device-id';
const PARAM = 'opentb-id=';
export const DEVICE_HEADER = 'X-OpenTB-Device';
const VALID = /^[A-Za-z0-9_-]{16,64}$/;
// Set once this tab took an id from the app.
const TAKEN = 'opentb-app-id-taken';

function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return 'w' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromApp(): string | null {
  if (!isAndroidApp()) return null;
  const hash = window.location.hash.replace(/^#/, '');
  const parts = hash.split('&');
  const mine = parts.find((p) => p.startsWith(PARAM));
  if (!mine) return null;
  // Leave the rest of the fragment (the phone's name) for its own reader.
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));
  let id = '';
  try { id = decodeURIComponent(mine.slice(PARAM.length)); } catch { return null; }
  // The app's ids start with 'a'. A page opened later in this tab (a link)
  // can't hand one over, and an app id kept here is never replaced.
  if (!VALID.test(id) || !id.startsWith('a')) return null;
  let kept: string | null = null;
  try { kept = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (kept && kept.startsWith('a') && kept !== id) return null;
  try {
    if (sessionStorage.getItem(TAKEN) && kept !== id) return null;
    sessionStorage.setItem(TAKEN, '1');
  } catch { /* storage blocked */ }
  return id;
}

// The id this device had before the Android app's took over (a page
// opened by an older app, which handed none over), until the server has
// moved the device's name, reports and rights to the new one.
const WAS = 'opentb-device-was';

function read(): string {
  let kept: string | null = null;
  try { kept = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  const app = fromApp();
  const id = app ?? (kept && VALID.test(kept) ? kept : randomId());
  if (id !== kept) {
    try {
      localStorage.setItem(KEY, id);
      if (app && kept && VALID.test(kept)) localStorage.setItem(WAS, kept);
    } catch { /* this visit only */ }
  }
  return id;
}

export const deviceId: string = read();

export function previousDeviceId(): string | null {
  try { return localStorage.getItem(WAS); } catch { return null; }
}
export function forgetPreviousDeviceId(): void {
  try { localStorage.removeItem(WAS); } catch { /* nothing kept */ }
}
