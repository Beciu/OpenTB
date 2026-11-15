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
import { deleteLocalReport, localReportCount, localReports, recordReport, remoteActivityCounts, type AcReportStatus } from '../services/acVotes.js';
import { deviceIdOfReport, deviceOfReport, deviceReportCount, deviceReports, forgetReport, logReport, reportsToday } from '../services/acDeviceLog.js';
import { blockOf, removeBlock, setBlock } from '../services/acBlocks.js';
import { isAdmin } from '../services/admin.js';
import { canonicalDevice, cleanDeviceId, cleanDeviceName, nameDevice } from '../services/devices.js';
import { syncStatus } from '../services/acSync.js';
import { config } from '../config.js';
import { lookupVehicle, modelHasAc } from '../services/vehicles.js';
import { db } from '../db/client.js';
import { acReports } from '../db/schema.js';

export const acReportsRouter = new Hono();

function parseVehicleNumber(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = parseInt(s, 10);
  if (n <= 0 || n > 9_999) return null;
  return String(n);
}

// What the form needs to know about a fleet number.
async function describe(fleet: string) {
  const info = await lookupVehicle(Number(fleet));
  const known = info.model !== 'Unknown';
  return {
    fleet,
    known,
    class: info.class,
    model: known ? info.model : null,
    hasAc: known ? await modelHasAc(info.model) : null,
  };
}

function parseStatus(raw: unknown): AcReportStatus | null {
  if (raw === 'functional' || raw === 'broken') return raw;
  return null;
}

// List every vehicle with a verdict. Used by clients that want to
// bulk-render without hitting the per-vehicle resolver path.
acReportsRouter.get('/ac-reports', async (c) => {
  const rows = await db.select({
    vehicleId: acReports.vehicleId,
    status: acReports.status,
  }).from(acReports);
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

acReportsRouter.post('/ac-reports', async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { vehicleNumber?: unknown; status?: unknown; device?: unknown; deviceId?: unknown }
    | null;
  const num = parseVehicleNumber(body?.vehicleNumber);
  const status = parseStatus(body?.status);
  if (!num || !status) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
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
  return oneAtATime(deviceId, async () => {
    const today = reportsToday(deviceId, num);
    if (today.total >= MAX_REPORTS_PER_DAY) {
      return c.json({ error: 'DAILY_LIMIT', limit: MAX_REPORTS_PER_DAY }, 429);
    }
    if (today.vehicle >= MAX_REPORTS_PER_VEHICLE_PER_DAY) {
      return c.json({ error: 'VEHICLE_DAILY_LIMIT', limit: MAX_REPORTS_PER_VEHICLE_PER_DAY }, 429);
    }
    nameDevice(deviceId, name);
    const saved = await recordReport(num, status, deviceId);
    // The device goes to its own file (services/acDeviceLog), not the database.
    logReport(saved.id, saved.reportedAt, num, status, name, deviceId);
    return c.json({ vehicleId: num, status, today: { total: today.total + 1, vehicle: today.vehicle + 1 } }, 201);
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
  if (!num) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  return c.json(await describe(num));
});

acReportsRouter.get('/ac-reports/counts', async (c) => {
  const device = cleanDeviceId(c.req.query('device'));
  const remote = remoteActivityCounts();
  return c.json({
    device: device ? deviceReportCount(device) : null,
    server: await localReportCount(),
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
    const { total, reports } = deviceReports(device, limit);
    const out = [];
    for (const r of reports) {
      out.push({ reported_at: r.at, vehicle: r.vehicle, status: r.status, device: r.device, ...(await vehicle(r.vehicle)) });
    }
    return c.json({ total, reports: out });
  }
  const [total, rows, admin] = await Promise.all([localReportCount(), localReports(limit), isAdmin(c)]);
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
