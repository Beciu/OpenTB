// Admin pages (the info.stb throttle log, the bug reports and feedback
// riders sent, the admin people): for a signed-in admin session only
// (services/admins). Being on the server's own network no longer counts.

import type { Context } from 'hono';
import { callerOf, sameServer } from './admins.js';

/** The calling device sees the admin pages. */
export async function isAdmin(c: Context): Promise<boolean> {
  return callerOf(c) !== null;
}

/**
 * A call that changes something comes from OpenTB's own page. The session
 * cookie is SameSite=Strict, but neighbours under the same site (another
 * name under the same domain, or another port) would still get it sent;
 * the Origin tells them apart.
 */
export function fromOwnPage(c: Context): boolean {
  return sameServer(c, c.req.header('origin'));
}
