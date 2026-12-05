// Whether the phone is saving battery, for work OpenTB can skip then (the
// GPS kept running between pages, MyLocation).
//
// No browser tells a page that battery saver is on. The Android app does:
// it reads Android's own setting and hands it over in the #fragment
// (opentb-saver=1 or 0), when a page opens and again whenever it changes
// (the same page with a new #fragment doesn't load again). In a browser,
// the battery level stands in where the browser gives it (Chrome, Edge,
// Samsung Internet): not charging and at LOW_LEVEL or under is when phones
// turn battery saver on or offer to. Firefox and Safari give nothing, so
// there it counts as off.

import { isAndroidApp } from './androidApp';

const PARAM = 'opentb-saver=';
const LOW_LEVEL = 0.2;

let fromApp: boolean | null = null;
type Battery = { charging: boolean; level: number };
let battery: Battery | null = null;

function takeFromAddress() {
  if (!isAndroidApp()) return;
  const parts = window.location.hash.replace(/^#/, '').split('&');
  const mine = parts.find((p) => p.startsWith(PARAM));
  if (!mine) return;
  // Leave the rest of the fragment for its own readers.
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));
  const v = mine.slice(PARAM.length);
  if (v === '1' || v === '0') fromApp = v === '1';
}
takeFromAddress();
window.addEventListener('hashchange', takeFromAddress);

try {
  const get = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery;
  // The object stays live: its charging and level follow the phone.
  get?.call(navigator).then((b) => { battery = b; }, () => {});
} catch { /* no battery API */ }

export function savingPower(): boolean {
  if (fromApp != null) return fromApp;
  return !!battery && !battery.charging && battery.level <= LOW_LEVEL;
}
