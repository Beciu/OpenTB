// Refreshes info.stb's per-direction polylines (and stop lists) and
// updates `routes.is_deviated` whenever the polyline shape changes.
//
// When: one sweep a night (POLYLINE_SWEEP_CRON, 03:30 Bucharest time,
// after the 03:00 GTFS update), plus one at start-up only when the
// stored lists are missing or mostly more than a day old. It used to run
// non-stop, a call every 5 s all day: some 17,000 calls a day that
// found nothing new after the first pass (shapes and stops change with
// planned works, over days), while forcing a new info.stb token every
// 20 s and leaving riders' phones less of the budget. A line someone
// opens still refreshes on its own once its copy is 30 min old
// (getOrFetchPolyline / getOrFetchStops below).
//
// Design summary:
//
//   - Each sweep walks every
//     route × direction; for each pair it fetches the polyline from
//     info.stb, hashes it, and compares against the previously stored
//     hash in `route_polyline`.
//   - If the hash hasn't changed → only `fetched_at` is bumped. No
//     geometry recomputation, no `is_deviated` update.
//   - If the hash changed (or there's no stored polyline at all) →
//     persist the new polyline + hash, run `polylineDivergence`
//     against the GTFS shape for the same direction, and update
//     `routes.is_deviated`. The route is "deviated" if EITHER
//     direction's polyline currently diverges beyond threshold.
//   - One paced loop, always. Each pair fetch is followed by sleep
//     enough to keep at least `config.polylineSweepIntervalMs` between
//     consecutive starts (default 5 s → 402 pairs × 5 s ≈ 33 min/sweep
//     for the unfiltered case). No special unpaced cold-start burst —
//     on a fresh deploy the first sweep gradually fills in polylines,
//     and routes serve GTFS shapes until their polyline row lands. The
//     API explicitly handles the "no fresh polyline" case rather than
//     waiting for one. When a fetch runs long (cooldown wait, slow
//     upstream), the trailing sleep is skipped and pacing re-establishes
//     on subsequent pairs.
//   - Concurrency from this loop is effectively 1 (sequential awaits);
//     stbInfo's worker pool (sized for user reads) is mostly free for
//     the API. If a 412 throttle fires anyway, the global cooldown
//     silences this loop and pacing slack absorbs the lost time.
//   - The comparator deliberately uses `refetchLineDirectionShape` rather
//     than the cached variant. The 24h cache in stbInfo.ts is for normal
//     API consumers (cheap dedup of repeated frontend reads). The
//     comparator's whole purpose is to detect upstream changes, so it
//     must read uncached. As a side effect, every refetch primes the
//     shared cache — so the comparator's traffic doubles as a refresh
//     loop for everything else.
//   - Failed fetches don't update anything; the loop just moves on
//     and tries again on the next pass.

import crypto from 'node:crypto';
import cron from 'node-cron';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes, routePolyline, routeStops } from '../db/schema.js';
import { refetchLineDirection, type LineDirectionStop } from './stbInfo.js';
import { getDirectionShapesForRoute, getShape } from './gtfs.js';
import { config } from '../config.js';
import { log } from '../log.js';
import { makeSingleFlight } from './singleFlight.js';
import * as upstreamHealth from './upstreamHealth.js';
import { rebuildStopCatalogQuietly } from './stopCatalog.js';

type LatLon = [number, number];

/* ---------------------- haversine / segment distance ---------------------- */

const EARTH_RADIUS_M = 6_371_008.8;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

// Distance from point `p` to the great-circle segment between `a` and
// `b`. For Bucharest-scale (≤ ~30 km route) the flat-earth projection
// approximation is accurate to within sub-metre — much faster than a
// proper spherical projection, and the threshold (~60 m) swamps the
// error anyway.
function pointToSegmentDistance(p: LatLon, a: LatLon, b: LatLon): number {
  // Local equirectangular projection centred on `a` — gives metres.
  const latRefRad = toRad(a[0]);
  const cosLat = Math.cos(latRefRad);
  const project = ([lat, lon]: LatLon): [number, number] => [
    toRad(lon - a[1]) * EARTH_RADIUS_M * cosLat,
    toRad(lat - a[0]) * EARTH_RADIUS_M,
  ];
  const [px, py] = project(p);
  const [ax, ay] = project(a); // (0, 0) by construction, but keep for clarity
  const [bx, by] = project(b);
  const dx = bx - ax;
  const dy = by - ay;
  const segLen2 = dx * dx + dy * dy;
  if (segLen2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / segLen2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/* --------------------------- divergence metric ---------------------------- */

// Mean of (for each point in `a`, distance to the nearest segment of
// `b`). The two polylines need not have matching point counts. Returns
// `null` when either side is too short to form a segment (treated as
// "can't say").
export function polylineDivergence(a: LatLon[], b: LatLon[]): number | null {
  if (a.length === 0 || b.length < 2) return null;
  let totalDist = 0;
  for (const p of a) {
    let minDist = Infinity;
    for (let i = 0; i < b.length - 1; i++) {
      const d = pointToSegmentDistance(p, b[i], b[i + 1]);
      if (d < minDist) minDist = d;
    }
    totalDist += minDist;
  }
  return totalDist / a.length;
}

// Symmetric variant — averages both directions of the comparison so
// the metric isn't biased toward whichever polyline has more points.
export function symmetricDivergence(a: LatLon[], b: LatLon[]): number | null {
  const ab = polylineDivergence(a, b);
  const ba = polylineDivergence(b, a);
  if (ab == null || ba == null) return null;
  return (ab + ba) / 2;
}

/* ----------------------------- hashing ------------------------------------ */

function hashPolyline(points: LatLon[]): string {
  // Compact text form (six-decimal lat,lon pairs) → sha256. Six
  // decimals = ~11 cm precision, far below the geometry threshold, so
  // we won't false-positive on float-precision wobble across reads.
  const flat = points.map(([la, lo]) => `${la.toFixed(6)},${lo.toFixed(6)}`).join('|');
  return crypto.createHash('sha256').update(flat).digest('hex');
}

/* --------------------------- comparator loop ------------------------------ */

type RoutePair = { routeId: string; lineId: number };

async function eligibleRoutes(): Promise<RoutePair[]> {
  const rows = await db.select({
    routeId: routes.routeId,
    infoStbLineId: routes.infoStbLineId,
    alertDeviationState: routes.alertDeviationState,
  }).from(routes);
  const target = config.polylineSweepTarget;
  const out: RoutePair[] = [];
  for (const r of rows) {
    if (r.infoStbLineId == null) continue;
    // Sweep-target filter. 'all' lets everything through; the narrower
    // settings consult the persisted alert verdict so this stays a pure
    // column read with no extra round-trip.
    if (target === 'likely_diverted' && r.alertDeviationState !== 'likely') continue;
    if (target === 'alerts_present' && r.alertDeviationState === 'unlikely') continue;
    out.push({ routeId: r.routeId, lineId: r.infoStbLineId });
  }
  return out;
}

// Fetch one direction's polyline from info.stb, hash-compare against
// the stored row, and UPSERT. Returns the fresh polyline (or [] on
// fetch failure / empty upstream) along with whether the hash changed.
// Used by both the slow sweep loop and the on-demand read paths.
//
// Failure semantics: fetch errors return { polyline: [], changed: false }
// rather than throwing so callers can decide whether to error or fall
// back to whatever's already in the DB. Empty upstream responses don't
// overwrite a stored polyline.
async function fetchAndPersistOneDirection(
  routeId: string,
  lineId: number,
  direction: 0 | 1,
): Promise<{ polyline: LatLon[]; changed: boolean }> {
  let payload: { shape: LatLon[]; stops: LineDirectionStop[] };
  try {
    payload = await refetchLineDirection(lineId, direction);
  } catch (err) {
    log.warn('line direction fetch failed', { routeId, direction, err: String(err) });
    return { polyline: [], changed: false };
  }
  const fresh = payload.shape;
  if (fresh.length === 0) {
    return { polyline: [], changed: false };
  }

  // Persist stops as a side-effect of the same upstream call. Done
  // before the polyline write so a polyline-write failure doesn't
  // leave stops stale; logged-and-swallowed because the polyline
  // path is what the caller cares about here.
  await persistStops(routeId, direction, payload.stops).catch((err) =>
    log.warn('stops persist failed', { routeId, direction, err: String(err) }),
  );

  const newHash = hashPolyline(fresh);
  const existing = await db
    .select({ polylineHash: routePolyline.polylineHash })
    .from(routePolyline)
    .where(sql`${routePolyline.routeId} = ${routeId} AND ${routePolyline.direction} = ${direction}`)
    .limit(1);

  if (existing[0]?.polylineHash === newHash) {
    // Same polyline as before. Just bump fetched_at so staleness logic
    // works correctly even when nothing's changing upstream.
    await db
      .update(routePolyline)
      .set({ fetchedAt: new Date() })
      .where(sql`${routePolyline.routeId} = ${routeId} AND ${routePolyline.direction} = ${direction}`);
    return { polyline: fresh, changed: false };
  }

  // Polyline changed (or first-time fetch). Persist; caller decides
  // whether to run a geometry recompute.
  await db
    .insert(routePolyline)
    .values({
      routeId,
      direction,
      polyline: fresh,
      polylineHash: newHash,
      fetchedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [routePolyline.routeId, routePolyline.direction],
      set: {
        polyline: sql`EXCLUDED.polyline`,
        polylineHash: sql`EXCLUDED.polyline_hash`,
        fetchedAt: sql`EXCLUDED.fetched_at`,
      },
    });
  return { polyline: fresh, changed: true };
}

// Same write semantics as the polyline: hash-compare so unchanged
// stops only bump fetched_at, full rewrite when they actually shift.
async function persistStops(
  routeId: string,
  direction: 0 | 1,
  stops: LineDirectionStop[],
): Promise<void> {
  if (stops.length === 0) return;
  const newHash = hashStops(stops);
  const existing = await db
    .select({ stopsHash: routeStops.stopsHash })
    .from(routeStops)
    .where(sql`${routeStops.routeId} = ${routeId} AND ${routeStops.direction} = ${direction}`)
    .limit(1);

  if (existing[0]?.stopsHash === newHash) {
    await db
      .update(routeStops)
      .set({ fetchedAt: new Date() })
      .where(sql`${routeStops.routeId} = ${routeId} AND ${routeStops.direction} = ${direction}`);
    return;
  }

  await db
    .insert(routeStops)
    .values({
      routeId,
      direction,
      stops,
      stopsHash: newHash,
      fetchedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [routeStops.routeId, routeStops.direction],
      set: {
        stops: sql`EXCLUDED.stops`,
        stopsHash: sql`EXCLUDED.stops_hash`,
        fetchedAt: sql`EXCLUDED.fetched_at`,
      },
    });
}

function hashStops(stops: LineDirectionStop[]): string {
  // Encode only the id ordering — name/lat/lon shift cosmetically over
  // time and would force pointless writes. The sequence of stop_ids is
  // what actually changes when info.stb updates a deviation.
  const flat = stops.map((s) => s.stop_id).join(',');
  return crypto.createHash('sha256').update(flat).digest('hex');
}

// Sweep-loop helper: returns whether the polyline changed (so the loop
// can decide whether to recompute is_deviated at the end of the sweep).
// Skips the fetch when info.stb is unhealthy — the sweep is paced at
// 5s per pair, so without this gate each iteration would burn 15 s on
// a timeout and the sweep would crawl through hundreds of pairs at a
// glacial pace under sustained outage.
async function checkOnePolyline(routeId: string, lineId: number, direction: 0 | 1): Promise<boolean> {
  if (!upstreamHealth.isHealthy('info_stb')) return false;
  const r = await fetchAndPersistOneDirection(routeId, lineId, direction);
  return r.changed;
}

// Recompute is_deviated for one route by reading the latest stored
// polylines (both directions) and comparing each to the corresponding
// GTFS shape. Route is "deviated" if EITHER direction diverges.
async function recomputeIsDeviated(routeId: string): Promise<void> {
  const stored = await db
    .select({ direction: routePolyline.direction, polyline: routePolyline.polyline })
    .from(routePolyline)
    .where(eq(routePolyline.routeId, routeId));
  if (stored.length === 0) return;

  const gtfsDirs = await getDirectionShapesForRoute(routeId);

  let anyDeviated = false;
  let anyCompared = false;
  for (const row of stored) {
    const info = row.polyline as LatLon[];
    if (!Array.isArray(info) || info.length < 2) continue;
    const shapeId = row.direction === 0 ? gtfsDirs.tour : gtfsDirs.retour;
    if (!shapeId) continue;
    const gtfs = (await getShape(shapeId)) as unknown as LatLon[];
    if (gtfs.length < 2) continue;
    const div = symmetricDivergence(info, gtfs);
    if (div == null) continue;
    anyCompared = true;
    if (div > config.geometryDivergenceThresholdM) anyDeviated = true;
  }

  if (!anyCompared) return; // can't decide — leave whatever was there
  await db.update(routes).set({ isDeviated: anyDeviated }).where(eq(routes.routeId, routeId));
}

/* --------------------------- loop control --------------------------------- */

// `intervalMs` — minimum ms between consecutive pair fetches. Each
// pair's fetch is followed by sleep enough to keep at least this much
// elapsed since the pair STARTED. If the fetch overran (e.g. behind a
// cooldown), the wait goes negative and we proceed immediately —
// pacing slack absorbs the slip. Set to 0 to disable comparator-side
// spacing (relies on the worker pool / per-worker interval to throttle).
export async function runOneSweep(
  intervalMs = 0,
): Promise<{ checked: number; updated: number; errors: number }> {
  const pairs = await eligibleRoutes();
  let updated = 0;
  let errors = 0;
  const routesNeedingRecompute = new Set<string>();
  for (const { routeId, lineId } of pairs) {
    for (const direction of [0, 1] as const) {
      const pairStartedAt = Date.now();
      try {
        const changed = await checkOnePolyline(routeId, lineId, direction);
        if (changed) {
          routesNeedingRecompute.add(routeId);
          updated++;
        }
      } catch (err) {
        errors++;
        log.warn('polyline check unexpected error', { routeId, direction, err: String(err) });
      }
      if (intervalMs > 0) {
        const wait = (pairStartedAt + intervalMs) - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
    }
  }
  for (const routeId of routesNeedingRecompute) {
    try {
      await recomputeIsDeviated(routeId);
    } catch (err) {
      errors++;
      log.warn('is_deviated recompute failed', { routeId, err: String(err) });
    }
  }
  return { checked: pairs.length * 2, updated, errors };
}

let sweeping = false;

async function sweepOnce(why: string): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  const t0 = Date.now();
  try {
    const stats = await runOneSweep(config.polylineSweepIntervalMs);
    log.info('polyline sweep complete', { why, ...stats, ms: Date.now() - t0 });
    // The stop lists just swept are the map's stops.
    await rebuildStopCatalogQuietly();
  } catch (err) {
    log.error('polyline sweep crashed', { why, err: String(err) });
  } finally {
    sweeping = false;
  }
}

// When most stored lists were last fetched (the median: a few lines
// info.stb keeps failing for stay old, and the lines riders open are
// newer), or null when there are none.
async function typicalFetch(): Promise<Date | null> {
  const r = await db.execute<{ median: Date | string | null; n: number }>(
    sql`SELECT percentile_disc(0.5) WITHIN GROUP (ORDER BY fetched_at) AS median, count(*)::int AS n FROM route_polyline`,
  );
  const row = r.rows[0];
  return row && row.n > 0 && row.median ? new Date(row.median) : null;
}

export function startPolylineSync(): void {
  if (!config.polylineSweepEnabled) {
    log.info('polyline sync disabled (POLYLINE_SWEEP_ENABLED=false)');
    return;
  }
  if (!cron.validate(config.polylineSweepCron)) {
    log.error('invalid POLYLINE_SWEEP_CRON, nightly sweep not scheduled', { cron: config.polylineSweepCron });
  } else {
    cron.schedule(config.polylineSweepCron, () => { void sweepOnce('nightly'); }, { timezone: 'Europe/Bucharest' });
    log.info('polyline sweep scheduled', { cron: config.polylineSweepCron });
  }
  // A new server, or one that was off for over a day, catches up now;
  // a restart (a deploy) doesn't start a sweep of its own.
  void typicalFetch().then((at) => {
    if (!at || Date.now() - at.getTime() > 24 * 3_600_000) void sweepOnce(at ? 'stale at start-up' : 'first');
  }).catch((err) => log.warn('polyline age check failed', { err: String(err) }));
}

/* ------------------------ stale-while-refresh read path ---------------------- */

// User-facing read of info.stb polyline pairs. When the DB cache is
// fresh (both directions within `infoStbPolylineStaleAfterMs`), serves
// it immediately. When stale with both directions stored, serves it
// immediately too and refreshes it behind the reply (refreshBehind).
// When cold, or with a direction missing, blocks on a single-flight
// refresh — concurrent readers for the same route share one upstream
// fetch and resolve together when the UPSERT commits.
//
// Failure-backoff (60 s default) prevents hammering a broken upstream.
// On cold + unhealthy / cold + backoff, returns empty pair + degraded:true
// so the frontend can render the map without a route line gracefully.
// With a direction missing + unhealthy / backoff, returns what is
// stored + degraded:true.
//
// The sweep loop and this on-demand path share the same UPSERT path —
// the inflight Map prevents redundant fetches when both want the same
// route at the same time.

export type PolylinePair = {
  tour: LatLon[];
  retour: LatLon[];
  degraded: boolean;
};

const sfPolyline = makeSingleFlight<{ tour: LatLon[]; retour: LatLon[] }>({
  failureBackoffMs: 60_000,
});

async function readCachedPair(routeId: string): Promise<{
  tour: LatLon[];
  retour: LatLon[];
  fetchedAt: Date;
} | null> {
  const rows = await db
    .select({
      direction: routePolyline.direction,
      polyline: routePolyline.polyline,
      fetchedAt: routePolyline.fetchedAt,
    })
    .from(routePolyline)
    .where(eq(routePolyline.routeId, routeId));
  if (rows.length === 0) return null;
  let tour: LatLon[] = [];
  let retour: LatLon[] = [];
  let oldest = Infinity;
  for (const r of rows) {
    const poly = (r.polyline as LatLon[]) ?? [];
    if (r.direction === 0) tour = poly;
    else if (r.direction === 1) retour = poly;
    const t = new Date(r.fetchedAt).getTime();
    if (t < oldest) oldest = t;
  }
  return { tour, retour, fetchedAt: new Date(oldest) };
}

// One direction of the stored info.stb polyline, read without refreshing
// it: arrivals must not wait on the upstream, and the sweep keeps these
// rows current. Even a stale one beats the GTFS shape for placing live
// vehicles, because GTFS doesn't know about a line's current deviation
// (tram 1 rerouted via Piata Eroii Revolutiei passed 1.9 km from its
// GTFS shape, so none of its trams was ever listed at those stops).
// Memoised for a minute since every arrivals poll asks for each line.
const POLYLINE_MEMO_MS = 60_000;
const polylineMemo = new Map<string, { at: number; value: LatLon[] | null }>();

export async function getCachedPolyline(routeId: string, direction: 0 | 1): Promise<LatLon[] | null> {
  const key = `${routeId}:${direction}`;
  const hit = polylineMemo.get(key);
  if (hit && Date.now() - hit.at < POLYLINE_MEMO_MS) return hit.value;
  const pair = await readCachedPair(routeId);
  const poly = pair ? (direction === 0 ? pair.tour : pair.retour) : [];
  const value = poly.length >= 2 ? poly : null;
  polylineMemo.set(key, { at: Date.now(), value });
  return value;
}

// Fetches both directions from info.stb and stores them, single-flighted
// per route.
function refreshPair(routeId: string, lineId: number) {
  const key = `polyline:${routeId}`;
  return sfPolyline.run(key, async () => {
    upstreamHealth.assertHealthy('info_stb');
    // Parallel both directions; each grabs a worker slot.
    const [dirA, dirB] = await Promise.all([
      fetchAndPersistOneDirection(routeId, lineId, 0),
      fetchAndPersistOneDirection(routeId, lineId, 1),
    ]);
    if (dirA.changed || dirB.changed) {
      await recomputeIsDeviated(routeId).catch((err) =>
        log.warn('is_deviated recompute failed', { routeId, err: String(err) }),
      );
    }
    // If both directions returned empty (upstream sick on every retry),
    // throw so single-flight records a failure and future calls within
    // the cooldown short-circuit.
    if (dirA.polyline.length === 0 && dirB.polyline.length === 0) {
      throw new Error('all directions failed to fetch');
    }
    return { tour: dirA.polyline, retour: dirB.polyline };
  });
}

// Stale pairs are refreshed after they have been served, one route at a
// time. Opening a busy stop asks for all its lines' shapes at once, and
// refreshing them all together, both directions each, set off info.stb's
// 412 throttle and held the stop's live times up behind it.
const refreshingBehind = new Set<string>();
let behindChain: Promise<unknown> = Promise.resolve();
function refreshBehind(routeId: string, lineId: number): void {
  if (refreshingBehind.has(routeId)) return;
  refreshingBehind.add(routeId);
  behindChain = behindChain
    .then(() => refreshPair(routeId, lineId))
    .catch((err) => log.warn('polyline refresh failed', { routeId, lineId, err: String(err) }))
    .finally(() => refreshingBehind.delete(routeId));
}

export async function getOrFetchPolyline(
  routeId: string,
  lineId: number,
): Promise<PolylinePair> {
  const cutoff = Date.now() - config.infoStbPolylineStaleAfterMs;
  const cached = await readCachedPair(routeId);
  if (cached && cached.fetchedAt.getTime() >= cutoff) {
    return { tour: cached.tour, retour: cached.retour, degraded: false };
  }
  // Stale but whole: served as it is (routes change over weeks, not
  // minutes) while the refresh runs behind it. Blocking here made every
  // stale line wait on info.stb before the map could draw it.
  if (cached && cached.tour.length > 0 && cached.retour.length > 0) {
    refreshBehind(routeId, lineId);
    return { tour: cached.tour, retour: cached.retour, degraded: false };
  }

  const sfResult = await refreshPair(routeId, lineId).catch((err) => {
    log.warn('polyline refresh failed', { routeId, lineId, err: String(err) });
    return null;
  });

  if (sfResult && sfResult.skipped === false) {
    // A direction whose fetch failed comes back empty (info.stb throttles
    // when a busy stop asks for twenty-odd lines at once). Hand out the
    // stored line for it rather than none: an empty direction left the
    // map with no approach path for every vehicle travelling that way.
    const { tour, retour } = sfResult.result;
    return {
      tour: tour.length > 0 ? tour : cached?.tour ?? [],
      retour: retour.length > 0 ? retour : cached?.retour ?? [],
      degraded: tour.length === 0 || retour.length === 0,
    };
  }
  // Skipped (cooldown) or threw. Serve cache if any, else empty.
  if (cached) {
    return { tour: cached.tour, retour: cached.retour, degraded: true };
  }
  return { tour: [], retour: [], degraded: true };
}

/* ----------------------------- stops read path ---------------------------- */
//
// DB-first / block-on-stale / single-flight (the polyline path above
// serves stale pairs at once instead). Shares the polyline's refresh function — one upstream
// call populates both tables — so a stops-driven refresh also keeps
// the polyline fresh as a side effect.

export type StopsPair = {
  tour: LineDirectionStop[];
  retour: LineDirectionStop[];
  degraded: boolean;
};

const sfStops = makeSingleFlight<{ tour: LineDirectionStop[]; retour: LineDirectionStop[] }>({
  failureBackoffMs: 60_000,
});

async function readCachedStopsPair(routeId: string): Promise<{
  tour: LineDirectionStop[];
  retour: LineDirectionStop[];
  fetchedAt: Date;
} | null> {
  const rows = await db
    .select({
      direction: routeStops.direction,
      stops: routeStops.stops,
      fetchedAt: routeStops.fetchedAt,
    })
    .from(routeStops)
    .where(eq(routeStops.routeId, routeId));
  if (rows.length === 0) return null;
  let tour: LineDirectionStop[] = [];
  let retour: LineDirectionStop[] = [];
  let oldest = Infinity;
  for (const r of rows) {
    const list = (r.stops as LineDirectionStop[]) ?? [];
    if (r.direction === 0) tour = list;
    else if (r.direction === 1) retour = list;
    const t = new Date(r.fetchedAt).getTime();
    if (t < oldest) oldest = t;
  }
  return { tour, retour, fetchedAt: new Date(oldest) };
}

export async function getOrFetchStops(
  routeId: string,
  lineId: number,
): Promise<StopsPair> {
  const cutoff = Date.now() - config.infoStbStopsStaleAfterMs;
  const cached = await readCachedStopsPair(routeId);
  if (cached && cached.fetchedAt.getTime() >= cutoff) {
    return { tour: cached.tour, retour: cached.retour, degraded: false };
  }

  const key = `stops:${routeId}`;
  const sfResult = await sfStops.run(key, async () => {
    upstreamHealth.assertHealthy('info_stb');
    // fetchAndPersistOneDirection already writes both tables, so this
    // refresh path doubles as the polyline refresh — no separate
    // upstream call.
    const got = await Promise.all([
      fetchAndPersistOneDirection(routeId, lineId, 0),
      fetchAndPersistOneDirection(routeId, lineId, 1),
    ]);
    // Neither direction came back: a failure, so the pause after one
    // starts, even though the stored (stale) stops are still there.
    if (got.every((g) => g.polyline.length === 0)) throw new Error('all directions failed to fetch stops');
    const fresh = await readCachedStopsPair(routeId);
    if (!fresh || (fresh.tour.length === 0 && fresh.retour.length === 0)) {
      throw new Error('all directions failed to fetch stops');
    }
    return { tour: fresh.tour, retour: fresh.retour };
  }).catch((err) => {
    log.warn('stops refresh failed', { routeId, lineId, err: String(err) });
    return null;
  });

  if (sfResult && sfResult.skipped === false) {
    // As for polylines: a direction that failed to refresh keeps its
    // stored stops instead of coming back empty.
    const { tour, retour } = sfResult.result;
    return {
      tour: tour.length > 0 ? tour : cached?.tour ?? [],
      retour: retour.length > 0 ? retour : cached?.retour ?? [],
      degraded: tour.length === 0 || retour.length === 0,
    };
  }
  if (cached) {
    return { tour: cached.tour, retour: cached.retour, degraded: true };
  }
  return { tour: [], retour: [], degraded: true };
}

