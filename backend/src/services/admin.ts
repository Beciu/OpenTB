// Admin pages (the info.stb throttle log, the bug reports and feedback
// riders sent, the admin people): for a signed-in admin session only
// (services/admins). Being on the server's own network no longer counts.

import type { Context } from 'hono';
import { callerOf } from './admins.js';

/** The calling device sees the admin pages. */
export async function isAdmin(c: Context): Promise<boolean> {
  return callerOf(c) !== null;
}

const hostOf = (v: string | undefined | null): string => {
  if (!v) return '';
  try { return new URL(v.includes('://') ? v : `http://${v}`).hostname.toLowerCase(); } catch { return ''; }
};

/**
 * A call that changes something comes from OpenTB's own page: its Origin
 * is this server's address. The session cookie is SameSite=Strict, but a
 * neighbour under the same site (another name under the same domain)
 * would still get it sent; the Origin tells them apart.
 */
export function fromOwnPage(c: Context): boolean {
  const origin = c.req.header('origin');
  if (!origin) return false;
  const o = hostOf(origin);
  const served = [c.req.header('x-forwarded-host'), c.req.header('host')].map((h) => hostOf(h?.split(',')[0].trim()));
  return !!o && served.includes(o);
}
