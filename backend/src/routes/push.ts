import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pushSubscriptions } from '../db/schema.js';
import { config } from '../config.js';
import { APP_ENDPOINT, cleanPrefs, pushEnabled, sendTest, takeInbox } from '../services/pushNotify.js';
import { DEVICE_HEADER, cleanDeviceId } from '../services/devices.js';
import { addToday, clientKey, countToday } from '../middleware/rateLimit.js';

// New push subscriptions one address may add a day.
const MAX_NEW_SUBSCRIPTIONS_PER_DAY = 20;

// Favourite-stop notifications (services/pushNotify).
//   GET    /push/key           the server's public key, to subscribe with
//   PUT    /push/subscription  save this browser's subscription + prefs
//   DELETE /push/subscription  forget it
//   POST   /push/test          send it one test notification
//   GET    /push/inbox?endpoint=opentb-app:…   the Android app collects its
//                                              waiting notifications
export const pushRouter = new Hono();

// The server posts to whatever address a subscription names, so only the
// browsers' real push services are accepted.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /\.push\.apple\.com$/,
];
function pushEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 1024) return null;
  // The Android app: notifications wait for it in the inbox.
  if (APP_ENDPOINT.test(raw)) return raw;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname)) ? u.toString() : null;
  } catch {
    return null;
  }
}

pushRouter.get('/push/key', (c) => {
  if (!pushEnabled()) return c.json({ error: 'PUSH_DISABLED' }, 503);
  return c.json({ publicKey: config.vapid.publicKey });
});

pushRouter.put('/push/subscription', async (c) => {
  if (!pushEnabled()) return c.json({ error: 'PUSH_DISABLED' }, 503);
  const body = await c.req.json().catch(() => null) as {
    subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    prefs?: unknown;
    lang?: unknown;
  } | null;
  const endpoint = pushEndpoint(body?.subscription?.endpoint);
  // The app has no encryption keys: nothing is sent to it, it collects.
  const isApp = !!endpoint && APP_ENDPOINT.test(endpoint);
  const p256dh = isApp ? '-' : body?.subscription?.keys?.p256dh;
  const auth = isApp ? '-' : body?.subscription?.keys?.auth;
  const prefs = cleanPrefs(body?.prefs);
  if (!endpoint || typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100 || !prefs) {
    return c.json({ error: 'INVALID_SUBSCRIPTION' }, 400);
  }
  const lang = body?.lang === 'en' ? 'en' : 'ro';
  // Which device it is on: an admin can message one device (deviceMessages).
  const deviceId = cleanDeviceId(c.req.header(DEVICE_HEADER));
  // New subscriptions per address per day (each one adds work to every
  // alert's fan-out); updating one already here is free.
  const known = await db.select({ e: pushSubscriptions.endpoint }).from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).limit(1);
  const bucket = `push:${clientKey(c) ?? '?'}`;
  if (known.length === 0) {
    if (countToday(bucket) >= MAX_NEW_SUBSCRIPTIONS_PER_DAY) return c.json({ error: 'DAILY_LIMIT' }, 429);
    addToday(bucket);
  }
  await db.insert(pushSubscriptions)
    .values({ endpoint, p256dh, auth, prefs, lang, deviceId })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { p256dh, auth, prefs, lang, updatedAt: sql`now()`, ...(deviceId ? { deviceId } : {}) },
    });
  return c.json({ ok: true });
});

pushRouter.delete('/push/subscription', async (c) => {
  const body = await c.req.json().catch(() => null) as { endpoint?: unknown } | null;
  const endpoint = pushEndpoint(body?.endpoint);
  if (!endpoint) return c.json({ error: 'INVALID_SUBSCRIPTION' }, 400);
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  return c.json({ ok: true });
});

pushRouter.get('/push/inbox', async (c) => {
  const endpoint = c.req.query('endpoint') ?? '';
  if (!APP_ENDPOINT.test(endpoint)) return c.json({ error: 'INVALID_SUBSCRIPTION' }, 400);
  const messages = await takeInbox(endpoint);
  return messages ? c.json({ messages }) : c.json({ error: 'NOT_SUBSCRIBED' }, 404);
});

pushRouter.post('/push/test', async (c) => {
  const body = await c.req.json().catch(() => null) as { endpoint?: unknown } | null;
  const endpoint = pushEndpoint(body?.endpoint);
  if (!endpoint) return c.json({ error: 'INVALID_SUBSCRIPTION' }, 400);
  return (await sendTest(endpoint)) ? c.json({ ok: true }) : c.json({ error: 'NOT_SUBSCRIBED' }, 404);
});
