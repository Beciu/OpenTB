// Community AC reports as a vote. Every report is stored on its own
// (ac_report_events) and a vehicle's verdict is a recent, time-weighted
// majority instead of "latest report wins":
//
//   - only reports from the last WINDOW_DAYS count;
//   - a report's weight halves every HALF_LIFE_DAYS;
//   - one person counts once per vehicle (their newest report), by a
//     salted hash of their IP that never leaves this server;
//   - broken counts +weight, working −weight; a total under MIN_SCORE
//     either way is no verdict, so the model spec (equipped or not)
//     shows again.
//
// The verdict is written to ac_reports, which resolveAc() and
// GET /ac-reports read, so the hot arrivals path stays a single lookup.
// Weights fade with time, so every verdict is recomputed hourly too.

import { createHash } from 'node:crypto';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { acReportEvents, acReports, serverMeta } from '../db/schema.js';
import { log } from '../log.js';

export type AcReportStatus = 'functional' | 'broken';

const WINDOW_DAYS = 14;
const HALF_LIFE_DAYS = 3;
// One fresh report is a verdict; on its own it fades below this after
// about six days.
const MIN_SCORE = 0.25;
// Per person, across all vehicles.
const MAX_REPORTS_PER_HOUR = 30;
const DAY_MS = 86_400_000;

let meta: Promise<{ serverId: string; salt: string }> | null = null;

function serverMetaValues() {
  meta ??= db.select().from(serverMeta).then((rows) => {
    const get = (k: string) => {
      const v = rows.find((r) => r.key === k)?.value;
      if (!v) throw new Error(`server_meta.${k} missing`);
      return v;
    };
    return { serverId: get('server_id'), salt: get('reporter_salt') };
  });
  meta.catch(() => { meta = null; });
  return meta;
}

/** This server's identity in shared AC reports. */
export async function serverId(): Promise<string> {
  return (await serverMetaValues()).serverId;
}

async function reporterHash(ip: string | null): Promise<string | null> {
  if (!ip) return null;
  const { salt } = await serverMetaValues();
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

type Vote = { status: string; reportedAt: Date; reporter: string | null; id: string };

// The verdict for one vehicle's votes, or null for "no clear majority".
export function tally(votes: Vote[], now = Date.now()): { status: AcReportStatus; newest: Date } | null {
  // Newest report per person; reports with no known person count alone.
  const latest = new Map<string, Vote>();
  for (const v of votes) {
    const key = v.reporter ?? `id:${v.id}`;
    const prev = latest.get(key);
    if (!prev || v.reportedAt > prev.reportedAt) latest.set(key, v);
  }
  let score = 0;
  let newest = new Date(0);
  for (const v of latest.values()) {
    const ageDays = Math.max(0, now - v.reportedAt.getTime()) / DAY_MS;
    if (ageDays > WINDOW_DAYS) continue;
    const w = 0.5 ** (ageDays / HALF_LIFE_DAYS);
    score += v.status === 'broken' ? w : -w;
    if (v.reportedAt > newest) newest = v.reportedAt;
  }
  if (Math.abs(score) < MIN_SCORE) return null;
  return { status: score > 0 ? 'broken' : 'functional', newest };
}

async function recompute(vehicleIds: string[]): Promise<void> {
  if (vehicleIds.length === 0) return;
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
  const rows = await db
    .select({
      vehicleId: acReportEvents.vehicleId,
      status: acReportEvents.status,
      reportedAt: acReportEvents.reportedAt,
      reporter: acReportEvents.reporter,
      id: acReportEvents.id,
    })
    .from(acReportEvents)
    .where(and(inArray(acReportEvents.vehicleId, vehicleIds), gte(acReportEvents.reportedAt, since)));
  const byVehicle = new Map<string, Vote[]>(vehicleIds.map((v) => [v, []]));
  for (const r of rows) byVehicle.get(r.vehicleId)?.push(r);

  for (const [vehicleId, votes] of byVehicle) {
    const verdict = tally(votes);
    if (!verdict) {
      await db.delete(acReports).where(eq(acReports.vehicleId, vehicleId));
      continue;
    }
    await db.insert(acReports)
      .values({ vehicleId, status: verdict.status, reportedAt: verdict.newest })
      .onConflictDoUpdate({
        target: acReports.vehicleId,
        set: { status: verdict.status, reportedAt: verdict.newest },
      });
  }
}

/**
 * Stores one report made on this server and updates the vehicle's
 * verdict. 'limited' when this person has sent too many in the last hour.
 */
export async function recordReport(
  vehicleId: string,
  status: AcReportStatus,
  ip: string | null,
): Promise<'ok' | 'limited'> {
  const reporter = await reporterHash(ip);
  if (reporter) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(acReportEvents)
      .where(and(
        eq(acReportEvents.reporter, reporter),
        gte(acReportEvents.reportedAt, new Date(Date.now() - 3_600_000)),
      ));
    if (n >= MAX_REPORTS_PER_HOUR) return 'limited';
  }
  await db.insert(acReportEvents).values({ vehicleId, status, origin: await serverId(), reporter });
  await recompute([vehicleId]);
  return 'ok';
}

// Every vehicle with a verdict or a report still inside the window.
async function recomputeAll(): Promise<void> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
  const [recent, current] = await Promise.all([
    db.selectDistinct({ v: acReportEvents.vehicleId }).from(acReportEvents).where(gte(acReportEvents.reportedAt, since)),
    db.select({ v: acReports.vehicleId }).from(acReports),
  ]);
  const ids = [...new Set([...recent, ...current].map((r) => r.v))];
  for (let i = 0; i < ids.length; i += 500) await recompute(ids.slice(i, i + 500));
  log.info('ac verdicts recomputed', { vehicles: ids.length });
}

export function startAcVotes(): void {
  const run = () => { recomputeAll().catch((err) => log.warn('ac verdict recompute failed', { err: String(err) })); };
  run();
  setInterval(run, 3_600_000).unref();
}
