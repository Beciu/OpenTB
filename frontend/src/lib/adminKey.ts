// This client's admin key (backend services/admins): handed out once,
// when the server is claimed or a link code is redeemed, then sent as
// X-OpenTB-Admin on admin calls (api.ts). Kept with the settings
// ("opentb-" keys), so the IndexedDB copy keeps it, and in the Android app
// it follows the app between its home and internet addresses (lib/appState).
//
// A link that carries a code ("#opentb-admin-link=XXXX-XXXX-XXXX", from
// another of the person's clients: the app opens the phone's browser with
// one, and the browser opens the app with one) is redeemed by itself when
// the page opens.

import './appState';
import { DEVICE_HEADER, deviceId } from './deviceId';

const KEY = 'opentb-admin-key';
export const ADMIN_HEADER = 'X-OpenTB-Admin';
const PARAM = 'opentb-admin-link=';
// The admin pages ask again when this fires (lib/admin).
export const ADMIN_CHANGED = 'opentb-admin-changed';

export function adminKey(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

export function setAdminKey(key: string | null): void {
  try {
    if (key) localStorage.setItem(KEY, key);
    else localStorage.removeItem(KEY);
  } catch { /* this visit only */ }
  window.dispatchEvent(new Event(ADMIN_CHANGED));
}

export const adminHeaders = (): Record<string, string> => {
  const k = adminKey();
  return k ? { [ADMIN_HEADER]: k } : {};
};

export type Redeemed = { ok: true; name: string } | { ok: false; code: string | null };

/** Joins this client to the person a link code belongs to. */
export async function redeemAdminLink(code: string): Promise<Redeemed> {
  try {
    const res = await fetch('/api/v1/admins/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEVICE_HEADER]: deviceId },
      body: JSON.stringify({ code }),
    });
    const body = (await res.json().catch(() => null)) as { key?: string; person?: { name: string }; error?: string } | null;
    if (!res.ok || !body?.key) return { ok: false, code: body?.error ?? null };
    setAdminKey(body.key);
    return { ok: true, name: body.person?.name ?? '' };
  } catch {
    return { ok: false, code: null };
  }
}

// The outcome of the last link opened, for the admins page to say; it
// hears of a new one through ADMIN_LINKED.
let fromLink: Promise<Redeemed> | null = null;
export const linkOutcome = () => fromLink;
export const ADMIN_LINKED = 'opentb-admin-linked';

// As the page opens, and when a link arrives while it is open already
// (the same page with a new #fragment doesn't load again).
function takeLinkFromAddress() {
  const parts = window.location.hash.replace(/^#/, '').split('&');
  const mine = parts.find((p) => p.startsWith(PARAM));
  if (!mine) return;
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : ''));
  let code = '';
  try { code = decodeURIComponent(mine.slice(PARAM.length)); } catch { /* bad encoding */ }
  if (!code) return;
  // This browser already has an admin key: ask before replacing it (a
  // link someone else made would sign this browser in as them).
  if (adminKey()) {
    let ro = true;
    try { ro = !/"language":"en"/.test(localStorage.getItem('opentb-settings') ?? ''); } catch { /* default */ }
    const ask = ro
      ? 'Acest browser are deja acces de administrator. Îl înlocuiești cu cel din link?'
      : 'This browser already has admin access. Replace it with the one from this link?';
    if (!window.confirm(ask)) return;
  }
  fromLink = redeemAdminLink(code);
  window.dispatchEvent(new Event(ADMIN_LINKED));
}
takeLinkFromAddress();
window.addEventListener('hashchange', takeLinkFromAddress);

/** The address that opens the admins page here and redeems `code`. */
export const linkUrl = (code: string) => `${window.location.origin}/settings/admins#${PARAM}${encodeURIComponent(code)}`;
