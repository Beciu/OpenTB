// Devices, feedback, and the server owner's pages.
//   POST /devices                      {id, name, was?}: this device's name (services/devices);
//                                      `was`, an id it had before, hands that one over
//   POST /feedback                     {text, page?}: a bug report or feedback (services/feedback)
//   GET  /admin/me                     whether this device has admin privileges (services/admin)
//   GET  /admin/info-stb-throttles     every info.stb throttle kept (services/throttleLog)
//   GET  /admin/feedback               every bug report and feedback sent
// The /admin pages answer admin devices only (403 ADMIN_ONLY elsewhere).

import { Hono } from 'hono';
import { DEVICE_HEADER, aliasDevice, cleanDeviceId, cleanDeviceName, deviceName, nameDevice } from '../services/devices.js';
import { fromOwnNetwork, inheritAdmin, isAdmin, maybeClaimAdmin } from '../services/admin.js';
import { MAX_PER_DAY, MAX_TEXT, addFeedback, allFeedback, sentToday } from '../services/feedback.js';
import { KEPT_DAYS, SERVER, throttleEvents } from '../services/throttleLog.js';

export const devicesRouter = new Hono();

devicesRouter.post('/devices', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { id?: unknown; name?: unknown; was?: unknown } | null;
  const id = cleanDeviceId(body?.id);
  const name = cleanDeviceName(body?.name);
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  nameDevice(id, name);
  // The id this device had before (a browser id, now the Android app's).
  const was = cleanDeviceId(body?.was);
  if (was && aliasDevice(was, id)) await inheritAdmin(c, was, id);
  await maybeClaimAdmin(c, id, name);
  return c.body(null, 204);
});

devicesRouter.post('/feedback', async (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  const body = (await c.req.json().catch(() => null)) as { text?: unknown; page?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > MAX_TEXT) return c.json({ error: 'MALFORMED_REQUEST', max: MAX_TEXT }, 400);
  if (sentToday(id) >= MAX_PER_DAY) return c.json({ error: 'DAILY_LIMIT', limit: MAX_PER_DAY }, 429);
  const ua = c.req.header('user-agent') ?? '';
  const appV = /OpenTBAndroid\/([\w.-]+)/.exec(ua)?.[1];
  const webV = typeof c.req.header('x-opentb-version') === 'string' ? c.req.header('x-opentb-version') : null;
  addFeedback({
    at: new Date().toISOString(),
    device_id: id,
    device_name: deviceName(id),
    app: appV ? `android ${appV}` : webV ? `web ${webV}` : null,
    page: typeof body?.page === 'string' ? body.page.slice(0, 200) : null,
    text,
  });
  return c.json({ ok: true }, 201);
});

devicesRouter.get('/admin/me', async (c) => c.json({ admin: await isAdmin(c), own_network: await fromOwnNetwork(c) }));

devicesRouter.use('/admin/*', async (c, next) => {
  if (c.req.path.endsWith('/admin/me')) return next();
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  return next();
});

devicesRouter.get('/admin/feedback', (c) => {
  const items = allFeedback();
  return c.json({ total: items.length, items: items.map((f) => ({ ...f, device_name: deviceName(f.device_id) ?? f.device_name })) });
});

const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

devicesRouter.get('/admin/info-stb-throttles', (c) => {
  const limit = Math.min(1000, Math.max(0, Number(c.req.query('limit') ?? 300) || 0));
  const events = throttleEvents();
  const who = (id: string) => (id === SERVER ? null : deviceName(id));

  const days = new Map<string, { day: string; total: number; paused: number; failed: number }>();
  const devices = new Map<string, { id: string; name: string | null; throttles: number; calls: number }>();
  for (const e of events) {
    const day = dayOf(e.at);
    const d = days.get(day) ?? { day, total: 0, paused: 0, failed: 0 };
    d.total++;
    if (e.kind === 'paused') d.paused++;
    if (e.failed) d.failed++;
    days.set(day, d);
    for (const [id, n] of Object.entries(e.devices)) {
      const dv = devices.get(id) ?? { id, name: who(id), throttles: 0, calls: 0 };
      dv.throttles++;
      dv.calls += n;
      devices.set(id, dv);
    }
  }
  const today = days.get(dayOf(new Date().toISOString()));
  return c.json({
    kept_days: KEPT_DAYS,
    total: events.length,
    today: today ?? { day: dayOf(new Date().toISOString()), total: 0, paused: 0, failed: 0 },
    by_day: [...days.values()].reverse(),
    by_device: [...devices.values()].sort((a, b) => b.throttles - a.throttles || b.calls - a.calls),
    events: (limit ? events.slice(-limit).reverse() : []).map((e) => ({
      ...e,
      devices: Object.entries(e.devices)
        .sort((a, b) => b[1] - a[1])
        .map(([id, calls]) => ({ id, name: who(id), calls })),
    })),
  });
});
