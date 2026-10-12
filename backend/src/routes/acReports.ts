// Community AC reports. Each POST stores one report; a vehicle's verdict
// is the recent, time-weighted majority of them (services/acVotes),
// which resolveAc() turns into the AC badge.
//   GET  /ac-reports          vehicles with a verdict, by verdict
//   POST /ac-reports          report one vehicle working or broken (name required)
//   GET  /ac-reports/sharing  whether reports are shared with other servers
//   GET  /ac-reports/vehicle/:fleet  what a fleet number is, for the form
//   GET  /ac-reports/counts?device=…  reports from this named device / this server
//   GET  /ac-reports/list[?device=…]  those reports themselves, newest first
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
import { localReportCount, localReports, recordReport, type AcReportStatus } from '../services/acVotes.js';
import { cleanDeviceName, deviceOfReport, deviceReportCount, deviceReports, logReport } from '../services/acDeviceLog.js';
import { syncStatus } from '../services/acSync.js';
import { lookupVehicle, modelHasAc } from '../services/vehicles.js';
import { clientKey } from '../middleware/rateLimit.js';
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

acReportsRouter.post('/ac-reports', async (c) => {
  const body = (await c.req.json().catch(() => null)) as
    | { vehicleNumber?: unknown; status?: unknown; device?: unknown }
    | null;
  const num = parseVehicleNumber(body?.vehicleNumber);
  const status = parseStatus(body?.status);
  if (!num || !status) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  // Every report carries the name its sender typed in the AC tab.
  const name = cleanDeviceName(body?.device);
  if (name === 'unnamed') return c.json({ error: 'NAME_REQUIRED' }, 400);
  const saved = await recordReport(num, status, clientKey(c));
  if (saved === 'limited') return c.json({ error: 'TOO_MANY_REPORTS' }, 429);
  // The device goes to its own file (services/acDeviceLog), not the database.
  logReport(saved.id, saved.reportedAt, num, status, name);
  return c.json({ vehicleId: num, status }, 201);
});

acReportsRouter.get('/ac-reports/vehicle/:fleet', async (c) => {
  const num = parseVehicleNumber(c.req.param('fleet'));
  if (!num) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  return c.json(await describe(num));
});

acReportsRouter.get('/ac-reports/counts', async (c) => {
  const device = cleanDeviceName(c.req.query('device'));
  return c.json({ device: device === 'unnamed' ? null : deviceReportCount(device), server: await localReportCount() });
});

// The reports behind the AC tab's two counters, for anyone using this
// server: with ?device=…, the ones sent under that name; without, every
// report made on this server, each with the device it came from. Device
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
    const device = cleanDeviceName(raw);
    if (device === 'unnamed') return c.json({ total: 0, reports: [] });
    const { total, reports } = deviceReports(device, limit);
    const out = [];
    for (const r of reports) {
      out.push({ reported_at: r.at, vehicle: r.vehicle, status: r.status, device: r.device, ...(await vehicle(r.vehicle)) });
    }
    return c.json({ total, reports: out });
  }
  const [total, rows] = await Promise.all([localReportCount(), localReports(limit)]);
  const out = [];
  for (const r of rows) {
    out.push({ reported_at: r.at.toISOString(), vehicle: r.vehicle, status: r.status, device: deviceOfReport(r.id), ...(await vehicle(r.vehicle)) });
  }
  return c.json({ total, reports: out });
});

// Whether this server shares AC votes with other OpenTB servers over
// Nostr (services/acSync), its public key, and the relays in use.
acReportsRouter.get('/ac-reports/sharing', (c) => c.json(syncStatus()));
