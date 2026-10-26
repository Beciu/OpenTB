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
import { clientKey } from '../middleware/rateLimit.js';
import { callerOf, type Caller } from './admins.js';

// A private, loopback or link-local address.
export function isPrivateAddress(ip: string | null): boolean {
  if (!ip) return false;
  const a = ip.toLowerCase().replace(/^::ffff:/, '');
  if (/^(127|10)\.\d+\.\d+\.\d+$/.test(a) || /^192\.168\.\d+\.\d+$/.test(a) || /^169\.254\.\d+\.\d+$/.test(a)) return true;
  const m = /^172\.(\d+)\.\d+\.\d+$/.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe80:/.test(a);
}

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

/** The call comes from the server's own network. */
export async function fromOwnNetwork(c: Context): Promise<boolean> {
  const ip = clientKey(c);
  if (isPrivateAddress(ip)) return true;
  return !!ip && (await serverPublicAddresses()).has(ip.replace(/^::ffff:/, ''));
}

export type AdminAccess = { caller: Caller; lan: boolean };

/** How the calling device is an admin: as a person's client, through ADMIN_LAN, or not at all. */
export async function adminAccess(c: Context): Promise<AdminAccess | null> {
  const caller = callerOf(c);
  if (caller) return { caller, lan: false };
  if (config.adminLan && (await fromOwnNetwork(c))) return { caller: null, lan: true };
  return null;
}

/** The calling device sees the admin pages. */
export async function isAdmin(c: Context): Promise<boolean> {
  return (await adminAccess(c)) !== null;
}
