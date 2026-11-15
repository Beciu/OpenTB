// Community AC reports as a vote. Every report is stored on its own
// (ac_report_events) and a vehicle's verdict is a recent, time-weighted
// majority instead of "latest report wins":
//
//   - only reports from the last WINDOW_DAYS count;
//   - a report's weight halves every HALF_LIFE_DAYS;
//   - one device counts once per vehicle (its newest report), by a
//     salted hash of its device id (services/devices) that never leaves
//     this server (reports before 0.2.11 hashed the IP instead);
//   - broken counts +weight, working −weight; a total under MIN_SCORE
//     either way is no verdict, so the model spec (equipped or not)
//     shows again.
//
// With AC sharing on (services/acSync), the latest summaries of trusted
// OpenTB servers add their votes: each one's score, faded by the time since
// it was made (every vote in it fades at the same rate, so the total does
// too), is added to this server's own.
//
// The verdict is written to ac_reports, which resolveAc() and
// GET /ac-reports read, so the hot arrivals path stays a single lookup.
// Weights fade with time, so every verdict is recomputed hourly too.

import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { acRemoteSummaries, acReportEvents, acReports, serverMeta } from '../db/schema.js';
import { log } from '../log.js';
import { PROBATION_MS, blockedKeys, openMode, reputations, selectCounted, type Reputation } from './syncPolicy.js';

export type AcReportStatus = 'functional' | 'broken';

const WINDOW_DAYS = 14;
const HALF_LIFE_DAYS = 3;
// One fresh report is a verdict; on its own it fades below this after
// about six days.
const MIN_SCORE = 0.25;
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

async function reporterHash(deviceId: string): Promise<string> {
  const { salt } = await serverMetaValues();
  return createHash('sha256').update(`${salt}:device:${deviceId}`).digest('hex').slice(0, 32);
}

type Vote = { status: string; reportedAt: Date; reporter: string | null; id: string };

// The verdict for one vehicle's votes, or null for "no clear majority".
export function tally(
  votes: Vote[],
  now = Date.now(),
  remote: { score: number; newest: number } = { score: 0, newest: 0 },
): { status: AcReportStatus; newest: Date } | null {
  // Newest report per person; reports with no known person count alone.
  const latest = new Map<string, Vote>();
  for (const v of votes) {
    const key = v.reporter ?? `id:${v.id}`;
    const prev = latest.get(key);
    if (!prev || v.reportedAt > prev.reportedAt) latest.set(key, v);
  }
  let score = remote.score;
  let newest = new Date(remote.newest * 1000);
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

// This server's own vote per vehicle, for sharing with other OpenTB
// servers (services/nostrSummary): the same window, fading and one vote
// per person as the verdict, over reports made on this server only (never
// passing on what other servers sent). `score` is + for broken, − for
// working; `people` counts reporters; votes that faded to almost nothing
// are left out.
export type VoteTotal = { vehicleId: string; score: number; people: number; newest: Date };
const NEGLIGIBLE_SCORE = 0.05;

export async function localVoteTotals(now = Date.now()): Promise<VoteTotal[]> {
  const since = new Date(now - WINDOW_DAYS * DAY_MS);
  const rows = await db
    .select({
      vehicleId: acReportEvents.vehicleId,
      status: acReportEvents.status,
      reportedAt: acReportEvents.reportedAt,
      reporter: acReportEvents.reporter,
      id: acReportEvents.id,
    })
    .from(acReportEvents)
    .where(and(eq(acReportEvents.origin, await serverId()), gte(acReportEvents.reportedAt, since)));
  const byVehicle = new Map<string, Map<string, Vote>>();
  for (const r of rows) {
    let people = byVehicle.get(r.vehicleId);
    if (!people) byVehicle.set(r.vehicleId, (people = new Map()));
    const key = r.reporter ?? `id:${r.id}`;
    const prev = people.get(key);
    if (!prev || r.reportedAt > prev.reportedAt) people.set(key, r);
  }
  const out: VoteTotal[] = [];
  for (const [vehicleId, people] of byVehicle) {
    let score = 0;
    let newest = new Date(0);
    for (const v of people.values()) {
      const ageDays = Math.max(0, now - v.reportedAt.getTime()) / DAY_MS;
      score += (v.status === 'broken' ? 1 : -1) * 0.5 ** (ageDays / HALF_LIFE_DAYS);
      if (v.reportedAt > newest) newest = v.reportedAt;
    }
    if (Math.abs(score) >= NEGLIGIBLE_SCORE) out.push({ vehicleId, score, people: people.size, newest });
  }
  return out;
}

// Other servers' summaries that count (services/syncPolicy), in memory:
// each one's current vote per vehicle (faded by the summary's age and
// capped), and the weight it has earned by agreeing with everyone else.
type RemoteSummary = { weight: number; scores: Map<string, number>; newest: Map<string, number> };
let remoteSummaries: RemoteSummary[] = [];
let remoteReputations: Reputation[] = [];
// For the AC tab: servers whose summary is in the window, and the people's
// votes those summaries hold (one per person per vehicle).
// pending: servers heard from that don't count yet (new ones wait
// PROBATION_MS); pendingFrom: when the first of them starts counting.
let remoteActivity = { servers: 0, reports: 0, pending: 0, pendingFrom: null as string | null };

async function loadRemoteSummaries(now = Date.now()): Promise<void> {
  const rows = await db.select({
    pubkey: acRemoteSummaries.pubkey,
    at: acRemoteSummaries.createdAt,
    totals: acRemoteSummaries.totals,
    firstSeenAt: acRemoteSummaries.firstSeenAt,
  }).from(acRemoteSummaries);
  const counted = new Map(selectCounted(rows, now).map((c) => [c.pubkey, c.cap]));
  const servers = rows.filter((r) => counted.has(r.pubkey)).flatMap((r) => {
    const ageDays = Math.max(0, now / 1000 - r.at) / 86_400;
    if (ageDays > WINDOW_DAYS) return [];
    const fade = 0.5 ** (ageDays / HALF_LIFE_DAYS);
    const cap = counted.get(r.pubkey)!;
    const scores = new Map<string, number>(), newest = new Map<string, number>();
    let people = 0;
    for (const [v, t] of Object.entries(r.totals as Record<string, [number, number, number]>)) {
      scores.set(v, Math.max(-cap, Math.min(cap, t[0])) * fade);
      newest.set(v, t[2]);
      people += t[1];
    }
    return [{ pubkey: r.pubkey, trusted: cap === Infinity, scores, newest, people }];
  });
  const blocked = blockedKeys();
  const waiting = openMode() ? rows.filter((r) => !counted.has(r.pubkey) && !blocked.has(r.pubkey)
    && now / 1000 - r.at <= WINDOW_DAYS * 86_400 && now - r.firstSeenAt.getTime() < PROBATION_MS) : [];
  const from = Math.min(...waiting.map((r) => r.firstSeenAt.getTime() + PROBATION_MS));
  remoteActivity = {
    servers: servers.length, reports: servers.reduce((n, s) => n + s.people, 0),
    pending: waiting.length, pendingFrom: waiting.length ? new Date(from).toISOString() : null,
  };
  const local = servers.length
    ? new Map((await localVoteTotals(now)).map((t) => [t.vehicleId, t.score]))
    : new Map<string, number>();
  const reps = reputations(servers, local);
  remoteReputations = [...reps.values()].sort((a, b) => b.weight - a.weight);
  remoteSummaries = servers
    .map((s) => ({ weight: reps.get(s.pubkey)!.weight, scores: s.scores, newest: s.newest }))
    .filter((s) => s.weight > 0);
}

export const countedServers = () => remoteSummaries.length;
export const remoteActivityCounts = () => remoteActivity;
// For the sharing status: every judged server, most trusted first.
export const serverReputations = () => remoteReputations;

function remoteVote(vehicleId: string): { score: number; newest: number } {
  let score = 0, newest = 0;
  for (const s of remoteSummaries) {
    const x = s.scores.get(vehicleId);
    if (x == null) continue;
    score += x * s.weight;
    newest = Math.max(newest, s.newest.get(vehicleId) ?? 0);
  }
  return { score, newest };
}

// Called by acSync after trusted summaries changed.
export async function applyRemoteChange(vehicleIds: string[]): Promise<void> {
  await loadRemoteSummaries();
  for (let i = 0; i < vehicleIds.length; i += 500) await recompute(vehicleIds.slice(i, i + 500));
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
    const verdict = tally(votes, Date.now(), remoteVote(vehicleId));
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
 * verdict. How many a device may send is decided by the caller
 * (routes/acReports: per device and day).
 */
export async function recordReport(
  vehicleId: string,
  status: AcReportStatus,
  deviceId: string,
): Promise<{ id: string; reportedAt: Date }> {
  const reporter = await reporterHash(deviceId);
  const [row] = await db.insert(acReportEvents)
    .values({ vehicleId, status, origin: await serverId(), reporter })
    .returning({ id: acReportEvents.id, reportedAt: acReportEvents.reportedAt });
  await recompute([vehicleId]);
  return row!;
}

/** Deletes one report made on this server (an admin's call) and updates its vehicle's verdict. */
export async function deleteLocalReport(id: string): Promise<boolean> {
  const [row] = await db.delete(acReportEvents)
    .where(and(eq(acReportEvents.id, id), eq(acReportEvents.origin, await serverId())))
    .returning({ vehicleId: acReportEvents.vehicleId });
  if (!row) return false;
  await recompute([row.vehicleId]);
  return true;
}

// Every report ever made on this server (the AC tab's server counter).
/** This server's own reports, newest first. */
export async function localReports(limit: number): Promise<Array<{ id: string; at: Date; vehicle: string; status: string }>> {
  return db.select({ id: acReportEvents.id, at: acReportEvents.reportedAt, vehicle: acReportEvents.vehicleId, status: acReportEvents.status })
    .from(acReportEvents)
    .where(eq(acReportEvents.origin, await serverId()))
    .orderBy(desc(acReportEvents.reportedAt))
    .limit(limit);
}

export async function localReportCount(): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(acReportEvents)
    .where(eq(acReportEvents.origin, await serverId()));
  return n;
}

// Every vehicle with a verdict or a report still inside the window.
async function recomputeAll(): Promise<void> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
  const [recent, current] = await Promise.all([
    db.selectDistinct({ v: acReportEvents.vehicleId }).from(acReportEvents).where(gte(acReportEvents.reportedAt, since)),
    db.select({ v: acReports.vehicleId }).from(acReports),
  ]);
  await loadRemoteSummaries();
  const remoteIds = remoteSummaries.flatMap((s) => [...s.scores.keys()]);
  const ids = [...new Set([...recent.map((r) => r.v), ...current.map((r) => r.v), ...remoteIds])];
  for (let i = 0; i < ids.length; i += 500) await recompute(ids.slice(i, i + 500));
  log.info('ac verdicts recomputed', { vehicles: ids.length });
}

export function startAcVotes(): void {
  const run = () => { recomputeAll().catch((err) => log.warn('ac verdict recompute failed', { err: String(err) })); };
  run();
  setInterval(run, 3_600_000).unref();
}
