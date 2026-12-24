// The question about the new vehicle movement (services/motionRatings).
//   POST /motion-ratings         {score: 1..5}: this device's answer; the first one counts
//   GET  /admin/motion-ratings   every answer, how many of each, the average (admins)

import { Hono } from 'hono';
import { addToday, countToday, limitKey } from '../middleware/rateLimit.js';
import { isAdmin } from '../services/admin.js';
import { DEVICE_HEADER, cleanDeviceId, deviceName } from '../services/devices.js';
import { addMotionRating, hasRated, motionRatings } from '../services/motionRatings.js';
import { appOf } from '../services/callerApp.js';

export const motionRatingsRouter = new Hono();

// Answers per network address per day: a household, not a script making up devices.
export const MAX_PER_ADDRESS = 20;

motionRatingsRouter.post('/motion-ratings', async (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  const body = (await c.req.json().catch(() => null)) as { score?: unknown } | null;
  const score = body?.score;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  // Sent again because the first reply got lost: the answer stays as it was.
  if (hasRated(id)) return c.json({ ok: true });
  const address = `motion-rating:${limitKey(c) ?? '?'}`;
  if (countToday(address) >= MAX_PER_ADDRESS) return c.json({ error: 'DAILY_LIMIT' }, 429);
  addToday(address);
  addMotionRating({ at: new Date().toISOString(), device_id: id, device_name: deviceName(id), app: appOf(c), score });
  return c.json({ ok: true }, 201);
});

motionRatingsRouter.get('/admin/motion-ratings', async (c) => {
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  const r = motionRatings();
  return c.json({ ...r, items: r.items.map((x) => ({ ...x, device_name: deviceName(x.device_id) ?? x.device_name })) });
});
