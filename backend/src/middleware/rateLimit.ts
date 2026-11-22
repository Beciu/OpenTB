import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context, MiddlewareHandler } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let anonWarned = false;

// The visitor's IP (rate limits; one AC vote per person per vehicle).
//   X-Forwarded-For: every proxy in front of the backend appends the
//     address it saw, so with TRUSTED_PROXY_HOPS proxies (1 = OpenTB's own
//     nginx; 2 with another reverse proxy in front of it) the visitor is
//     the entry that many places from the end. Anything to its left was
//     written by the visitor and is ignored: taking the first entry let
//     anyone count as as many "people" as they made up addresses.
//   X-Real-IP                    (alternate proxy convention)
//   underlying socket address    (a caller talking to the backend directly)
//   null                         (truly unknown — skip rate-limit so a
//                                 single misconfigured proxy doesn't make
//                                 every caller share one bucket)
// The two headers only count when the connection comes from a private or
// loopback address, where OpenTB's nginx (and a reverse proxy in front of it)
// reach the backend from. A caller on a public address reached the backend
// port directly and wrote those headers itself: believing them let anyone
// pass as the server's own network (claim, ADMIN_LAN) and pick their own
// rate-limit bucket.
// The caller's address for the running API call (clientKey), so shared
// upstream queues can give each caller only a fair share; undefined for the
// server's own jobs.
const currentClient = new AsyncLocalStorage<string>();
export const clientContext: MiddlewareHandler = (c, next) => currentClient.run(clientKey(c) ?? '?', next);
export const requestClient = (): string | undefined => currentClient.getStore();

export function clientKey(c: Context): string | null {
  // @hono/node-server stashes the underlying IncomingMessage on env.
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const sock = env?.incoming?.socket?.remoteAddress ?? null;
  if (!isPrivateAddress(sock)) return sock;
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const hops = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops[Math.max(0, hops.length - config.trustedProxyHops)]!;
  }
  const xri = c.req.header('x-real-ip');
  if (xri) return xri;
  return sock;
}

// A private, loopback or link-local address.
export function isPrivateAddress(ip: string | null): boolean {
  if (!ip) return false;
  const a = ip.toLowerCase().replace(/^::ffff:/, '');
  if (/^(127|10)\.\d+\.\d+\.\d+$/.test(a) || /^192\.168\.\d+\.\d+$/.test(a) || /^169\.254\.\d+\.\d+$/.test(a)) return true;
  const m = /^172\.(\d+)\.\d+\.\d+$/.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return a === '::1' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe80:/.test(a);
}

export const rateLimit: MiddlewareHandler = async (c, next) => {
  const now = Date.now();
  const key = clientKey(c);

  if (key === null) {
    // Loud once, then silent — repeated lines would just spam.
    if (!anonWarned) {
      anonWarned = true;
      log.warn('rate-limit: client IP unavailable, requests will pass un-rate-limited',
        { path: c.req.path });
    }
    await next();
    return;
  }

  const b = buckets.get(key);
  let remaining: number;
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + config.rateLimit.windowMs });
    remaining = config.rateLimit.max - 1;
  } else {
    b.count++;
    remaining = Math.max(0, config.rateLimit.max - b.count);
    if (b.count > config.rateLimit.max) {
      const retryAfter = Math.ceil((b.resetAt - now) / 1000);
      c.header('Retry-After', String(retryAfter));
      c.header('X-RateLimit-Limit', String(config.rateLimit.max));
      c.header('X-RateLimit-Remaining', '0');
      return c.json({ error: 'RATE_LIMITED' }, 429);
    }
  }

  // Always advertise the rate budget — useful for clients tuning their
  // poll cadence.
  c.header('X-RateLimit-Limit', String(config.rateLimit.max));
  c.header('X-RateLimit-Remaining', String(remaining));

  // Best-effort cleanup: every ~1k requests, sweep expired buckets.
  if (buckets.size > 1024 && Math.random() < 0.01) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }

  await next();
};

// Per-address counts for the day (Bucharest), for limits that must not
// depend on the device id a caller sends (anyone can make up new ones).
// shortcut: kept in memory, so a restart resets today's counts; persist if that ever matters.
const daily = new Map<string, { day: string; n: number }>();
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
export function countToday(key: string): number {
  const e = daily.get(key);
  return e && e.day === today() ? e.n : 0;
}
export function addToday(key: string): void {
  const day = today();
  if (daily.size > 50_000) for (const [k, v] of daily) if (v.day !== day) daily.delete(k);
  daily.set(key, { day, n: countToday(key) + 1 });
}
