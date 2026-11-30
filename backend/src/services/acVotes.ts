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
//
// Heating reports ('heat') work exactly the same, kept apart by `kind`:
// their own votes, verdicts and shared summaries.

import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { acRemoteSummaries, acReportEvents, acReports, serverMeta } from '../db/schema.js';
import { log } from '../log.js';
import { onDeviceAlias } from './devices.js';
import { PROBATION_MS, SERVER_CAP, blockedKeys, openMode, reputations, selectCounted, type Reputation } from './syncPolicy.js';

export type AcReportStatus = 'functional' | 'broken';
export type ReportKind = 'ac' | 'heat';
export const REPORT_KINDS: ReportKind[] = ['ac', 'heat'];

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
// remote.score: trusted servers' votes; remote.open: all the other
// servers' together (open mode, at most SERVER_CAP), which never go against
// a verdict this server's own riders reached: anyone can start servers.
export function tally(
  votes: Vote[],
  now = Date.now(),
  remote: { score: number; newest: number; open?: number } = { score: 0, newest: 0 },
): { status: AcReportStatus; newest: Date } | null {
  // Newest report per person; reports with no known person count alone.
  const latest = new Map<string, Vote>();
  for (const v of votes) {
    const key = v.reporter ?? `id:${v.id}`;
    const prev = latest.get(key);
    if (!prev || v.reportedAt > prev.reportedAt) latest.set(key, v);
  }
  let own = 0;
  let newest = new Date(remote.newest * 1000);
  for (const v of latest.values()) {
    const ageDays = Math.max(0, now - v.reportedAt.getTime()) / DAY_MS;
    if (ageDays > WINDOW_DAYS) continue;
    const w = 0.5 ** (ageDays / HALF_LIFE_DAYS);
    own += v.status === 'broken' ? w : -w;
    if (v.reportedAt > newest) newest = v.reportedAt;
  }
  const open = remote.open ?? 0;
  const against = Math.abs(own) >= MIN_SCORE && Math.sign(open) === -Math.sign(own);
  const score = own + remote.score + (against ? 0 : open);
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

export async function localVoteTotals(kind: ReportKind, now = Date.now()): Promise<VoteTotal[]> {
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
    .where(and(eq(acReportEvents.origin, await serverId()), eq(acReportEvents.kind, kind), gte(acReportEvents.reportedAt, since)));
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
type RemoteSummary = { weight: number; trusted: boolean; scores: Map<string, number>; newest: Map<string, number> };
// For the AC tab: servers whose summary is in the window, and the people's
// votes those summaries hold (one per person per vehicle).
// pending: servers heard from that don't count yet (new ones wait
// PROBATION_MS); pendingFrom: when the first of them starts counting.
type RemoteActivity = { servers: number; reports: number; pending: number; pendingFrom: string | null };
type RemoteState = { summaries: RemoteSummary[]; reputations: Reputation[]; activity: RemoteActivity };
const remote: Record<ReportKind, RemoteState> = {
  ac: { summaries: [], reputations: [], activity: { servers: 0, reports: 0, pending: 0, pendingFrom: null } },
  heat: { summaries: [], reputations: [], activity: { servers: 0, reports: 0, pending: 0, pendingFrom: null } },
};

async function loadRemoteSummaries(kind: ReportKind, now = Date.now()): Promise<void> {
  const all = await db.select({
    pubkey: acRemoteSummaries.pubkey,
    kind: acRemoteSummaries.kind,
    at: acRemoteSummaries.createdAt,
    totals: acRemoteSummaries.totals,
    firstSeenAt: acRemoteSummaries.firstSeenAt,
  }).from(acRemoteSummaries);
  // A server waits out its probation once, not once per kind: one first
  // heard from for AC doesn't start over when it sends heating too.
  const first = new Map<string, Date>();
  for (const r of all) {
    const f = first.get(r.pubkey);
    if (!f || r.firstSeenAt < f) first.set(r.pubkey, r.firstSeenAt);
  }
  const rows = all.filter((r) => r.kind === kind).map((r) => ({ ...r, firstSeenAt: first.get(r.pubkey)! }));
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
  const st = remote[kind];
  st.activity = {
    servers: servers.length, reports: servers.reduce((n, s) => n + s.people, 0),
    pending: waiting.length, pendingFrom: waiting.length ? new Date(from).toISOString() : null,
  };
  const local = servers.length
    ? new Map((await localVoteTotals(kind, now)).map((t) => [t.vehicleId, t.score]))
    : new Map<string, number>();
  const reps = reputations(servers, local);
  st.reputations = [...reps.values()].sort((a, b) => b.weight - a.weight);
  st.summaries = servers
    .map((s) => ({ weight: reps.get(s.pubkey)!.weight, trusted: s.trusted, scores: s.scores, newest: s.newest }))
    .filter((s) => s.weight > 0);
}

export const countedServers = (kind: ReportKind) => remote[kind].summaries.length;
export const remoteActivityCounts = (kind: ReportKind) => remote[kind].activity;
// For the sharing status: every judged server, most trusted first.
export const serverReputations = (kind: ReportKind) => remote[kind].reputations;

function remoteVote(kind: ReportKind, vehicleId: string): { score: number; newest: number; open: number } {
  let score = 0, open = 0, newest = 0;
  for (const s of remote[kind].summaries) {
    const x = s.scores.get(vehicleId);
    if (x == null) continue;
    if (s.trusted) score += x * s.weight; else open += x * s.weight;
    newest = Math.max(newest, s.newest.get(vehicleId) ?? 0);
  }
  return { score, newest, open: Math.max(-SERVER_CAP, Math.min(SERVER_CAP, open)) };
}

// Called by acSync after trusted summaries changed.
export async function applyRemoteChange(kind: ReportKind, vehicleIds: string[]): Promise<void> {
  await loadRemoteSummaries(kind);
  for (let i = 0; i < vehicleIds.length; i += 500) await recompute(kind, vehicleIds.slice(i, i + 500));
}

// One recompute at a time: two reports at once could each read the votes
// before the other's insert, and the later write would undo the verdict.
let recomputing: Promise<void> = Promise.resolve();
function recompute(kind: ReportKind, vehicleIds: string[]): Promise<void> {
  const run = recomputing.then(() => recomputeNow(kind, vehicleIds));
  recomputing = run.catch(() => {});
  return run;
}

async function recomputeNow(kind: ReportKind, vehicleIds: string[]): Promise<void> {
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
    .where(and(inArray(acReportEvents.vehicleId, vehicleIds), eq(acReportEvents.kind, kind), gte(acReportEvents.reportedAt, since)));
  const byVehicle = new Map<string, Vote[]>(vehicleIds.map((v) => [v, []]));
  for (const r of rows) byVehicle.get(r.vehicleId)?.push(r);

  for (const [vehicleId, votes] of byVehicle) {
    const verdict = tally(votes, Date.now(), remoteVote(kind, vehicleId));
    if (!verdict) {
      await db.delete(acReports).where(and(eq(acReports.vehicleId, vehicleId), eq(acReports.kind, kind)));
      continue;
    }
    await db.insert(acReports)
      .values({ vehicleId, kind, status: verdict.status, reportedAt: verdict.newest })
      .onConflictDoUpdate({
        target: [acReports.vehicleId, acReports.kind],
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
  kind: ReportKind,
  vehicleId: string,
  status: AcReportStatus,
  deviceId: string,
): Promise<{ id: string; reportedAt: Date }> {
  const reporter = await reporterHash(deviceId);
  const [row] = await db.insert(acReportEvents)
    .values({ vehicleId, kind, status, origin: await serverId(), reporter })
    .returning({ id: acReportEvents.id, reportedAt: acReportEvents.reportedAt });
  // The report is stored: a failed verdict update must not lose it from
  // the device log (the hourly recompute repairs the verdict).
  await recompute(kind, [vehicleId]).catch((err) => log.warn('ac verdict update failed', { kind, vehicleId, err: String(err) }));
  return row!;
}

// A browser handed over to the app is one person: its earlier votes take
// the app's reporter, or tally() would count it twice for 14 days.
onDeviceAlias((oldId, newId) => {
  void (async () => {
    const [from, to] = await Promise.all([reporterHash(oldId), reporterHash(newId)]);
    const moved = await db.update(acReportEvents).set({ reporter: to })
      .where(and(eq(acReportEvents.reporter, from), eq(acReportEvents.origin, await serverId())))
      .returning({ vehicleId: acReportEvents.vehicleId, kind: acReportEvents.kind });
    for (const kind of REPORT_KINDS) {
      await recompute(kind, [...new Set(moved.filter((m) => m.kind === kind).map((m) => m.vehicleId))]);
    }
  })().catch((err) => log.warn('ac votes handover failed', { err: String(err) }));
});

/** Deletes one report made on this server (an admin's call) and updates its vehicle's verdict. */
export async function deleteLocalReport(id: string): Promise<boolean> {
  const [row] = await db.delete(acReportEvents)
    .where(and(eq(acReportEvents.id, id), eq(acReportEvents.origin, await serverId())))
    .returning({ vehicleId: acReportEvents.vehicleId, kind: acReportEvents.kind });
  if (!row) return false;
  await recompute(row.kind as ReportKind, [row.vehicleId]);
  return true;
}

// Every report ever made on this server (the AC tab's server counter).
/** This server's own reports, newest first. */
export async function localReports(kind: ReportKind, limit: number): Promise<Array<{ id: string; at: Date; vehicle: string; status: string }>> {
  return db.select({ id: acReportEvents.id, at: acReportEvents.reportedAt, vehicle: acReportEvents.vehicleId, status: acReportEvents.status })
    .from(acReportEvents)
    .where(and(eq(acReportEvents.origin, await serverId()), eq(acReportEvents.kind, kind)))
    .orderBy(desc(acReportEvents.reportedAt))
    .limit(limit);
}

export async function localReportCount(kind: ReportKind): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(acReportEvents)
    .where(and(eq(acReportEvents.origin, await serverId()), eq(acReportEvents.kind, kind)));
  return n;
}

// Every vehicle with a verdict or a report still inside the window.
async function recomputeAll(kind: ReportKind): Promise<void> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
  const [recent, current] = await Promise.all([
    db.selectDistinct({ v: acReportEvents.vehicleId }).from(acReportEvents)
      .where(and(eq(acReportEvents.kind, kind), gte(acReportEvents.reportedAt, since))),
    db.select({ v: acReports.vehicleId }).from(acReports).where(eq(acReports.kind, kind)),
  ]);
  await loadRemoteSummaries(kind);
  const remoteIds = remote[kind].summaries.flatMap((s) => [...s.scores.keys()]);
  const ids = [...new Set([...recent.map((r) => r.v), ...current.map((r) => r.v), ...remoteIds])];
  for (let i = 0; i < ids.length; i += 500) await recompute(kind, ids.slice(i, i + 500));
  log.info('ac verdicts recomputed', { kind, vehicles: ids.length });
}

export function startAcVotes(): void {
  const run = () => {
    for (const kind of REPORT_KINDS) recomputeAll(kind).catch((err) => log.warn('ac verdict recompute failed', { kind, err: String(err) }));
  };
  run();
  setInterval(run, 3_600_000).unref();
}
