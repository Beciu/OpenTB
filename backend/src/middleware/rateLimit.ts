import type { Context, MiddlewareHandler } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
let anonWarned = false;

// IP key resolution priority:
//   X-Forwarded-For first entry  (set by our nginx in prod)
//   X-Real-IP                    (alternate proxy convention)
//   underlying socket address    (when hitting the backend port directly)
//   null                         (truly unknown — skip rate-limit so a
//                                 single misconfigured proxy doesn't make
//                                 every caller share one bucket)
export function clientKey(c: Context): string | null {
  const xff = c.req.header('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  const xri = c.req.header('x-real-ip');
  if (xri) return xri;
  // @hono/node-server stashes the underlying IncomingMessage on env.
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  const sock = env?.incoming?.socket?.remoteAddress;
  if (sock) return sock;
  return null;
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
