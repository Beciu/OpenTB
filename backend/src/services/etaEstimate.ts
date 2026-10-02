// OpenTB's own arrival estimate for a live vehicle, made the way info.stb
// makes its own (tools/eta-study, 2026-09-25):
//
//   - info.stb's ETA depends only on where the vehicle is. A vehicle
//     standing still keeps its ETA; no live traffic, no clock.
//   - It is the timetable's planned running time from the vehicle's
//     position to the stop. Trams match TPBI's GTFS within the one-minute
//     rounding; some bus lines run a steady few percent slower or faster
//     than GTFS, and that factor shifts with the time of day, so info.stb
//     has running times of its own.
//
// So an estimate here is:
//
//   planned running time from the vehicle's point to the stop (a "run
//   profile" built from the GTFS trips passing each upstream stop around
//   now) x a per-line factor learned from info.stb's ETAs for the vehicles
//   it does cover, rounded to whole minutes like info.stb's.
//
// Lines with no usable GTFS trips (the stb-<id> routes, a stop GTFS does
// not know) fall back to distance / the line's speed, also learned from
// info.stb's ETAs, with a per-class default until the first one arrives.
//
// Used for the vehicles info.stb leaves without an ETA (it lists about
// three per line); the timetable stays the fallback when there is no
// vehicle on the road at all.

import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { distanceAlongShape, haversine, type LatLon } from './geo.js';
import { buildServicesSql, enumerateLocalDates, gtfsTimeToSeconds } from './gtfsArrivals.js';
import type { VehicleClass } from './dataPolicy.js';
import { log } from '../log.js';

/* ------------------------------ Run profiles ------------------------------ */

// Planned seconds to the target stop from a point `dist` metres before it
// along the line's shape. Points are sorted by dist, start at (0, 0) and
// never decrease in run.
export type RunProfile = {
  points: Array<{ dist: number; run: number }>;
  // Distance from the line's first stop (for this target), where a
  // vehicle waits out its layover and has no estimate of its own.
  startDist: number | null;
};

// A GTFS stop matched to the shape only if it lies this close to it.
const STOP_MATCH_M = 150;
// Trips passing a stop this close to now define its running time; wider
// windows are the fallback for sparse (night) service.
const WINDOWS_S = [30 * 60, 90 * 60, 3 * 3600];
// A trip pattern counts for this target only when most of its earlier
// stops lie upstream on the shape (the other direction's trips don't).
const PATTERN_MIN_MATCH = 0.6;
// Profiles are rebuilt per quarter hour (running times change with the
// time of day) and whenever the shape changes.
const PROFILE_BUCKET_S = 15 * 60;
const PROFILE_CACHE_MAX = 4000;

type CacheEntry = { at: number; shapeKey: string; value: Promise<RunProfile | null> };
const profileCache = new Map<string, CacheEntry>();

function shapeKeyOf(shape: readonly LatLon[]): string {
  const a = shape[0], b = shape[shape.length - 1];
  return `${shape.length}:${a[0].toFixed(5)},${a[1].toFixed(5)}:${b[0].toFixed(5)},${b[1].toFixed(5)}`;
}

export function getRunProfile(
  routeId: string,
  direction: 0 | 1,
  stopId: string,
  stopPos: LatLon,
  shape: readonly LatLon[],
  nowUnix: number,
): Promise<RunProfile | null> {
  const bucket = Math.floor(nowUnix / PROFILE_BUCKET_S);
  const key = `${routeId}|${direction}|${stopId}|${bucket}`;
  const shapeKey = shapeKeyOf(shape);
  const hit = profileCache.get(key);
  if (hit && hit.shapeKey === shapeKey) return hit.value;
  if (profileCache.size >= PROFILE_CACHE_MAX) {
    for (const [k, v] of profileCache) {
      if (Math.floor(v.at / PROFILE_BUCKET_S) < bucket) profileCache.delete(k);
    }
    if (profileCache.size >= PROFILE_CACHE_MAX) profileCache.clear();
  }
  const value = buildRunProfile(routeId, stopId, stopPos, shape, nowUnix).catch((err) => {
    log.warn('run profile failed', { routeId, stopId, err: String(err) });
    return null;
  });
  profileCache.set(key, { at: nowUnix, shapeKey, value });
  return value;
}

type StopTimeRow = {
  trip_id: string;
  service_id: string;
  stop_sequence: number;
  stop_id: string;
  arrival_time: string | null;
  departure_time: string | null;
  stop_lat: number;
  stop_lon: number;
};

export async function buildRunProfile(
  routeId: string,
  stopId: string,
  stopPos: LatLon,
  shape: readonly LatLon[],
  nowUnix: number,
): Promise<RunProfile | null> {
  if (shape.length < 2) return null;
  const dates = enumerateLocalDates(nowUnix - 3 * 3600, nowUnix + 3 * 3600);
  if (dates.length === 0) return null;
  const services = await db.execute<{ service_id: string; midnight_unix: string | number }>(buildServicesSql(dates));
  const midnights = new Map<string, number[]>();
  for (const r of services.rows) {
    const list = midnights.get(r.service_id) ?? [];
    list.push(Number(r.midnight_unix));
    midnights.set(r.service_id, list);
  }
  if (midnights.size === 0) return null;

  // Regional (PV1_*) routes list their own stop ids in GTFS, not info.stb's:
  // then the route's stop at the same place stands in for the target.
  const targetId = await gtfsStopFor(routeId, stopId, stopPos);
  if (!targetId) return null;

  const rows = await db.execute<StopTimeRow>(sql`
    SELECT st.trip_id, t.service_id, st.stop_sequence, st.stop_id, st.arrival_time, st.departure_time,
           s.stop_lat, s.stop_lon
    FROM trips t
    JOIN stop_times st ON st.trip_id = t.trip_id
    JOIN stops s ON s.stop_id = st.stop_id
    WHERE t.route_id = ${routeId}
      AND t.service_id IN (${sql.join([...midnights.keys()].map((s) => sql`${s}`), sql`, `)})
      AND t.trip_id IN (SELECT trip_id FROM stop_times WHERE stop_id = ${targetId})
    ORDER BY st.trip_id, st.stop_sequence
  `);
  if (rows.rows.length === 0) return null;
  stopId = targetId;

  const trips = new Map<string, StopTimeRow[]>();
  for (const r of rows.rows) {
    const list = trips.get(r.trip_id) ?? [];
    list.push(r);
    trips.set(r.trip_id, list);
  }

  // Each stop's distance to the target along this shape, once per stop.
  const distOf = new Map<string, number | null>();
  const dist = (r: StopTimeRow): number | null => {
    if (!distOf.has(r.stop_id)) {
      const d = distanceAlongShape([Number(r.stop_lat), Number(r.stop_lon)], stopPos, shape, STOP_MATCH_M);
      distOf.set(r.stop_id, typeof d === 'number' && d > 0 ? d : null);
    }
    return distOf.get(r.stop_id)!;
  };

  // Per upstream stop: (running time to the target, when the trip passes it).
  const samples = new Map<string, Array<{ run: number; when: number }>>();
  const patternOk = new Map<string, boolean>();
  let startDist: number | null = null;
  for (const stops of trips.values()) {
    const k = stops.findIndex((r) => r.stop_id === stopId);
    if (k <= 0) continue;
    const before = stops.slice(0, k);
    const pattern = before.map((r) => r.stop_id).join(',');
    if (!patternOk.has(pattern)) {
      const ds = before.map(dist);
      const matched = ds.filter((d) => d != null).length;
      // Distances should shrink stop by stop towards the target.
      let ordered = 0, pairs = 0;
      for (let i = 1; i < ds.length; i++) {
        if (ds[i - 1] == null || ds[i] == null) continue;
        pairs++;
        if (ds[i]! <= ds[i - 1]! + 50) ordered++;
      }
      patternOk.set(pattern, matched >= PATTERN_MIN_MATCH * before.length && (pairs === 0 || ordered >= 0.8 * pairs));
    }
    if (!patternOk.get(pattern)) continue;
    const first = dist(stops[0]);
    if (first != null && (startDist == null || first > startDist)) startDist = first;

    const tTarget = gtfsTimeToSeconds(stops[k].arrival_time ?? stops[k].departure_time);
    if (tTarget == null) continue;
    for (const midnight of midnights.get(stops[0].service_id) ?? []) {
      const targetAbs = midnight + tTarget;
      // Only trips that could be on the road now or soon.
      if (targetAbs < nowUnix - 3600 || targetAbs > nowUnix + 3 * 3600) continue;
      for (const r of before) {
        if (dist(r) == null) continue;
        const t = gtfsTimeToSeconds(r.departure_time ?? r.arrival_time);
        if (t == null || t > tTarget) continue;
        const list = samples.get(r.stop_id) ?? [];
        list.push({ run: tTarget - t, when: midnight + t });
        samples.set(r.stop_id, list);
      }
    }
  }
  if (samples.size === 0) return null;

  const points: Array<{ dist: number; run: number }> = [];
  for (const [sid, list] of samples) {
    let pick: number[] = [];
    for (const w of WINDOWS_S) {
      pick = list.filter((s) => Math.abs(s.when - nowUnix) <= w).map((s) => s.run);
      if (pick.length > 0) break;
    }
    if (pick.length === 0) pick = list.map((s) => s.run);
    points.push({ dist: distOf.get(sid)!, run: median(pick) });
  }
  points.sort((a, b) => a.dist - b.dist);
  // Planned time can only grow with distance: smooth out stops whose
  // median came from a different mix of trips.
  const out = [{ dist: 0, run: 0 }];
  for (const p of points) {
    const last = out[out.length - 1];
    if (p.dist - last.dist < 5) continue;
    out.push({ dist: p.dist, run: Math.max(p.run, last.run) });
  }
  return { points: out, startDist };
}

// The GTFS stop id the route's trips use for this stop: the id itself when
// they list it, else the route's nearest stop within SAME_PLACE_M.
const SAME_PLACE_M = 100;
async function gtfsStopFor(routeId: string, stopId: string, stopPos: LatLon): Promise<string | null> {
  const direct = await db.execute<{ one: number }>(sql`
    SELECT 1 AS one FROM stop_times st JOIN trips t ON t.trip_id = st.trip_id
    WHERE t.route_id = ${routeId} AND st.stop_id = ${stopId} LIMIT 1
  `);
  if (direct.rows.length > 0) return stopId;
  const dLat = SAME_PLACE_M / 111_320;
  const dLon = dLat / Math.cos((stopPos[0] * Math.PI) / 180);
  const near = await db.execute<{ stop_id: string; stop_lat: number; stop_lon: number }>(sql`
    SELECT DISTINCT s.stop_id, s.stop_lat, s.stop_lon
    FROM stops s
    JOIN stop_times st ON st.stop_id = s.stop_id
    JOIN trips t ON t.trip_id = st.trip_id
    WHERE t.route_id = ${routeId}
      AND s.stop_lat BETWEEN ${stopPos[0] - dLat} AND ${stopPos[0] + dLat}
      AND s.stop_lon BETWEEN ${stopPos[1] - dLon} AND ${stopPos[1] + dLon}
  `);
  let best: { id: string; d: number } | null = null;
  for (const r of near.rows) {
    const d = haversine([Number(r.stop_lat), Number(r.stop_lon)], stopPos);
    if (d <= SAME_PLACE_M && (!best || d < best.d)) best = { id: r.stop_id, d };
  }
  return best?.id ?? null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Planned seconds from `dist` metres out. Past the farthest profiled stop
// it carries on at the profile's overall pace for up to EXTRAPOLATE_M.
const EXTRAPOLATE_M = 1500;
export function plannedRun(profile: RunProfile, dist: number): number | null {
  const pts = profile.points;
  if (dist <= 0) return 0;
  for (let i = 1; i < pts.length; i++) {
    if (dist <= pts[i].dist) {
      const a = pts[i - 1], b = pts[i];
      const f = (dist - a.dist) / (b.dist - a.dist);
      return a.run + f * (b.run - a.run);
    }
  }
  const last = pts[pts.length - 1];
  if (pts.length < 2 || dist - last.dist > EXTRAPOLATE_M || last.dist <= 0) return null;
  return last.run + (dist - last.dist) * (last.run / last.dist);
}

// The module's clock; the replay tool (tools/eta-study) points it at the
// recorded time.
let clock: () => number = () => Date.now();
export function _setClock(fn: () => number): void {
  clock = fn;
}

/* ------------------------------- Calibration ------------------------------ */

// Per line and direction, learned from info.stb's own ETAs:
//   factor: info.stb ETA / planned running time (how its running times
//           compare with GTFS's right now);
//   speed:  metres per second, for lines without a run profile.
// Exponentially weighted so it follows the time of day; reset when not
// fed for a while.
type Calib = { factor: number; nFactor: number; speed: number | null; nSpeed: number; at: number };
const calib = new Map<string, Calib>();
const ALPHA = 0.2;
const CALIB_STALE_MS = 3 * 3600 * 1000;
const FACTOR_RANGE: [number, number] = [0.6, 1.8];
// Only ETAs this far out teach the model: shorter ones are dominated by
// the one-minute rounding and the at-stop adjustments.
const MIN_TEACH_ETA_S = 180;

// Class speeds (m/s) from the study, until a line has taught its own:
// trams 13.4 km/h everywhere, trolleybuses and buses about 16 km/h by day.
const CLASS_SPEED_MS: Record<string, number> = {
  tram: 13.4 / 3.6,
  trolleybus: 16.5 / 3.6,
  bus: 16 / 3.6,
};
const DEFAULT_SPEED_MS = 15 / 3.6;

function calibFor(key: string): Calib {
  const now = clock();
  let c = calib.get(key);
  if (!c || now - c.at > CALIB_STALE_MS) {
    c = { factor: 1, nFactor: 0, speed: null, nSpeed: 0, at: now };
    calib.set(key, c);
  }
  return c;
}

export function calibKey(lineId: number, direction: number): string {
  return `${lineId}|${direction}`;
}

// Feed one info.stb ETA for a vehicle whose distance (and planned running
// time, when a profile exists) we know.
export function teach(key: string, etaS: number, distM: number, planned: number | null): void {
  if (etaS < MIN_TEACH_ETA_S) return;
  const c = calibFor(key);
  c.at = clock();
  if (planned != null && planned >= 120) {
    const r = etaS / planned;
    if (r >= FACTOR_RANGE[0] && r <= FACTOR_RANGE[1]) {
      c.factor = c.nFactor === 0 ? r : c.factor + ALPHA * (r - c.factor);
      c.nFactor++;
    }
  }
  if (distM >= 800) {
    const v = distM / etaS;
    if (v >= 1.5 && v <= 20) {
      c.speed = c.nSpeed === 0 ? v : c.speed! + ALPHA * (v - c.speed!);
      c.nSpeed++;
    }
  }
}

/* ------------------------- info.stb's own curve --------------------------- */

// info.stb's ETA is a function of where the vehicle is, so every ETA it
// publishes for a vehicle at a known distance is a point on its curve for
// that line and stop. Recent points are kept per (line, direction, stop);
// an estimate reads the curve at the vehicle's distance, drawing it
// between points along the shape of the planned running time.
type Obs = { d: number; eta: number; at: number };
const history = new Map<string, Obs[]>();
// Long enough to cover a line's whole approach, short enough to follow
// info.stb when its running times change with the time of day (line 137
// at night got several minutes faster at 23:00). Tuned on the replay in
// tools/eta-study; ETA_HISTORY_MIN overrides it for experiments.
const HISTORY_MS = Number(process.env.ETA_HISTORY_MIN || 10) * 60 * 1000;
const HISTORY_MAX = 300;
const HISTORY_KEYS_MAX = 20_000;
// Points closer than this in planned time are merged (median) before the
// curve is drawn, so one mis-paired ETA can't bend it.
const BIN_S = 30;
// Beyond the farthest point, the last stretch's pace is used when it
// spans at least this much planned time; otherwise the line's factor.
const MIN_TAIL_S = 120;

export function stopKey(lineId: number, direction: number, stopId: string): string {
  return `${lineId}|${direction}|${stopId}`;
}

// Record an ETA info.stb gave for a vehicle `distM` metres from the stop.
export function observe(key: string, distM: number, etaS: number): void {
  if (!(distM >= 0) || !(etaS >= 0)) return;
  const now = clock();
  if (history.size > HISTORY_KEYS_MAX) {
    for (const [k, v] of history) if (!v.length || now - v[v.length - 1].at > HISTORY_MS) history.delete(k);
  }
  const list = (history.get(key) ?? []).filter((o) => now - o.at <= HISTORY_MS);
  list.push({ d: distM, eta: etaS, at: now });
  if (list.length > HISTORY_MAX) list.splice(0, list.length - HISTORY_MAX);
  history.set(key, list);
}

export type Estimate = {
  seconds: number;
  // How the running time was shaped: GTFS run profile or plain distance.
  method: 'timetable' | 'speed';
  // Whether info.stb's own recent ETAs for this stop anchored it.
  anchored: boolean;
};

// Seconds until a vehicle `distM` metres from the stop gets there,
// unrounded. `lineKey` is calibKey(), `stopHistoryKey` is stopKey().
export function estimate(
  lineKey: string,
  stopHistoryKey: string,
  cls: VehicleClass,
  distM: number,
  profile: RunProfile | null,
): Estimate | null {
  const c = calibFor(lineKey);
  const speed = c.speed ?? CLASS_SPEED_MS[cls] ?? DEFAULT_SPEED_MS;
  // The planned-time scale: GTFS running time where the profile reaches,
  // else distance at the line's speed (the whole curve in one scale).
  const useProfile = profile != null && plannedRun(profile, distM) != null;
  const P = (x: number): number | null => (useProfile ? plannedRun(profile!, x) : x / speed);
  const pd = P(distM);
  if (pd == null) return null;
  const method = useProfile ? 'timetable' : 'speed';

  // info.stb's recent points in that scale, binned and made monotone.
  const now = clock();
  const raw: Array<{ p: number; eta: number }> = [];
  for (const o of history.get(stopHistoryKey) ?? []) {
    if (now - o.at > HISTORY_MS) continue;
    const p = P(o.d);
    if (p != null) raw.push({ p, eta: o.eta });
  }
  raw.sort((a, b) => a.p - b.p);
  const pts: Array<{ p: number; eta: number }> = [{ p: 0, eta: 0 }];
  for (let i = 0; i < raw.length;) {
    let j = i;
    while (j < raw.length && raw[j].p - raw[i].p <= BIN_S) j++;
    const bin = raw.slice(i, j);
    pts.push({ p: median(bin.map((x) => x.p)), eta: median(bin.map((x) => x.eta)) });
    i = j;
  }
  isotonic(pts);

  const fallback = useProfile ? c.factor : 1;
  if (pts.length === 1) return { seconds: pd * fallback, method, anchored: false };
  for (let i = 1; i < pts.length; i++) {
    if (pd <= pts[i].p) {
      const a = pts[i - 1], b = pts[i];
      const f = b.p > a.p ? (pd - a.p) / (b.p - a.p) : 0;
      return { seconds: a.eta + f * (b.eta - a.eta), method, anchored: true };
    }
  }
  const last = pts[pts.length - 1];
  // Pace of the last stretch, when long enough to trust; clamped so a
  // noisy pair can't send the far vehicles to zero or to infinity.
  let slope = fallback;
  for (let i = pts.length - 2; i >= 0; i--) {
    if (last.p - pts[i].p >= MIN_TAIL_S) {
      slope = clamp((last.eta - pts[i].eta) / (last.p - pts[i].p), FACTOR_RANGE[0], FACTOR_RANGE[1]);
      break;
    }
  }
  return { seconds: last.eta + (pd - last.p) * slope, method, anchored: true };
}

// Pool-adjacent-violators: ETAs never fall as planned time grows.
function isotonic(pts: Array<{ p: number; eta: number }>): void {
  const blocks: Array<{ sum: number; n: number; from: number; to: number }> = [];
  pts.forEach((pt, i) => {
    blocks.push({ sum: pt.eta, n: 1, from: i, to: i });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sum / a.n <= b.sum / b.n) break;
      blocks.splice(blocks.length - 2, 2, { sum: a.sum + b.sum, n: a.n + b.n, from: a.from, to: b.to });
    }
  });
  for (const b of blocks) for (let i = b.from; i <= b.to; i++) pts[i].eta = b.sum / b.n;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// info.stb publishes whole minutes; so do we.
export function roundLikeInfoStb(seconds: number): number {
  return Math.max(0, Math.round(seconds / 60) * 60);
}

// For tests and diagnostics.
export function _calibSnapshot(): Record<string, Calib> {
  return Object.fromEntries(calib);
}
export function _reset(): void {
  calib.clear();
  profileCache.clear();
  history.clear();
}
