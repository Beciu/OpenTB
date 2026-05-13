// Community AC reports. Each POST upserts one row keyed on vehicleId
// — latest report wins, so the same vehicle can flip between
// 'functional' and 'broken' as conditions change. The authoritative
// AC verdict for any vehicle still happens server-side via
// resolveAc(); these endpoints just maintain the report table.

import { Hono } from 'hono';
import { reportAc, type AcReportStatus } from '../services/vehicles.js';
import { db } from '../db/client.js';
import { acReports } from '../db/schema.js';

export const acReportsRouter = new Hono();

function parseVehicleNumber(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  // Any positive integer up to a sanity ceiling; STV regional fleets
  // go above 9000 (e.g. PV1_452 carries fleet #8175).
  if (!Number.isFinite(n) || n <= 0 || n > 99_999) return null;
  return s;
}

function parseStatus(raw: unknown): AcReportStatus | null {
  if (raw === 'functional' || raw === 'broken') return raw;
  return null;
}

// List every active report. Used by clients that want to bulk-render
// without hitting the per-vehicle resolver path. Returns both shapes
// in one payload — { functional: [...], broken: [...] }.
acReportsRouter.get('/ac-reports', async (c) => {
  const rows = await db.select({
    vehicleId: acReports.vehicleId,
    status: acReports.status,
    reportedAt: acReports.reportedAt,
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
    | { vehicleNumber?: unknown; status?: unknown }
    | null;
  const num = parseVehicleNumber(body?.vehicleNumber);
  const status = parseStatus(body?.status);
  if (!num || !status) return c.json({ error: 'MALFORMED_REQUEST' }, 400);
  await reportAc(num, status);
  return c.json({ vehicleId: num, status }, 201);
});
