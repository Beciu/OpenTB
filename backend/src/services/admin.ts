// Admin pages (the info.stb throttle log, the bug reports and feedback
// riders sent, the admin people): for the admin people's clients, from
// anywhere (services/admins), and, with ADMIN_LAN=on, for every device on
// the server's own network too. Being on that network also lets the very
// first person claim the server while nobody runs it.
// A call is from the server's own network when it comes from a private
// address, or from the address PUBLIC_HOST points at (at home, the
// router hands a call to the server's internet address back inside,
// from that address).

import dns from 'node:dns';
import type { Context } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';
import { clientKey, isPrivateAddress } from '../middleware/rateLimit.js';
import { callerOf, type Caller } from './admins.js';

// The addresses PUBLIC_HOST points at, looked up every 10 minutes.
let publicAddrs: { at: number; addrs: Set<string> } = { at: 0, addrs: new Set() };
async function serverPublicAddresses(): Promise<Set<string>> {
  if (!config.publicHost) return publicAddrs.addrs;
  if (Date.now() - publicAddrs.at > 600_000) {
    publicAddrs.at = Date.now();
    try {
      const found = await dns.promises.lookup(config.publicHost, { all: true });
      publicAddrs.addrs = new Set(found.map((f) => f.address));
    } catch (err) {
      log.warn('PUBLIC_HOST lookup failed', { host: config.publicHost, err: String(err) });
    }
  }
  return publicAddrs.addrs;
}

// Host names a home server is reached by: an address, localhost, a
// one-word or home-network name, or PUBLIC_HOST. Anything else (a
// website's name pointed at the server, DNS rebinding) gets no home rights.
const hostOf = (v: string | undefined | null): string => {
  if (!v) return '';
  try { return new URL(v.includes('://') ? v : `http://${v}`).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return ''; }
};
const isIpLiteral = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
function ownName(h: string): boolean {
  if (!h) return true;
  if (isIpLiteral(h) || h === 'localhost' || !h.includes('.')) return true;
  if (/\.(local|lan|home|internal|home\.arpa)$/.test(h)) return true;
  return !!config.publicHost && h === config.publicHost.toLowerCase();
}
/** The call is from OpenTB's own page, under a name of this server. */
function ownPage(c: Context): boolean {
  const host = hostOf(c.req.header('host'));
  if (!ownName(host)) return false;
  // Browsers send Origin on POSTs and cross-origin calls; over plain http
  // they leave out Sec-Fetch-Site, so Origin is what tells another site.
  const origin = c.req.header('origin');
  if (!origin) return true;
  const o = hostOf(origin);
  return o === host || o === hostOf(c.req.header('x-forwarded-host')) || (isIpLiteral(o) && isPrivateAddress(o)) || o === 'localhost';
}

/** The call comes from the server's own network. */
export async function fromOwnNetwork(c: Context): Promise<boolean> {
  if (!ownPage(c)) return false;
  const ip = clientKey(c);
  if (isPrivateAddress(ip)) return true;
  return !!ip && (await serverPublicAddresses()).has(ip.replace(/^::ffff:/, ''));
}

export type AdminAccess = { caller: Caller; lan: boolean };

/** How the calling device is an admin: as a person's client, through ADMIN_LAN, or not at all. */
export async function adminAccess(c: Context): Promise<AdminAccess | null> {
  const caller = callerOf(c);
  if (caller) return { caller, lan: false };
  // ADMIN_LAN trusts the caller's network, so a page on another site that
  // a home-network browser opens must not borrow it (browsers say so in
  // Sec-Fetch-Site; the app's own pages are same-origin).
  const site = c.req.header('sec-fetch-site');
  const ownPage = !site || site === 'same-origin' || site === 'none';
  if (config.adminLan && ownPage && (await fromOwnNetwork(c))) return { caller: null, lan: true };
  return null;
}

/** The calling device sees the admin pages. */
export async function isAdmin(c: Context): Promise<boolean> {
  return (await adminAccess(c)) !== null;
}
