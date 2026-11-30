// Watches both live-position feeds side by side, to learn whether mo-bi
// could stand in for info.stb when info.stb is down (and the other way
// round). Once a minute, 30 s after the alerts poll, it asks:
//   info.stb  the vehicles of a few probe lines (one direction each);
//   mo-bi     busData (the whole network in one call), and every 10
//             minutes its dataset (for the fleet numbers).
// While a person's request is being answered the check waits until none
// is: people's calls to both feeds come first.
// and notes, for each feed, whether it answered, how many vehicles it
// has and how many of them moved since the last check. It also checks
// the vehicles info.stb last listed on the probe lines in mo-bi: are
// they there, fresh, and how far apart the two feeds put them.
//
// A feed is "down" when it isn't answering, or "frozen" when it answers
// but nothing in it has moved for FROZEN_AFTER checks while the other
// feed's vehicles move. Two bad checks in a row make an outage; while it
// lasts, the other feed's checks are kept, and when it ends a verdict is
// written: did the other feed keep giving vehicle positions?
//
// Files, in local-data/source-watch (old ones are left alone):
//   <day>.csv       one row per check (Bucharest day);
//   outages.jsonl   one JSON line per outage, written when it ends.
// The current state and the last outages are in /api/v1/_status.

import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { log } from '../log.js';
import { haversine } from './geo.js';
import { fetchBusData, fetchDataset } from './mobi.js';
import { fetchVehicles, lastGoodVehicles } from './stbInfo.js';
import * as upstreamHealth from './upstreamHealth.js';
import { alertsPolledAt } from './alertsSync.js';
import { msSinceUserRequest, userRequestsInFlight } from './userActivity.js';

const DIR = 'source-watch';
const EVERY_MS = 60_000;
// Tram 1 and bus 104 by day, N101 by night: one of them always runs.
const PROBE_LINES = ['1', '104', 'N101'];
// fetchVehicles serves its last good list for a minute after a failure:
// a list older than this means info.stb didn't answer this check.
const LIST_FRESH_MS = 45_000;
// A mo-bi position older than this is not live (as for mode-B routes).
const MOBI_FRESH_MS = config.vehiclePositionMaxAgeMs;
// A vehicle that moved less than this stood still.
const MOVED_M = 15;
const FROZEN_AFTER = 3;
const KEEP_OUTAGES = 50;
const DATASET_EVERY_MS = 10 * 60_000;
// Checks run this long after the alerts poll (also once a minute), so
// the two never ask info.stb in the same second.
const AFTER_ALERTS_MS = 30_000;
// A check waits while a person's request is being answered: their calls
// to info.stb and mo-bi come first. Looked at again this often.
const BUSY_WAIT_MS = 5_000;
// shortcut: goes ahead after this much waiting anyway; at STB's volume the
// flag may rarely be 0, so rework the waiting rule then.
const MAX_WAIT_MS = 10 * 60_000;

type Feed = 'info_stb' | 'mo_bi';
type FeedState = 'up' | 'down' | 'frozen';

type Check = {
  at: string;
  info_stb: FeedState;
  stb_vehicles: number;
  stb_moved: number;
  stb_error: string;
  mo_bi: FeedState;
  mobi_fresh: number;
  mobi_moved: number;
  mobi_error: string;
  // Of the vehicles info.stb last listed on the probe lines: how many
  // mo-bi has (by fleet number), fresh, and the median distance between
  // the two feeds' positions of them.
  probe_fleets: number;
  mobi_has_fresh: number;
  median_gap_m: number | null;
};

type Outage = {
  feed: Feed;
  started: string;
  ended: string | null;
  minutes: number;
  state: FeedState;
  error: string;
  // The other feed during the outage.
  checks: number;
  other_up_checks: number;
  other_min_vehicles: number | null;
  other_max_vehicles: number | null;
  other_moved_checks: number;
  // mo-bi only: checks in which it had the probe lines' vehicles fresh.
  other_had_probe_vehicles: number;
  verdict: 'kept working' | 'went down too' | 'partly' | null;
};

const COLUMNS: Array<keyof Check> = [
  'at', 'info_stb', 'stb_vehicles', 'stb_moved', 'stb_error',
  'mo_bi', 'mobi_fresh', 'mobi_moved', 'mobi_error',
  'probe_fleets', 'mobi_has_fresh', 'median_gap_m',
];

let dir = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();
let probeLineIds: number[] = [];
let probeLinesAt = 0;
let last: Check | null = null;
const outages: Outage[] = [];
const open: Partial<Record<Feed, Outage>> = {};
const badStreak: Record<Feed, number> = { info_stb: 0, mo_bi: 0 };
const stillStreak: Record<Feed, number> = { info_stb: 0, mo_bi: 0 };
// Positions at the last check: info.stb by its vehicle id, mo-bi by
// its vehicle id (with the position's time).
let stbPos = new Map<number, [number, number]>();
let mobiTs = new Map<string, number>();
// The vehicles info.stb last listed on the probe lines, kept through an
// info.stb outage: they are what mo-bi is checked against.
let probeFleets = new Map<string, [number, number]>();
// mo-bi vehicle id -> fleet number, from the dataset (refreshed every 10 min).
let fleetById = new Map<string, string>();
let fleetByIdAt = 0;
// Checks left out because someone was using the app.
let delayedBusy = 0;

const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });
const short = (s: string | null | undefined) => (s ?? '').replace(/https?:\/\/\S+/g, '').replace(/[,\n\r]/g, ' ').trim().slice(0, 120);

async function loadProbeLines(): Promise<void> {
  if (probeLineIds.length && Date.now() - probeLinesAt < 3_600_000) return;
  const rows = await db.execute<{ stb: number | null }>(sql`
    SELECT info_stb_line_id AS stb FROM routes
    WHERE route_short_name IN (${sql.join(PROBE_LINES.map((n) => sql`${n}`), sql`, `)})
      AND info_stb_line_id IS NOT NULL`);
  probeLineIds = rows.rows.map((r) => Number(r.stb));
  probeLinesAt = Date.now();
}

async function checkInfoStb(): Promise<{ state: FeedState; vehicles: number; moved: number; error: string; fleets: Map<string, [number, number]> | null }> {
  await loadProbeLines();
  const pos = new Map<number, [number, number]>();
  const fleets = new Map<string, [number, number]>();
  let answered = 0;
  for (const line of probeLineIds) {
    // Errors are seen below, in the list's age.
    await Promise.race([
      fetchVehicles(line, 0).catch(() => null),
      new Promise((r) => setTimeout(r, 20_000)),
    ]);
    const got = lastGoodVehicles(line, 0);
    if (!got || Date.now() - got.at > LIST_FRESH_MS) continue;
    answered++;
    for (const v of got.list) {
      pos.set(v.id, [v.lat, v.lon]);
      if (v.fleet.trim()) fleets.set(v.fleet.trim(), [v.lat, v.lon]);
    }
  }
  let moved = 0;
  for (const [id, p] of pos) {
    const before = stbPos.get(id);
    if (before && haversine(before, p) >= MOVED_M) moved++;
  }
  const up = answered > 0;
  if (up) stbPos = pos;
  const snap = upstreamHealth.snapshot('info_stb');
  return {
    state: up ? 'up' : 'down',
    vehicles: pos.size,
    moved,
    error: up ? '' : short(snap.last_error) || (probeLineIds.length ? 'no answer' : 'probe lines not found'),
    fleets: up ? fleets : null,
  };
}

async function checkMobi(): Promise<{ state: FeedState; fresh: number; moved: number; error: string; byFleet: Map<string, [number, number]> }> {
  // Both are cached and, after a failure, serve their last payload: the
  // positions' own times tell whether it is live. busData is waited for
  // (fresh, to compare with info.stb's); the fleet numbers can be older.
  // The fleet numbers barely change: the dataset (~70 KB) is fetched
  // once every DATASET_EVERY_MS, not every check.
  const needDs = Date.now() - fleetByIdAt >= DATASET_EVERY_MS;
  const [bus, ds] = await Promise.all([
    fetchBusData(undefined, true),
    needDs ? fetchDataset().catch(() => null) : Promise.resolve(null),
  ]);
  if (ds && ds.length) {
    const m = new Map<string, string>();
    for (const e of ds) {
      const id = e.vehicle?.vehicle?.id;
      const th = e.vehicle?.vehicle?.th_id;
      if (id != null && th != null) m.set(String(id), String(th));
    }
    fleetById = m;
    fleetByIdAt = Date.now();
  }
  const now = Date.now();
  const ts = new Map<string, number>();
  const byFleet = new Map<string, [number, number]>();
  let moved = 0;
  for (const e of bus) {
    const v = e.vehicle;
    const id = v?.vehicle?.id;
    const t = v?.timestamp;
    if (id == null || !t || !v.position || now - t * 1000 > MOBI_FRESH_MS) continue;
    ts.set(String(id), t);
    const before = mobiTs.get(String(id));
    if (before != null && t > before) moved++;
    const fleet = fleetById.get(String(id));
    if (fleet) byFleet.set(fleet, [v.position.latitude, v.position.longitude]);
  }
  mobiTs = ts;
  const snap = upstreamHealth.snapshot('mo_bi');
  const failing = snap.consecutive_failures > 0;
  return {
    state: ts.size > 0 ? 'up' : 'down',
    fresh: ts.size,
    moved,
    error: failing ? short(snap.last_error) : '',
    byFleet,
  };
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.floor(s.length / 2)]);
}

async function check(): Promise<void> {
  const [stb, mobi] = await Promise.all([checkInfoStb(), checkMobi()]);
  if (stb.fleets) probeFleets = stb.fleets;

  // Answering but nothing moving, while the other feed's vehicles move.
  stillStreak.info_stb = stb.state === 'up' && stb.vehicles >= 3 && stb.moved === 0 ? stillStreak.info_stb + 1 : 0;
  stillStreak.mo_bi = mobi.state === 'up' && mobi.fresh >= 20 && mobi.moved === 0 ? stillStreak.mo_bi + 1 : 0;
  let stbState = stb.state;
  let mobiState = mobi.state;
  if (stillStreak.info_stb >= FROZEN_AFTER && mobi.moved > 0) stbState = 'frozen';
  if (stillStreak.mo_bi >= FROZEN_AFTER && stb.moved > 0) mobiState = 'frozen';

  const gaps: number[] = [];
  for (const [fleet, p] of probeFleets) {
    const m = mobi.byFleet.get(fleet);
    if (m) gaps.push(haversine(p, m));
  }
  const c: Check = {
    at: new Date().toISOString(),
    info_stb: stbState,
    stb_vehicles: stb.vehicles,
    stb_moved: stb.moved,
    stb_error: stb.error,
    mo_bi: mobiState,
    mobi_fresh: mobi.fresh,
    mobi_moved: mobi.moved,
    mobi_error: mobi.error,
    probe_fleets: probeFleets.size,
    mobi_has_fresh: gaps.length,
    // Only meaningful while info.stb's list is live.
    median_gap_m: stb.state === 'up' ? median(gaps) : null,
  };
  last = c;
  write(c);
  track('info_stb', c.info_stb, c.stb_error, c, {
    up: c.mo_bi === 'up', vehicles: c.mobi_fresh, moved: c.mobi_moved > 0, probe: c.mobi_has_fresh > 0,
  });
  track('mo_bi', c.mo_bi, c.mobi_error, c, {
    up: c.info_stb === 'up', vehicles: c.stb_vehicles, moved: c.stb_moved > 0, probe: false,
  });
}

function track(
  feed: Feed,
  state: FeedState,
  error: string,
  c: Check,
  other: { up: boolean; vehicles: number; moved: boolean; probe: boolean },
): void {
  const o = open[feed];
  if (state === 'up') {
    badStreak[feed] = 0;
    if (o) close(o, c.at);
    delete open[feed];
    return;
  }
  badStreak[feed]++;
  if (!o) {
    // The first bad check starts it; it counts from the second.
    if (badStreak[feed] < 2) return;
    const started = new Date(Date.parse(c.at) - EVERY_MS).toISOString();
    open[feed] = {
      feed, started, ended: null, minutes: 0, state, error,
      checks: 0, other_up_checks: 0, other_min_vehicles: null, other_max_vehicles: null,
      other_moved_checks: 0, other_had_probe_vehicles: 0, verdict: null,
    };
    log.warn(`source watch: ${name(feed)} ${state}`, {
      error,
      [name(other_(feed))]: other.up ? `up, ${other.vehicles} vehicles, ${other.moved ? 'moving' : 'not moving'}` : 'down too',
    });
  }
  const out = open[feed]!;
  out.checks++;
  if (other.up) out.other_up_checks++;
  if (other.moved) out.other_moved_checks++;
  if (other.probe) out.other_had_probe_vehicles++;
  out.other_min_vehicles = Math.min(out.other_min_vehicles ?? other.vehicles, other.vehicles);
  out.other_max_vehicles = Math.max(out.other_max_vehicles ?? other.vehicles, other.vehicles);
  if (error) out.error = error;
  if (state === 'down') out.state = 'down';
}

const name = (f: Feed) => (f === 'info_stb' ? 'info.stb' : 'mo-bi');
const other_ = (f: Feed): Feed => (f === 'info_stb' ? 'mo_bi' : 'info_stb');

function close(o: Outage, at: string): void {
  o.ended = at;
  o.minutes = Math.round((Date.parse(at) - Date.parse(o.started)) / 60_000);
  // "Working" = answering with vehicles that move.
  const working = Math.min(o.other_up_checks, o.other_moved_checks) / Math.max(1, o.checks);
  o.verdict = working >= 0.9 ? 'kept working' : working <= 0.1 ? 'went down too' : 'partly';
  outages.push(o);
  if (outages.length > KEEP_OUTAGES) outages.splice(0, outages.length - KEEP_OUTAGES);
  log.warn(`source watch: ${name(o.feed)} back after ${o.minutes} min; ${name(other_(o.feed))} ${o.verdict}`, {
    checks: o.checks, otherUp: o.other_up_checks, otherMoving: o.other_moved_checks,
    otherVehicles: `${o.other_min_vehicles}-${o.other_max_vehicles}`,
  });
  if (!writable) return;
  queue = queue
    .then(() => fs.promises.appendFile(path.join(dir, 'outages.jsonl'), `${JSON.stringify(o)}\n`))
    .catch((err) => log.warn('source watch write failed', { err: String(err) }));
}

function write(c: Check): void {
  if (!writable) return;
  const file = path.join(dir, `${dayOf(new Date(c.at))}.csv`);
  const row = COLUMNS.map((k) => c[k] ?? '').join(',');
  queue = queue
    .then(async () => {
      const fresh = !fs.existsSync(file);
      await fs.promises.appendFile(file, `${fresh ? `${COLUMNS.join(',')}\n` : ''}${row}\n`);
    })
    .catch((err) => log.warn('source watch write failed', { err: String(err) }));
}

export async function startSourceWatch(): Promise<void> {
  dir = path.join(config.localDataDir, DIR);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    try {
      for (const l of (await fs.promises.readFile(path.join(dir, 'outages.jsonl'), 'utf8')).split('\n')) {
        if (!l) continue;
        try { outages.push(JSON.parse(l) as Outage); } catch { /* a torn line */ }
      }
      if (outages.length > KEEP_OUTAGES) outages.splice(0, outages.length - KEEP_OUTAGES);
    } catch { /* none yet */ }
    writable = true;
  } catch (err) {
    log.warn('source watch: no files (kept in memory only)', { dir, err: String(err) });
  }
  const tick = (waitFrom = 0) => {
    // A person's request is being answered: wait until there is none (at
    // most MAX_WAIT_MS).
    if (userRequestsInFlight() > 0 && (!waitFrom || Date.now() - waitFrom < MAX_WAIT_MS)) {
      if (!waitFrom) delayedBusy++;
      const from = waitFrom || Date.now();
      setTimeout(() => tick(from), BUSY_WAIT_MS).unref();
      return;
    }
    check()
      .catch((err) => log.warn('source watch check failed', { err: String(err) }))
      .finally(schedule);
  };
  // Next check: AFTER_ALERTS_MS after an alerts poll, at least
  // EVERY_MS/2 from now (a check never follows the last one too soon).
  const schedule = () => {
    const now = Date.now();
    const base = alertsPolledAt() || now;
    let at = base + AFTER_ALERTS_MS;
    while (at < now + EVERY_MS / 2) at += EVERY_MS;
    setTimeout(() => tick(), at - now).unref();
  };
  schedule();
  log.info('source watch on', { dir, probeLines: PROBE_LINES.join(' ') });
}

// For the admins' API status page: outages still going on, and the
// ended ones kept (newest first).
export const outageHistory = () => ({ ongoing: Object.values(open), outages: [...outages].reverse() });

export function sourceWatchStatus() {
  return {
    last_check: last,
    delayed_while_in_use: delayedBusy,
    user_quiet_s: Math.round(Math.min(msSinceUserRequest(), 864e5) / 1000),
    ongoing: Object.values(open),
    outages: outages.slice(-10),
  };
}
