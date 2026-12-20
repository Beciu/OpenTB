// Devices, feedback, and the server owner's pages.
//   POST /devices                      {id, name, was?}: this device's name (services/devices);
//                                      `was`, an id it had before, hands that one over
//   POST /feedback                     {text, page?}: a bug report or feedback (services/feedback);
//                                      as multipart form data, with up to 10 MB of `files` too
//   GET  /admin/info-stb-throttles     every info.stb throttle kept (services/throttleLog);
//                                      ?hide=id,id leaves devices out, ?only=id follows one,
//                                      ?days=YYYY-MM-DD,… keeps only those days
//   GET  /admin/feedback               every bug report and feedback sent
//   GET  /admin/feedback/:id/files/:file one file sent with one
//   GET  /admin/devices                 the named devices, to message one
//   GET  /admin/unknown-vehicles        fleet numbers seen live with no model, in runs
//   GET|POST /admin/device-messages     the messages sent / send one (services/deviceMessages)
//   DELETE /admin/device-messages/:id   take one back
//   GET  /device-messages               what waits for this device; …/:id/media its picture;
//   POST /device-messages/:id/seen      closed on the device
// The /admin pages answer admins only (403 ADMIN_ONLY elsewhere): admin
// people's clients and, with ADMIN_LAN=on, the server's own network
// (services/admin). /admin/me (routes/admins) answers everyone.

import fs from 'node:fs';
import { Hono, type Context } from 'hono';
import { DEVICE_HEADER, aliasDevice, canAlias, cleanDeviceId, cleanDeviceName, deviceName, namedDevices, nameDevice } from '../services/devices.js';
import { isAdmin } from '../services/admin.js';
import {
  MAX_MEDIA_BYTES, MAX_TEXT as MAX_MESSAGE_TEXT, MEDIA_TYPES,
  addDeviceMessage, allDeviceMessages, deleteDeviceMessage, markSeen, messageFor, readMedia, unseenFor,
} from '../services/deviceMessages.js';
import { deviceSubscriptions, notifyDevice } from '../services/pushNotify.js';
import {
  MAX_FILES, MAX_FILES_BYTES, MAX_FILES_BYTES_PER_ADDRESS, MAX_PER_DAY, MAX_PER_DAY_PER_ADDRESS, MAX_STORED_FILES_BYTES,
  MAX_TEXT, SHARING_REQUEST_PAGE, SHARING_REQUEST_TEXT,
  addFeedback, addSharingRequest, allFeedback, feedbackFile, newFeedbackId, noteSentFrom, saveFeedbackFiles, sentToday, sentTodayFrom,
  storedFilesBytes, type Feedback, type FeedbackFile,
} from '../services/feedback.js';
import { addToday, countToday, limitKey } from '../middleware/rateLimit.js';
import { KEPT_DAYS, NO_DEVICE, SERVER, throttleEvents } from '../services/throttleLog.js';
import { allSeen, noteSeen, serverDaysAfter, setKeep } from '../services/deviceSeen.js';
import { cleanupState, recentRemovals, runCleanup } from '../services/deviceCleanup.js';
import { callerOf, deviceKind } from '../services/admins.js';
import * as upstreamHealth from '../services/upstreamHealth.js';
import { outageHistory } from '../services/sourceWatch.js';
import { unknownModelRuns } from '../services/fleetRegistry.js';
import { grantDevice, isGranted, noteRenamed } from '../services/access.js';
import { inviteOnly } from './access.js';

export const devicesRouter = new Hono();

// Name changes (a new device, or a new name) per address and per device per
// day: each one is a line in devices.csv, kept for good.
export const MAX_NAMINGS_PER_ADDRESS = 30;
export const MAX_RENAMES_PER_DEVICE = 5;

/**
 * Charge a naming of `id` as `name` to the caller's address; false over
 * the daily caps. Every route that names a device goes through here, so
 * no path names devices outside the caps. A name the device already has
 * costs nothing.
 */
export function chargeNaming(c: Context, id: string, name: string): boolean {
  if (deviceName(id) === name) return true;
  const address = `name:${limitKey(c) ?? '?'}`;
  if (countToday(address) >= MAX_NAMINGS_PER_ADDRESS || countToday(`rename:${id}`) >= MAX_RENAMES_PER_DEVICE) return false;
  addToday(address);
  addToday(`rename:${id}`);
  return true;
}

// The app and version a call came from, as the feedback list shows it.
function appOf(c: Context): string | null {
  const appV = /OpenTBAndroid\/([\w.-]{1,20})/.exec(c.req.header('user-agent') ?? '')?.[1];
  const webV = c.req.header('x-opentb-version');
  return appV ? `android ${appV}` : webV && /^[\w.+-]{1,20}$/.test(webV) ? `web ${webV}` : null;
}

devicesRouter.post('/devices', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { id?: unknown; name?: unknown; was?: unknown } | null;
  const id = cleanDeviceId(body?.id);
  const name = cleanDeviceName(body?.name);
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  // The id this device had before (a browser id, now the Android app's).
  // A handover writes a line to device-aliases.csv, so it counts against
  // the address's naming cap too, and a new id takes one handover a day.
  const was = cleanDeviceId(body?.was);
  const handover = !!was && canAlias(was, id);
  // A device not let in yet names itself with its invite (routes/access),
  // unless it hands over from an id that was let in (the Android app
  // taking over from the browser).
  if (inviteOnly() && !isGranted(id) && !(handover && was && isGranted(was)) && !callerOf(c)) {
    return c.json({ error: 'INVITE_REQUIRED' }, 403);
  }
  if (handover) {
    const address = `name:${limitKey(c) ?? '?'}`;
    if (countToday(address) >= MAX_NAMINGS_PER_ADDRESS || countToday(`handover:${id}`) >= 1) {
      return c.json({ error: 'DAILY_LIMIT' }, 429);
    }
  }
  if (!chargeNaming(c, id, name)) return c.json({ error: 'DAILY_LIMIT' }, 429);
  nameDevice(id, name);
  noteRenamed(id, name);
  if (handover && was) {
    addToday(`name:${limitKey(c) ?? '?'}`);
    addToday(`handover:${id}`);
    aliasDevice(was, id);
    if (isGranted(was)) grantDevice(id, 'handover');
  }
  noteSeen(id);
  return c.body(null, 204);
});

devicesRouter.post('/feedback', async (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  // JSON, or multipart form data when files come with it.
  let body: { text?: unknown; page?: unknown } | null;
  let files: File[] = [];
  if ((c.req.header('content-type') ?? '').startsWith('multipart/form-data')) {
    const form = await c.req.parseBody({ all: true }).catch(() => null);
    body = form ? { text: form.text, page: form.page } : null;
    const sent = form?.files;
    files = (Array.isArray(sent) ? sent : sent != null ? [sent] : []).filter((f): f is File => f instanceof File && f.size > 0);
  } else {
    body = (await c.req.json().catch(() => null)) as typeof body;
  }
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > MAX_TEXT) return c.json({ error: 'MALFORMED_REQUEST', max: MAX_TEXT }, 400);
  const bytes = files.reduce((n, f) => n + f.size, 0);
  if (files.length > MAX_FILES || bytes > MAX_FILES_BYTES) {
    return c.json({ error: 'FILES_TOO_LARGE', max_files: MAX_FILES, max_bytes: MAX_FILES_BYTES }, 413);
  }
  const address = limitKey(c);
  const fromHere = sentTodayFrom(address);
  if (sentToday(id) >= MAX_PER_DAY || fromHere.n >= MAX_PER_DAY_PER_ADDRESS) {
    return c.json({ error: 'DAILY_LIMIT', limit: MAX_PER_DAY }, 429);
  }
  if (bytes && fromHere.bytes + bytes > MAX_FILES_BYTES_PER_ADDRESS) {
    return c.json({ error: 'DAILY_LIMIT', limit: MAX_PER_DAY }, 429);
  }
  if (bytes && storedFilesBytes() + bytes > MAX_STORED_FILES_BYTES) return c.json({ error: 'STORAGE_FULL' }, 507);
  noteSentFrom(address, bytes);
  const feedbackId = newFeedbackId();
  let saved: FeedbackFile[] = [];
  if (files.length) {
    try {
      saved = await saveFeedbackFiles(feedbackId, files);
    } catch {
      return c.json({ error: 'FILES_NOT_SAVED' }, 500);
    }
  }
  addFeedback({
    at: new Date().toISOString(),
    device_id: id,
    device_name: deviceName(id),
    app: appOf(c),
    page: typeof body?.page === 'string' ? body.page.slice(0, 200) : null,
    text,
    id: feedbackId,
    ...(saved.length ? { files: saved } : {}),
  });
  return c.json({ ok: true }, 201);
});

// The AC tab's request to the admins to turn on sharing: fixed text, no cap
// on purpose (the owner wants every tap to reach the admins); a device's
// taps on one day are one stored entry with a count.
devicesRouter.post('/feedback/ac-sharing', (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  addSharingRequest({
    at: new Date().toISOString(),
    device_id: id,
    device_name: deviceName(id),
    app: appOf(c),
    page: SHARING_REQUEST_PAGE,
    text: SHARING_REQUEST_TEXT,
    id: newFeedbackId(),
  });
  return c.json({ ok: true }, 201);
});

devicesRouter.use('/admin/*', async (c, next) => {
  if (c.req.path.endsWith('/admin/me')) return next();
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  return next();
});

devicesRouter.get('/admin/feedback', (c) => {
  const all = allFeedback();
  // A device's sharing requests are one item (at its newest), with how many
  // it sent and when the first was: the spam stays, but is easy to follow.
  const items: Array<Feedback & { count?: number; first_at?: string }> = [];
  const requests = new Map<string, (typeof items)[number]>();
  for (const f of all) {
    const item = { ...f, device_name: deviceName(f.device_id) ?? f.device_name };
    if (f.page !== SHARING_REQUEST_PAGE) { items.push(item); continue; }
    const seen = requests.get(f.device_id);
    if (seen) { seen.count! += f.count ?? 1; seen.first_at = f.first_at ?? f.at; continue; }
    const first = { ...item, count: f.count ?? 1, first_at: f.first_at ?? f.at };
    requests.set(f.device_id, first);
    items.push(first);
  }
  return c.json({ total: all.length, items });
});

// A file sent with feedback. Shown in the browser only when it is a
// picture or a video; anything else downloads, so a sent page never runs
// as this site.
const SHOWN = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime))$/;
devicesRouter.get('/admin/feedback/:id/files/:file', async (c) => {
  const found = feedbackFile(c.req.param('id'), c.req.param('file'));
  if (!found) return c.json({ error: 'NOT_FOUND' }, 404);
  const data = await fs.promises.readFile(found.path).catch(() => null);
  if (!data) return c.json({ error: 'NOT_FOUND' }, 404);
  const shown = SHOWN.test(found.file.type);
  c.header('Content-Type', shown ? found.file.type : 'application/octet-stream');
  c.header('Content-Disposition', `${shown ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(found.file.name)}`);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  c.header('Cache-Control', 'private, no-store');
  return c.body(new Uint8Array(data));
});

/* ---- Messages to one device (services/deviceMessages) ---- */

// The named devices to pick from: whether each gets notifications, what it
// is, when it was last seen and whether it is kept from the clean-up
// (services/deviceCleanup), with what the clean-up did lately.
devicesRouter.get('/admin/devices', async (c) => {
  const seen = allSeen();
  const devices = await Promise.all(namedDevices().map(async (d) => {
    const s = seen.get(d.id);
    return {
      ...d,
      push: (await deviceSubscriptions(d.id)).length > 0,
      kind: deviceKind(d.id),
      last_seen: s?.last ?? null,
      away_days: s ? serverDaysAfter(s.last) : null,
      keep: s?.keep ?? false,
    };
  }));
  return c.json({ devices, cleanup: { ...cleanupState(), removed_30d: await recentRemovals(30) } });
});

devicesRouter.post('/admin/devices/:id/keep', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { keep?: unknown } | null;
  const id = cleanDeviceId(c.req.param('id'));
  if (!id || typeof body?.keep !== 'boolean') return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  return setKeep(id, body.keep) ? c.body(null, 204) : c.json({ error: 'NOT_FOUND' }, 404);
});

// The owner says yes to a clean-up that was held back for being big.
devicesRouter.post('/admin/devices/cleanup', async (c) => c.json(await runCleanup(true)));

devicesRouter.get('/admin/device-messages', (c) =>
  c.json({ messages: allDeviceMessages().map((m) => ({ ...m, to_name: deviceName(m.to) })) }));

// Multipart: to, text, media (a picture or GIF, optional), push ("1").
devicesRouter.post('/admin/device-messages', async (c) => {
  const form = await c.req.parseBody().catch(() => null);
  const to = cleanDeviceId(form?.to);
  if (!to || !deviceName(to)) return c.json({ error: 'UNKNOWN_DEVICE' }, 400);
  const text = typeof form?.text === 'string' ? form.text.trim() : '';
  const media = form?.media instanceof File && form.media.size > 0 ? form.media : null;
  if (text.length > MAX_MESSAGE_TEXT || (!text && !media)) return c.json({ error: 'MALFORMED_REQUEST', max: MAX_MESSAGE_TEXT }, 400);
  if (media && (!MEDIA_TYPES.test(media.type) || media.size > MAX_MEDIA_BYTES)) {
    return c.json({ error: 'BAD_MEDIA', max_bytes: MAX_MEDIA_BYTES }, 400);
  }
  const push = form?.push === '1';
  const by = callerOf(c)?.person.name ?? null;
  const m = await addDeviceMessage(to, text, media, by, push);
  const notified = push ? await notifyDevice(to, m.id, text) : 0;
  return c.json({ message: m, notified }, 201);
});

devicesRouter.delete('/admin/device-messages/:id', async (c) => {
  const m = messageFor(c.req.param('id'), null);
  if (!m) return c.json({ error: 'NOT_FOUND' }, 404);
  await deleteDeviceMessage(m);
  return c.body(null, 204);
});

devicesRouter.get('/admin/device-messages/:id/media', (c) => sendMedia(c, null));

// The device's own: what waits for it, its pictures, and closing one.
devicesRouter.get('/device-messages', (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (!id) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  c.header('Cache-Control', 'no-store');
  return c.json({ messages: unseenFor(id).map(({ id: mid, at, text, media, by }) => ({ id: mid, at, text, media, by })) });
});

devicesRouter.get('/device-messages/:id/media', (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  return id ? sendMedia(c, id) : c.json({ error: 'DEVICE_REQUIRED' }, 400);
});

devicesRouter.post('/device-messages/:id/seen', (c) => {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  const m = id ? messageFor(c.req.param('id'), id) : null;
  if (!m) return c.json({ error: 'NOT_FOUND' }, 404);
  markSeen(m);
  return c.body(null, 204);
});

async function sendMedia(c: Context, deviceId: string | null) {
  const m = messageFor(c.req.param('id') ?? '', deviceId);
  const data = m ? await readMedia(m) : null;
  if (!m?.media || !data) return c.json({ error: 'NOT_FOUND' }, 404);
  c.header('Content-Type', m.media.type);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Content-Security-Policy', "default-src 'none'; sandbox");
  c.header('Cache-Control', 'private, no-store');
  return c.body(new Uint8Array(data));
}

// The Bucharest day of an ISO time. Formatting with a time zone is slow
// (14 days of throttles took 2 to 10 s per request), and Bucharest is a
// whole number of hours off UTC, so each UTC hour is formatted once.
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' });
const dayByHour = new Map<string, string>();
function dayOf(iso: string): string {
  const hour = iso.slice(0, 13);
  let day = dayByHour.get(hour);
  if (day === undefined) {
    if (dayByHour.size > 5000) dayByHour.clear();
    day = dayFormat.format(new Date(iso));
    dayByHour.set(hour, day);
  }
  return day;
}

// Settings → API status: each API right now, and the outages the source
// watch saw (services/sourceWatch).
devicesRouter.get('/admin/api-status', (c) => c.json({ now: upstreamHealth.snapshotAll(), ...outageHistory() }));

// Settings → Vehicles with no model: fleet numbers seen live that no model
// covers, in runs of nearby numbers (services/fleetRegistry).
devicesRouter.get('/admin/unknown-vehicles', async (c) => c.json({ runs: await unknownModelRuns() }));

devicesRouter.get('/admin/info-stb-throttles', (c) => {
  const limit = Math.min(1000, Math.max(0, Number(c.req.query('limit') ?? 300) || 0));
  const events = throttleEvents();
  const who = (id: string) => (id === SERVER || id === NO_DEVICE ? null : deviceName(id));
  // Devices the owner ticked off (e.g. the server's own jobs): left out of
  // the event list, so `limit` counts only throttles someone else was in.
  const hide = new Set((c.req.query('hide') ?? '').split(',').filter(Boolean).slice(0, 200));
  // `only`: the one device the owner follows. Every other device is left
  // out, and only the throttles that device was in are listed.
  const only = c.req.query('only') || null;
  const hidden = (id: string) => (only ? id !== only : hide.has(id));
  // `days`: the days the owner picked (YYYY-MM-DD). The device list and the
  // event list keep only those; by_day always has every day, to pick from.
  const picked = new Set((c.req.query('days') ?? '').split(',').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 60));
  const inDays = (e: (typeof events)[number]) => picked.size === 0 || picked.has(dayOf(e.at));
  const keep = (e: (typeof events)[number]) => {
    if (!inDays(e)) return false;
    const ids = Object.keys(e.devices);
    if (only) return ids.includes(only);
    return ids.length === 0 || ids.some((id) => !hide.has(id));
  };

  const days = new Map<string, { day: string; total: number; paused: number; failed: number }>();
  const devices = new Map<string, { id: string; name: string | null; throttles: number; calls: number }>();
  for (const e of events) {
    const day = dayOf(e.at);
    const d = days.get(day) ?? { day, total: 0, paused: 0, failed: 0 };
    d.total++;
    if (e.kind === 'paused') d.paused++;
    if (e.failed) d.failed++;
    days.set(day, d);
    if (!inDays(e)) continue;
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
    events: (limit ? (hide.size || only || picked.size ? events.filter(keep) : events).slice(-limit).reverse() : []).map((e) => ({
      ...e,
      devices: Object.entries(e.devices)
        .filter(([id]) => !hidden(id))
        .sort((a, b) => b[1] - a[1])
        .map(([id, calls]) => ({ id, name: who(id), calls })),
    })),
  });
});
