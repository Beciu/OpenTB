// Admin sign-in (backend services/admins). The session is a cookie the
// page can't read; this file only starts and ends it:
//   - a passkey (fingerprint, face, screen lock), where the browser and
//     the address allow one: a name over https, or localhost;
//   - asking an admin's other device to approve this one (a number shown
//     here, picked there), where passkeys don't work;
//   - a one-time code: an invite from the owner, or the server's setup code.
// Risky changes need a fresh fingerprint: `freshen` gives one.
//
// Devices signed in with the old admin key (before 0.6.0) swap it once
// for a session as this file loads, and the key leaves this device.

import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { DEVICE_HEADER, deviceId } from './deviceId';

export const ADMIN_CHANGED = 'opentb-admin-changed';
const changed = () => window.dispatchEvent(new Event(ADMIN_CHANGED));

export class AdminAuthError extends Error {
  constructor(public code: string | null) { super(code ?? 'NETWORK'); }
}

async function post<T>(url: string, body: unknown = {}, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', [DEVICE_HEADER]: deviceId, ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AdminAuthError(null);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new AdminAuthError(data?.error ?? null);
  return data as T;
}

/** Passkeys work here: the browser has them, and this address allows them. */
export function passkeysHere(): boolean {
  const h = location.hostname;
  const named = !/^\d{1,3}(\.\d{1,3}){3}$/.test(h) && !h.includes(':');
  return named && (window.isSecureContext || h === 'localhost') && browserSupportsWebAuthn();
}

// The passkey prompt was closed or timed out: not an error worth a red line.
const cancelled = (e: unknown) => e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError');

/** Signs in with a passkey (or, signed in already, makes this session fresh). False when the person closed the prompt. */
export async function signInWithPasskey(): Promise<boolean> {
  const { ticket, options } = await post<{ ticket: string; options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('/api/v1/admins/passkey/options');
  let response;
  try { response = await startAuthentication({ optionsJSON: options }); } catch (e) { if (cancelled(e)) return false; throw new AdminAuthError('PASSKEY_FAILED'); }
  await post('/api/v1/admins/passkey', { ticket, response });
  changed();
  return true;
}
export const freshen = signInWithPasskey;

/** Adds a passkey on this device for the signed-in person. False when the prompt was closed. */
export async function addPasskey(): Promise<boolean> {
  const { ticket, options } = await post<{ ticket: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>('/api/v1/admin/passkey/options');
  let response;
  try { response = await startRegistration({ optionsJSON: options }); } catch (e) {
    if (cancelled(e)) return false;
    if (e instanceof Error && e.name === 'InvalidStateError') throw new AdminAuthError('PASSKEY_EXISTS');
    throw new AdminAuthError('PASSKEY_FAILED');
  }
  await post('/api/v1/admin/passkey', { ticket, response });
  changed();
  return true;
}

/** An invite or the setup code (with a name, for the first person). */
export async function redeemCode(code: string, name?: string): Promise<{ person: { name: string }; what: 'setup' | 'recovery' | 'invite' }> {
  const r = await post<{ person: { name: string }; what: 'setup' | 'recovery' | 'invite' }>('/api/v1/admins/code', { code, ...(name ? { name } : {}) });
  changed();
  return r;
}

export type Request = { id: string; number: number; expires_at: string };
/** Asks an admin's other device to approve this one. Show `number` until `waitForApproval` ends. */
export async function askApproval(): Promise<Request & { secret: string }> {
  return post('/api/v1/admins/approve');
}
/** Waits for the answer: 'approved' signs this device in. A lost connection is tried again until the request ends. */
export async function waitForApproval(r: Request & { secret: string }, signal: AbortSignal): Promise<'approved' | 'denied' | 'expired' | 'cancelled'> {
  const end = Date.parse(r.expires_at) + 60_000;   // the server keeps an answer a minute longer
  while (!signal.aborted) {
    try {
      const { state } = await post<{ state: 'pending' | 'approved' | 'denied' | 'expired' }>('/api/v1/admins/approve/poll', { id: r.id, secret: r.secret });
      if (state === 'approved') { changed(); return state; }
      if (state !== 'pending') return state;
    } catch (e) {
      if (!(e instanceof AdminAuthError) || e.code !== null) throw e;
      if (Date.now() > end) return 'expired';
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
  return 'cancelled';
}

export async function signOut(): Promise<void> {
  await post('/api/v1/admins/signout').catch(() => {});
  changed();
}

// The invite link's code ("#opentb-admin-invite=XXXX-XXXX-XXXX"), taken
// out of the address as the page opens, for the admins page to offer.
const INVITE = 'opentb-admin-invite=';
let invite: string | null = null;
export const pendingInvite = () => invite;
export const inviteUrl = (code: string) => `${location.origin}/settings/admins#${INVITE}${encodeURIComponent(code)}`;
(function takeInvite() {
  const parts = location.hash.replace(/^#/, '').split('&');
  const mine = parts.find((p) => p.startsWith(INVITE));
  if (!mine) return;
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  try { invite = decodeURIComponent(mine.slice(INVITE.length)); } catch { /* bad encoding */ }
})();

// The old admin key, swapped once for a session, then gone from here.
// shortcut: works only in the 14 days after 0.6.0 (services/admins ADMIN_HEADER); remove after 0.6.1.
const OLD_KEY = 'opentb-admin-key';
(function swapOldKey() {
  let key: string | null = null;
  try { key = localStorage.getItem(OLD_KEY); } catch { return; }
  if (!key) return;
  const drop = () => { try { localStorage.removeItem(OLD_KEY); } catch { /* gone with the page */ } };
  // Kept on a network error, to swap next time; dropped once the server has answered.
  post('/api/v1/admins/migrate', {}, { 'X-OpenTB-Admin': key })
    .then(() => { drop(); changed(); }, (e) => { if (e instanceof AdminAuthError && e.code) drop(); });
})();
