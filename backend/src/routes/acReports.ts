// Community AC reports. Each POST stores one report; a vehicle's verdict
// is the recent, time-weighted majority of them (services/acVotes),
// which resolveAc() turns into the AC badge.
//   GET  /ac-reports          vehicles with a verdict, by verdict
//   POST /ac-reports          report one vehicle working or broken (device id + name
//                             required; per device and Bucharest day at most
//                             2 reports about one vehicle and 20 in all)
//   GET  /ac-reports/sharing  whether reports are shared with other servers
//   GET  /ac-reports/vehicle/:fleet  what a fleet number is, for the form
//   GET  /ac-reports/counts?device=<id>  reports from this device / this server
//   GET  /ac-reports/list[?device=<id>]  those reports themselves, newest first
//                             (admins also get each report's device id and block)
//   DELETE /admin/ac-reports/:id         admins: delete one report made here
//   PUT    /admin/ac-blocks/:deviceId    admins: stop a device reporting
//                             ({hours} for a timeout, {hours: null} for good)
//   DELETE /admin/ac-blocks/:deviceId    admins: let it report again
//   GET  /ac-reports/mode     'ac' or 'heat' (weather.climateMode) and today's median
//
// Heating reports use the same endpoints with kind=heat (in the POST body,
// or ?kind= on the GETs): their own votes, caps and lists, kept apart from
// the AC ones (services/acVotes). A GET without kind gets the season's
// kind; a POST without one is an AC report (an app from before heating).
// Every vehicle has heating until reports say otherwise.
//
// Fleet number rules (the numbers in data/vehicles.csv + ranges.csv):
//   - digits only, leading zeros dropped, 1 to 4 digits (every known
//     number fits: trams 5-4049, trolleybuses 5100-5622, buses
//     4100-7300; regional STV buses such as 8342 have no data yet);
//   - a number we don't know is still accepted: the data isn't complete,
//     and a vote on a number no vehicle carries is never shown;
//   - any vehicle can be reported, even a model listed without AC in
//     modele.csv: it may have been fitted with AC since.

import { Hono } from 'hono';
import { deleteLocalReport, localReportCount, localReports, recordReport, remoteActivityCounts, type AcReportStatus, type ReportKind } from '../services/acVotes.js';
import { deviceIdOfReport, deviceOfReport, deviceReportCount, deviceReports, forgetReport, logReport, reportsToday } from '../services/acDeviceLog.js';
import { blockOf, removeBlock, setBlock } from '../services/acBlocks.js';
import { isAdmin } from '../services/admin.js';
import { canonicalDevice, cleanDeviceId, cleanDeviceName, nameDevice } from '../services/devices.js';
import { syncStatus } from '../services/acSync.js';
import { chargeNaming } from './devices.js';
import { config } from '../config.js';
import { addToday, clientKey, countToday } from '../middleware/rateLimit.js';
import { lookupVehicle, modelHasAc } from '../services/vehicles.js';
import { db } from '../db/client.js';
import { acReports } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { HEAT_BELOW_C, climateMode, todayMedianC } from '../services/weather.js';

export const acReportsRouter = new Hono();

function parseVehicleNumber(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = parseInt(s, 10);
  if (n <= 0 || n > 9_999) return null;
  return String(n);
}

// What the form needs to know about a fleet number. hasAc: for heating,
// always true.
async function describe(fleet: string, kind: ReportKind) {
  const info = await lookupVehicle(Number(fleet));
  const known = info.model !== 'Unknown';
  return {
    fleet,
    known,
    class: info.class,
    model: known ? info.model : null,
    hasAc: kind === 'heat' ? true : known ? await modelHasAc(info.model) : null,
  };
}

function parseKind(raw: unknown): ReportKind | null {
  return raw === 'ac' || raw === 'heat' ? raw : null;
}
// ?kind= on a GET; the season's kind when it's left out.
const queryKind = (raw: string | undefined): ReportKind | null => (raw == null ? climateMode() : parseKind(raw));

function parseStatus(raw: unknown): AcReportStatus | null {
  if (raw === 'functional' || raw === 'broken') return raw;
  return null;
}

// List every vehicle with a verdict. Used by clients that want to
// bulk-render without hitting the per-vehicle resolver path.
acReportsRouter.get('/ac-reports', async (c) => {
  const kind = queryKind(c.req.query('kind'));
  if (!kind) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  const rows = await db.select({
    vehicleId: acReports.vehicleId,
    status: acReports.status,
  }).from(acReports).where(eq(acReports.kind, kind));
  const functional: string[] = [];
  const broken: string[] = [];
  for (const r of rows) {
    (r.status === 'functional' ? functional : broken).push(r.vehicleId);
  }
  return c.json({ functional, broken });
});

// Per device and calendar day (Bucharest).
export const MAX_REPORTS_PER_VEHICLE_PER_DAY = 2;
export const MAX_REPORTS_PER_DAY = 20;
// Per network address and day too: a device id is whatever the caller
// sends, so on their own the caps above let one sender make up devices and
// set any vehicle's badge. Riders behind one mobile network address share
// these, so they are well above one rider's.
export const MAX_ADDRESS_REPORTS_PER_VEHICLE_PER_DAY = 6;
export const MAX_ADDRESS_REPORTS_PER_DAY = 100;

acReportsRouter.post('/ac-reports', async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { vehicleNumber?: unknown; status?: unknown; device?: unknown; deviceId?: unknown; kind?: unknown }
    | null;
  const num = parseVehicleNumber(body?.vehicleNumber);
  const status = parseStatus(body?.status);
  const kind = body?.kind == null ? 'ac' : parseKind(body.kind);
  if (!num || !status || !kind) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  // Every report carries the device it came from (services/devices) and
  // the name that device goes by.
  const sentId = cleanDeviceId(body?.deviceId);
  if (!sentId) return c.json({ error: 'DEVICE_REQUIRED' }, 400);
  // An id handed over to a newer one counts as that one (services/devices).
  const deviceId = canonicalDevice(sentId);
  // An admin stopped this device from reporting (services/acBlocks).
  const block = blockOf(deviceId);
  if (block) return c.json({ error: 'REPORTING_BLOCKED', until: block.until }, 403);
  const name = cleanDeviceName(body?.device);
  if (!name) return c.json({ error: 'NAME_REQUIRED' }, 400);
  // One device's reports are taken one at a time, so two sent at once
  // can't both slip under a cap.
  const address = clientKey(c) ?? '?';
  return oneAtATime(deviceId, async () => {
    const today = reportsToday(deviceId, kind, num);
    if (countToday(`${kind}:${address}`) >= MAX_ADDRESS_REPORTS_PER_DAY) {
      return c.json({ error: 'DAILY_LIMIT', limit: MAX_REPORTS_PER_DAY }, 429);
    }
    if (countToday(`${kind}:${address}:${num}`) >= MAX_ADDRESS_REPORTS_PER_VEHICLE_PER_DAY) {
      return c.json({ error: 'VEHICLE_DAILY_LIMIT', limit: MAX_REPORTS_PER_VEHICLE_PER_DAY }, 429);
    }
    if (today.total >= MAX_REPORTS_PER_DAY) {
      return c.json({ error: 'DAILY_LIMIT', limit: MAX_REPORTS_PER_DAY }, 429);
    }
    // The same answer again adds nothing (one vote per device); the
    // second report a day is for changing it.
    if (today.last === status) return c.json({ error: 'ALREADY_REPORTED' }, 409);
    if (today.vehicle >= MAX_REPORTS_PER_VEHICLE_PER_DAY) {
      return c.json({ error: 'VEHICLE_DAILY_LIMIT', limit: MAX_REPORTS_PER_VEHICLE_PER_DAY }, 429);
    }
    // Naming the device here obeys the same caps as POST /devices.
    if (!chargeNaming(c, deviceId, name)) return c.json({ error: 'DAILY_LIMIT', limit: MAX_REPORTS_PER_DAY }, 429);
    addToday(`${kind}:${address}`);
    addToday(`${kind}:${address}:${num}`);
    nameDevice(deviceId, name);
    const saved = await recordReport(kind, num, status, deviceId);
    // The device goes to its own file (services/acDeviceLog), not the database.
    logReport(kind, saved.id, saved.reportedAt, num, status, name, deviceId);
    return c.json({ vehicleId: num, kind, status, today: { total: today.total + 1, vehicle: today.vehicle + 1 } }, 201);
  });
});

const queues = new Map<string, Promise<unknown>>();
function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  queues.set(key, run);
  run.finally(() => { if (queues.get(key) === run) queues.delete(key); }).catch(() => undefined);
  return run;
}

acReportsRouter.get('/ac-reports/vehicle/:fleet', async (c) => {
  const num = parseVehicleNumber(c.req.param('fleet'));
  const kind = queryKind(c.req.query('kind'));
  if (!num || !kind) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  return c.json(await describe(num, kind));
});

acReportsRouter.get('/ac-reports/mode', (c) => {
  const median = todayMedianC();
  return c.json({ mode: climateMode(), median_c: median == null ? null : Math.round(median * 10) / 10, heat_below_c: HEAT_BELOW_C });
});

acReportsRouter.get('/ac-reports/counts', async (c) => {
  const device = cleanDeviceId(c.req.query('device'));
  const kind = queryKind(c.req.query('kind'));
  if (!kind) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  const remote = remoteActivityCounts(kind);
  return c.json({
    kind,
    device: device ? deviceReportCount(device, kind) : null,
    server: await localReportCount(kind),
    // Sharing with other OpenTB servers (services/acSync): how many share
    // with this one, and the reports their summaries hold.
    sharing: config.acSync.enabled,
    other_servers: remote.servers,
    other_reports: remote.reports,
    // Heard from but new, so not counted yet; the first counts from then.
    other_pending: remote.pending,
    other_pending_from: remote.pendingFrom,
  });
});

// The reports behind the AC tab's two counters, for anyone using this
// server: with ?device=<id>, the ones that device sent; without, every
// report made on this server, each with the name of the device it came from. Device
// names stay on this server (the local file); nothing here is shared.
const LIST_MAX = 500;
acReportsRouter.get('/ac-reports/list', async (c) => {
  const limit = Math.min(LIST_MAX, Math.max(1, Number(c.req.query('limit')) || 200));
  const kind = queryKind(c.req.query('kind'));
  if (!kind) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  const raw = c.req.query('device');
  const kinds = new Map<string, { class: string; model: string | null }>();
  const vehicle = async (fleet: string) => {
    if (!kinds.has(fleet)) {
      const v = await lookupVehicle(Number(fleet));
      kinds.set(fleet, { class: v.class, model: v.model !== 'Unknown' ? v.model : null });
    }
    return kinds.get(fleet)!;
  };
  if (raw != null) {
    const device = cleanDeviceId(raw);
    if (!device) return c.json({ total: 0, reports: [] });
    const { total, reports } = deviceReports(device, kind, limit);
    const out = [];
    for (const r of reports) {
      out.push({ reported_at: r.at, vehicle: r.vehicle, status: r.status, device: r.device, ...(await vehicle(r.vehicle)) });
    }
    return c.json({ total, reports: out });
  }
  const [total, rows, admin] = await Promise.all([localReportCount(kind), localReports(kind, limit), isAdmin(c)]);
  const out = [];
  for (const r of rows) {
    // Admins get what they need to delete it or block its device.
    const id = admin ? deviceIdOfReport(r.id) : null;
    const extra = admin ? { id: r.id, device_id: id, block: id ? blockOf(id) : null } : {};
    out.push({ reported_at: r.at.toISOString(), vehicle: r.vehicle, status: r.status, device: deviceOfReport(r.id), ...extra, ...(await vehicle(r.vehicle)) });
  }
  return c.json({ total, reports: out });
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
acReportsRouter.delete('/admin/ac-reports/:id', async (c) => {
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  const id = c.req.param('id');
  if (!UUID.test(id) || !(await deleteLocalReport(id))) return c.json({ error: 'NOT_FOUND' }, 404);
  await forgetReport(id);
  return c.body(null, 204);
});

acReportsRouter.put('/admin/ac-blocks/:deviceId', async (c) => {
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  const id = cleanDeviceId(c.req.param('deviceId'));
  const body = (await c.req.json().catch(() => null)) as { hours?: unknown } | null;
  const hours = body?.hours;
  if (!id || !body || !(hours === null || (typeof hours === 'number' && hours > 0 && hours <= 24 * 365))) {
    return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  }
  return c.json(setBlock(id, hours));
});

acReportsRouter.delete('/admin/ac-blocks/:deviceId', async (c) => {
  if (!(await isAdmin(c))) return c.json({ error: 'ADMIN_ONLY' }, 403);
  const id = cleanDeviceId(c.req.param('deviceId'));
  if (!id) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  removeBlock(id);
  return c.body(null, 204);
});

// Whether this server shares AC votes with other OpenTB servers over
// Nostr (services/acSync), its public key, and the relays in use.
acReportsRouter.get('/ac-reports/sharing', (c) => c.json(syncStatus()));
