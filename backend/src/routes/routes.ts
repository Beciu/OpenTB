// Route endpoints. `:routeId` is the GTFS route_id; info.stb.ro internal
// ids are an implementation detail and never appear in URLs.

import { stepFreeField } from '../services/stepFree.js';
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import {
  ensureGtfs,
  getDirectionShapesForRoute,
  getShape,
  getStopsByShapeId,
  getStop,
  getChildPlatformStopIds,
} from '../services/gtfs.js';
import { getTimetable, localMidnightUnixForYmd, todayLocalYmd } from '../services/istbTimetableSync.js';
import { gtfsStandIns } from '../services/stopCatalog.js';
import { fillGridGaps } from '../services/stbGtfsMerge.js';
import { getGtfsScheduleTimes } from '../services/gtfsArrivals.js';
import { db } from '../db/client.js';
import { routes as routesTable, routePolyline as routePolylineTable } from '../db/schema.js';
import {
  fetchVehicles,
  lastGoodVehicles,
  type LineDirectionStop,
  type Vehicle as StbVehicle,
} from '../services/stbInfo.js';
import { getOrFetchPolyline, getOrFetchStops } from '../services/polylineSync.js';
import * as upstreamHealth from '../services/upstreamHealth.js';
import {
  fetchDataset,
  fetchBusData,
  indexDatasetByThId,
  getOnBoard,
  getPlate,
  isVehicleFresh,
  type MobiBusVehicle,
  type MobiDatasetEntry,
} from '../services/mobi.js';
import {
  classifyRouteType,
  capabilitiesFor,
  getPolicy,
  type VehicleClass,
} from '../services/dataPolicy.js';
import { alertAliasesByRouteId, groupOfRoute, routeGroup } from '../services/routeOverrides.js';
import {
  lookupVehicle,
  resolveAc,
  resolvePassengerSensor,
  type AcStatus,
  type EquipmentStatus,
} from '../services/vehicles.js';
import { registryPlate } from '../services/fleetRegistry.js';
import { infoStbListsNone, isNightLine, mobiBackupVehicles } from '../services/mobiBackup.js';
import type { DeviationState } from '../services/alertClassifier.js';
import { config } from '../config.js';
import { log } from '../log.js';

export const routesRouter = new Hono();

/* ---------------------------- helpers --------------------------------------- */

type RouteRow = typeof routesTable.$inferSelect;

async function getRoute(routeId: string): Promise<RouteRow | null> {
  const rows = await db.select().from(routesTable).where(eq(routesTable.routeId, routeId)).limit(1);
  return rows[0] ?? null;
}

// Cached at module scope — the splits config is static so this map never
// changes within a process.
const ALERT_ALIASES = alertAliasesByRouteId();

/* ----------------------- Geometry deviation aggregation -------------------- */

// Per-route info derived from the polyline comparator's state. The
// stored `isDeviated` boolean is gated by freshness: when the most
// recent polyline fetch is older than the staleness window the verdict
// is treated as unreliable and reported as null, so callers see the
// alert classifier verdict instead of a stale geometry call.
type PolylineInfo = { isDeviated: boolean | null };
const NO_POLYLINE: PolylineInfo = { isDeviated: null };

async function getEffectivePolylineByRoute(): Promise<Map<string, PolylineInfo>> {
  const cutoff = new Date(Date.now() - config.infoStbPolylineStaleAfterMs);
  const rows = await db
    .select({
      routeId: routesTable.routeId,
      isDeviated: routesTable.isDeviated,
      mostRecentFetch: sql<Date | null>`MAX(${routePolylineTable.fetchedAt})`,
    })
    .from(routesTable)
    .leftJoin(routePolylineTable, eq(routePolylineTable.routeId, routesTable.routeId))
    .groupBy(routesTable.routeId, routesTable.isDeviated);

  const out = new Map<string, PolylineInfo>();
  for (const row of rows) {
    if (row.mostRecentFetch == null) {
      out.set(row.routeId, NO_POLYLINE);
      continue;
    }
    const fresh = new Date(row.mostRecentFetch) >= cutoff;
    out.set(row.routeId, { isDeviated: fresh ? row.isDeviated : null });
  }
  return out;
}

async function getEffectivePolylineFor(routeId: string): Promise<PolylineInfo> {
  const r = await db
    .select({
      isDeviated: routesTable.isDeviated,
      mostRecentFetch: sql<Date | null>`MAX(${routePolylineTable.fetchedAt})`,
    })
    .from(routesTable)
    .leftJoin(routePolylineTable, eq(routePolylineTable.routeId, routesTable.routeId))
    .where(eq(routesTable.routeId, routeId))
    .groupBy(routesTable.routeId, routesTable.isDeviated)
    .limit(1);
  const row = r[0];
  if (!row || row.mostRecentFetch == null) return NO_POLYLINE;
  const cutoff = new Date(Date.now() - config.infoStbPolylineStaleAfterMs);
  const fresh = new Date(row.mostRecentFetch) >= cutoff;
  return { isDeviated: fresh ? row.isDeviated : null };
}

/* ------------------------ Combined deviation_status ----------------------- */

// Five-state verdict consumed by the frontend tag. Geometry is
// authoritative when present; alert classifier fills in for routes
// whose polyline hasn't been verified yet or has gone stale.
type DeviationStatus =
  | 'confirmed_deviated'
  | 'likely_deviated'
  | 'confirmed_normal'
  | 'likely_normal'
  | 'unknown';

function deriveDeviationStatus(
  alertState: DeviationState,
  effectiveDeviated: boolean | null,
): DeviationStatus {
  // Geometry overrides.
  if (effectiveDeviated === true) return 'confirmed_deviated';
  if (effectiveDeviated === false) return 'confirmed_normal';
  // Geometry unavailable — fall back to alert state.
  if (alertState === 'likely') return 'likely_deviated';
  if (alertState === 'unlikely') return 'likely_normal';
  return 'unknown';
}

function routeShape(
  r: RouteRow,
  alertState: DeviationState,
  effectiveDeviated: boolean | null,
) {
  const cls = classifyRouteType(r.routeType);
  const caps = capabilitiesFor(cls);
  const status = deriveDeviationStatus(alertState, effectiveDeviated);
  return {
    route_id: r.routeId,
    route_short_name: r.routeShortName,
    route_long_name: r.routeLongName,
    route_color: r.routeColor,
    route_type: r.routeType,
    class: cls,
    operator: r.operator ?? null,
    // Additional `route_short_name` values that an STB alert might use
    // when referring to this route. Currently populated for split
    // branches (e.g. M5 → … alerts often appear tagged just "M5"); empty
    // for non-split routes. Frontend uses this to widen its alert filter.
    alert_aliases: ALERT_ALIASES.get(r.routeId) ?? [],
    capabilities: caps,
    // Combined verdict: geometry (authoritative) merged with the alert
    // classifier (fallback when geometry is unknown/stale). See
    // deriveDeviationStatus above.
    deviation_status: status,
    // Set on the branches of a split line (M5): the app shows them as
    // this one line. null for every other route.
    group: groupOfRoute(r.routeId),
  };
}

/* ------------------------------- /api/routes ------------------------------ */

// Optional filters:
//   ?class=bus,tram,...   — keep only routes of these classes
//   ?operator=stbsa,metrorex — keep only routes from these operators
// Filters combine with AND. No filter returns the full catalog.
routesRouter.get('/routes', async (c) => {
  await ensureGtfs();
  const classFilter = parseClassQuery(c.req.query('class'));
  const operatorFilter = parseOperatorQuery(c.req.query('operator'));
  if (classFilter === 'invalid' || operatorFilter === 'invalid') {
    return c.json({ error: 'INVALID_FILTER' }, 400);
  }
  const [all, polyByRoute] = await Promise.all([
    db.select().from(routesTable),
    getEffectivePolylineByRoute(),
  ]);
  const out = [];
  for (const r of all) {
    const cls = classifyRouteType(r.routeType);
    if (classFilter && !classFilter.includes(cls)) continue;
    if (operatorFilter && (r.operator == null || !operatorFilter.includes(r.operator))) continue;
    out.push(routeShape(
      r,
      r.alertDeviationState,
      (polyByRoute.get(r.routeId) ?? NO_POLYLINE).isDeviated,
    ));
  }
  return c.json(out);
});

const VALID_CLASSES_R: VehicleClass[] = ['tram', 'trolleybus', 'bus', 'metro', 'rail', 'unknown'];
function parseClassQuery(q: string | undefined): VehicleClass[] | null | 'invalid' {
  if (!q) return null;
  const parts = q.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return 'invalid';
  for (const p of parts) {
    if (!VALID_CLASSES_R.includes(p as VehicleClass)) return 'invalid';
  }
  return parts as VehicleClass[];
}

function parseOperatorQuery(q: string | undefined): string[] | null | 'invalid' {
  if (!q) return null;
  const parts = q.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return 'invalid';
  // Operators are lowercase short tags ("stbsa", "metrorex", etc.).
  // Allow alphanumerics + dashes only — anything else is suspect input.
  for (const p of parts) {
    if (!/^[a-z0-9-]+$/.test(p)) return 'invalid';
  }
  return parts;
}

// Worst first: a group shows its most troubled branch.
const STATUS_RANK: DeviationStatus[] = [
  'confirmed_deviated', 'likely_deviated', 'unknown', 'likely_normal', 'confirmed_normal',
];

routesRouter.get('/routes/:routeId', async (c) => {
  await ensureGtfs();
  const id = c.req.param('routeId');
  // A split line's group id ("M5"): one route made of its branches, so
  // the line page can show the whole line. Shape, stops and vehicles
  // stay per branch (the app fetches them from `group.members`).
  const group = routeGroup(id);
  if (group) {
    const members: ReturnType<typeof routeShape>[] = [];
    for (const m of group.members ?? []) {
      const row = await getRoute(m.route_id);
      if (!row) continue;
      const poly = await getEffectivePolylineFor(row.routeId);
      members.push(routeShape(row, row.alertDeviationState, poly.isDeviated));
    }
    if (members.length === 0) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);
    const worst = STATUS_RANK.find((st) => members.some((m) => m.deviation_status === st)) ?? 'unknown';
    return c.json({
      ...members[0],
      route_id: group.id,
      route_short_name: group.name,
      route_long_name: `${group.hub} - ${(group.members ?? []).map((m) => m.terminus).join(' / ')}`,
      alert_aliases: [...new Set(members.flatMap((m) => [m.route_short_name, ...m.alert_aliases]))],
      deviation_status: worst,
      group,
    });
  }
  const r = await getRoute(id);
  if (!r) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);
  const poly = await getEffectivePolylineFor(r.routeId);
  return c.json(routeShape(r, r.alertDeviationState, poly.isDeviated));
});

/* ------------------------- /api/routes/:id/shape -------------------------- */

// Fetches per-direction polylines from GTFS. Used as the canonical
// fallback when info.stb is unavailable / unmapped / not requested.
async function gtfsShapeFor(routeId: string): Promise<{
  tour: [number, number][];
  retour: [number, number][];
}> {
  const dirs = await getDirectionShapesForRoute(routeId);
  const [tour, retour] = await Promise.all([
    dirs.tour ? getShape(dirs.tour) : Promise.resolve([]),
    dirs.retour ? getShape(dirs.retour) : Promise.resolve([]),
  ]);
  return { tour: tour as [number, number][], retour: retour as [number, number][] };
}

routesRouter.get('/routes/:routeId/shape', async (c) => {
  await ensureGtfs();
  const routeId = c.req.param('routeId');
  const route = await getRoute(routeId);
  if (!route) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);

  const lineId = route.infoStbLineId;
  const poly = await getEffectivePolylineFor(routeId);
  const status = deriveDeviationStatus(route.alertDeviationState, poly.isDeviated);

  // Mode-B (no info.stb mapping) → GTFS shape.
  if (lineId == null) {
    return c.json({
      ...(await gtfsShapeFor(routeId)),
      source: 'gtfs' as const,
      deviation_status: status,
    });
  }

  // Mode-A → info.stb polyline from the DB cache. Fresh or stale, it
  // returns immediately (stale is refreshed behind the reply); cold
  // blocks on a single-flight refresh. Cold + sick serves empty +
  // degraded:true. No GTFS fallback.
  const result = await getOrFetchPolyline(routeId, lineId);
  return c.json({
    tour: result.tour,
    retour: result.retour,
    source: 'info_stb' as const,
    degraded: result.degraded,
    deviation_status: status,
  });
});

/* ------------------------- /api/routes/:id/stops -------------------------- */

type StopMin = {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
};

// GTFS stops via the route's tour/retour shape. Returns either a single
// list (when caller asked for one direction) or a {tour, retour} object.
async function gtfsStopsFor(
  routeId: string,
  dirIdx: 0 | 1 | null,
): Promise<StopMin[] | { tour: StopMin[]; retour: StopMin[] }> {
  const dirs = await getDirectionShapesForRoute(routeId);
  if (dirIdx === 0 || dirIdx === 1) {
    const shapeId = dirIdx === 0 ? dirs.tour : dirs.retour;
    if (!shapeId) return [];
    return getStopsByShapeId(shapeId);
  }
  const [tour, retour] = await Promise.all([
    dirs.tour ? getStopsByShapeId(dirs.tour) : Promise.resolve([] as StopMin[]),
    dirs.retour ? getStopsByShapeId(dirs.retour) : Promise.resolve([] as StopMin[]),
  ]);
  return { tour, retour };
}

// Fetches info.stb's per-direction stops via the DB-backed cache.
// Mirrors getOrFetchPolyline: serves the cached pair when fresh, runs
// a single-flight refresh otherwise, serves stale on upstream failure.
// Surface only — metro/rail dispatch through gtfsStopsFor directly.
async function infoStbStopsFor(
  routeId: string,
  lineId: number,
  dirIdx: 0 | 1 | null,
): Promise<LineDirectionStop[] | { tour: LineDirectionStop[]; retour: LineDirectionStop[] }> {
  const pair = await getOrFetchStops(routeId, lineId);
  if (dirIdx === 0) return pair.tour;
  if (dirIdx === 1) return pair.retour;
  return { tour: pair.tour, retour: pair.retour };
}

// Wrap the stops payload (either a flat list for ?dir=N or a
// {tour,retour} pair) with a `source` field so callers know whether
// they got info.stb or GTFS data without inspecting stop_id formats.
type StopsBody =
  | { source: 'gtfs' | 'info_stb'; stops: StopMin[] | LineDirectionStop[] }
  | { source: 'gtfs' | 'info_stb'; tour: StopMin[] | LineDirectionStop[]; retour: StopMin[] | LineDirectionStop[] };

function wrapStops(
  payload: StopMin[] | { tour: StopMin[]; retour: StopMin[] } | LineDirectionStop[] | { tour: LineDirectionStop[]; retour: LineDirectionStop[] },
  source: 'gtfs' | 'info_stb',
): StopsBody {
  if (Array.isArray(payload)) return { source, stops: payload };
  return { source, ...payload };
}

routesRouter.get('/routes/:routeId/stops', async (c) => {
  await ensureGtfs();
  const routeId = c.req.param('routeId');
  const dirQ = c.req.query('dir');
  const dirIdx: 0 | 1 | null = dirQ === '0' ? 0 : dirQ === '1' ? 1 : null;
  const route = await getRoute(routeId);
  if (!route) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);

  const lineId = route.infoStbLineId;

  // Mode-B (no info.stb mapping) → GTFS stops.
  if (lineId == null) {
    return c.json(wrapStops(await gtfsStopsFor(routeId, dirIdx), 'gtfs'));
  }

  // Mode-A → info.stb stops. Falls through stbInfo's 24h in-memory cache;
  // on outage with a cold cache, returns empty. No GTFS fallback.
  try {
    const stb = await infoStbStopsFor(routeId, lineId, dirIdx);
    return c.json(wrapStops(stb, 'info_stb'));
  } catch (err) {
    log.warn('info.stb stops fetch failed', { routeId, err: String(err) });
    const empty = dirIdx === null
      ? { tour: [] as LineDirectionStop[], retour: [] as LineDirectionStop[] }
      : ([] as LineDirectionStop[]);
    return c.json(wrapStops(empty, 'info_stb'));
  }
});

/* ----------------------- /api/routes/:id/vehicles ------------------------- */

type EnrichedVehicle = {
  // info.stb.ro internal id — opaque, stable across polls.
  id: number;
  // Fleet # / registration label as it appears on the vehicle.
  fleet: string;
  lat: number;
  lon: number;
  direction: 0 | 1;
  // Resolved per our DB CSVs ("V3A-93", "M-Benz Citaro EURO 4", "Unknown").
  model: string;
  // Canonical class — for the icon.
  class: VehicleClass;
  // Whether this vehicle's class carries a passenger-count sensor at
  // fleet level. equipped → expect on_board to usually be set;
  // not_equipped → no sensor, on_board will always be null;
  // unknown → can't tell (e.g. unknown model).
  passenger_sensor: EquipmentStatus;
  // Live passenger count from the mo-bi sensor network. null means
  // "no data for this vehicle right now" — which can be either
  // "sensor present but no recent reading" or "sensor not present at
  // all"; check `passenger_sensor` to disambiguate.
  on_board: number | null;
  // Five-state AC verdict — see vehicles.ts AcStatus comment.
  ac: AcStatus;
  // Registration plate: mo-bi's, else the one on record (fleetRegistry).
  plate?: string;
  // Step-free (low floor or ramp), as info.stb has told it for this
  // fleet number at the stops (stepFree); absent while not known. Kept
  // for mo-bi's vehicles too, which carry no such data.
  step_free?: boolean;
};

const plateOf = (ds: MobiDatasetEntry | undefined, fleet: string): { plate?: string } => {
  const plate = getPlate(ds) ?? registryPlate(fleet);
  return plate ? { plate } : {};
};

// Whether the vehicles are live: `ok`; `stale` — info.stb isn't
// answering (it dropped every connection for a few minutes on
// 2026-10-20), so some or all of them are the last ones it sent, as of
// `asOf` (null when a direction has none at all); `unavailable` —
// nothing from info.stb lately. The line page said "0 vehicles" and
// looked real. `backup`: info.stb isn't sending them, so they come from
// mo-bi (services/mobiBackup), live.
type LiveStatus = 'ok' | 'stale' | 'unavailable' | 'backup';
type VehiclesResult = { vehicles: EnrichedVehicle[] | null; live: LiveStatus; asOf: number | null; source?: 'mobi' };
// A list older than this is no longer live (info.stb's own cache is
// 10 s); up to VEHICLES_SHOWN_OLD_MS old it is still shown, marked.
const VEHICLES_FRESH_MS = 30_000;
const VEHICLES_SHOWN_OLD_MS = 5 * 60_000;
// The longest a line's vehicles wait for info.stb (it answers in well
// under a second when it is up).
const VEHICLES_WAIT_MS = 6_000;

// Heavy-lifting: fetch raw vehicles for all (stb_id × direction) pairs
// belonging to this route, enrich with model + AC + on_board, and
// return the flat list. Returns `null` when the route's class makes
// live vehicles impossible (metro/rail/unknown) — callers should
// surface a "live unavailable" payload in that case.
//
// Source dispatch:
//   - mode-A (info_stb mapping present) → info.stb /vehicles
//   - mode-B (no mapping, surface class)  → mo-bi /busData, filtered
//     to the route (see mobiVehiclesFor). Mode-A routes don't take this
//     path, so we never accidentally pull info.stb-served vehicles via
//     the mo-bi pool.
async function enrichedVehiclesFor(
  route: RouteRow,
  dirs: Array<0 | 1>,
): Promise<VehiclesResult> {
  const cls = classifyRouteType(route.routeType);
  const policy = getPolicy(cls);
  if (policy.liveVehicles === 'none') return { vehicles: null, live: 'ok', asOf: null };

  // mo-bi dataset for passenger-count enrichment. Used regardless of
  // which side serves the vehicle positions.
  let datasetByThId: Map<string, MobiDatasetEntry> = new Map();
  if (policy.passengerCounts === 'mobi') {
    try {
      const ds = await fetchDataset();
      datasetByThId = indexDatasetByThId(ds);
    } catch (err) {
      log.warn('mo-bi dataset failed (vehicles unenriched)', { err: String(err) });
    }
  }

  const lineId = route.infoStbLineId;
  if (lineId == null) {
    // mo-bi serves its last known data by itself.
    return { vehicles: await mobiVehiclesFor(route, dirs, datasetByThId), live: 'ok', asOf: null };
  }

  // Mode-A: info.stb vehicles. Skip the fetch loop entirely when
  // info.stb is unhealthy — every call would burn a ~15s timeout
  // otherwise — and show the last list it sent, marked (`live`).
  // Route capability stays `live_vehicles: true` so the frontend keeps
  // the layer mounted and will repopulate when the upstream recovers.
  const rawVehicleResults: StbVehicle[][] = [];
  // One direction after the other (one throttle slot), but no waiting
  // past VEHICLES_WAIT_MS: info.stb not answering took ~20 s a direction,
  // past the app's own timeout, so the page never heard and kept "0
  // vehicles". The requests go on and fill the cache for the next poll.
  let fetched: Array<StbVehicle[] | null> = dirs.map(() => null);
  if (upstreamHealth.isHealthy('info_stb')) {
    const all = (async () => {
      const out: Array<StbVehicle[] | null> = [];
      for (const d of dirs) {
        out.push(await fetchVehicles(lineId, d).catch((err) => {
          log.warn('vehicles fetch failed', { routeId: route.routeId, lineId, dir: d, err: String(err) });
          return null;
        }));
      }
      return out;
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), VEHICLES_WAIT_MS); });
    fetched = (await Promise.race([all, late])) ?? fetched;
    clearTimeout(timer);
  }
  let missing = 0;
  let old = false;
  let asOf: number | null = null;
  // Directions with no fresh info.stb list: only these take mo-bi's.
  const gaps = new Set<number>();
  const rawDirs: number[] = [];
  // Directions shown from an old list, and since when.
  const oldAt = new Map<number, number>();
  for (const [i, d] of dirs.entries()) {
    let v = fetched[i];
    // fetchVehicles serves the last good list for a minute after a
    // failure as well: its age tells either way.
    const last = lastGoodVehicles(lineId, d);
    const age = last ? Date.now() - last.at : Infinity;
    if (v == null && last && age <= VEHICLES_SHOWN_OLD_MS) v = last.list;
    if (v == null) { missing++; gaps.add(d); continue; }
    if (last && age > VEHICLES_FRESH_MS) {
      old = true;
      gaps.add(d);
      asOf = asOf == null ? last.at : Math.min(asOf, last.at);
      oldAt.set(d, last.at);
    }
    // Copies: the cached list is served again on the next poll.
    rawVehicleResults.push(v.map((vv) => ({ ...vv, __dir: d })));
    rawDirs.push(d);
  }
  let live: LiveStatus = missing === dirs.length ? 'unavailable' : missing > 0 || old ? 'stale' : 'ok';
  if (missing > 0) asOf = null;
  // info.stb not sending them: mo-bi's live ones instead, for a line mo-bi
  // has (not all are). Otherwise the old list, marked, as before.
  let source: 'mobi' | undefined;
  // Also when info.stb answers but has listed none for a while.
  const listsNone = live === 'ok' && rawVehicleResults.every((l) => l.length === 0) && infoStbListsNone(lineId, dirs);
  if (live !== 'ok' || listsNone) {
    const shape = await getOrFetchPolyline(route.routeId, lineId).catch(() => null);
    const night = isNightLine(route.routeShortName);
    if (listsNone) for (const d of dirs) gaps.add(d);
    const backup = (shape ? await mobiBackupVehicles({ routeId: route.routeId, infoStbLineId: lineId, night, listsNone }, dirs, shape) : [])
      .filter((b) => gaps.has(b.dir));
    if (backup.length > 0) {
      // A direction info.stb still answers keeps its own list.
      const filled = new Set<number>(backup.map((b) => b.dir));
      for (let i = rawDirs.length - 1; i >= 0; i--) {
        if (filled.has(rawDirs[i])) { rawVehicleResults.splice(i, 1); rawDirs.splice(i, 1); }
      }
      // A bus info.stb lists in the other direction is not shown twice.
      const kept = new Set(rawVehicleResults.flat().map((v) => v.fleet));
      rawVehicleResults.push(backup.filter((b) => !kept.has(b.fleet))
        .map((b) => ({ id: b.id, lat: b.lat, lon: b.lon, fleet: b.fleet, type: '', __dir: b.dir })));
      live = 'backup';
      // A direction still shown from an old list keeps its time.
      const stillOld = rawDirs.filter((d) => oldAt.has(d)).map((d) => oldAt.get(d)!);
      asOf = stillOld.length ? Math.min(...stillOld) : null;
      source = 'mobi';
    }
  }

  const out: EnrichedVehicle[] = [];
  for (const list of rawVehicleResults) {
    for (const v of list) {
      const dir = ((v as unknown) as { __dir: 0 | 1 }).__dir;
      const fleetNum = parseInt(v.fleet, 10);
      const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
      const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
      const passenger_sensor = resolvePassengerSensor(info);
      const ds = datasetByThId.get(v.fleet);
      out.push({
        id: v.id,
        fleet: v.fleet,
        lat: v.lat,
        lon: v.lon,
        direction: dir,
        model: info.model,
        // A fleet number we have no data for (the regional operators'
        // buses) is still a vehicle of the line's kind.
        class: info.class === 'unknown' ? cls : info.class,
        passenger_sensor,
        on_board: getOnBoard(ds),
        ac,
        ...plateOf(ds, v.fleet),
        ...stepFreeField(v.fleet),
      });
    }
  }
  return { vehicles: out, live, asOf, source };
}

// mo-bi-sourced vehicles for mode-B routes. Filters citywide mo-bi
// busData down to the route, then to the requested directions, then to
// freshness via the same age cap used for info.stb positions.
//
// busData's `trip.routeId` is a GTFS route_id, matched against the
// route's own id only: ids missing from our GTFS (mo-bi's feed has some,
// e.g. "54") are not line numbers, and matching them by name put other
// lines' trams on line 54. Its `vehicle.id` is mo-bi's
// own vehicle id, not the fleet number: the fleet number (`th_id`) and the
// passenger count come from the dataset entry with the same id.
//
// `id` and `fleet` both derive from the fleet number, stable per vehicle,
// so it doubles as the render key. Vehicles with no known fleet number
// are skipped — they'd have no stable identifier.
async function mobiVehiclesFor(
  route: RouteRow,
  dirs: Array<0 | 1>,
  datasetByThId: Map<string, MobiDatasetEntry>,
): Promise<EnrichedVehicle[]> {
  let raw: MobiBusVehicle[];
  try {
    raw = await fetchBusData();
  } catch (err) {
    log.warn('mo-bi busData fetch failed', { routeId: route.routeId, err: String(err) });
    return [];
  }
  // mo-bi vehicle id → dataset entry (fleet number, passengers).
  const datasetById = new Map<string, MobiDatasetEntry>();
  try {
    for (const e of await fetchDataset()) {
      const id = e.vehicle?.vehicle?.id;
      if (id != null) datasetById.set(String(id), e);
    }
  } catch (err) {
    log.warn('mo-bi dataset failed (mo-bi vehicles need it for fleet numbers)', { err: String(err) });
  }

  const wantDirs = new Set<0 | 1>(dirs);
  const nowMs = Date.now();
  const maxAgeMs = config.vehiclePositionMaxAgeMs;

  const out: EnrichedVehicle[] = [];
  for (const entry of raw) {
    if (!isVehicleFresh(entry, nowMs, maxAgeMs)) continue;
    const inner = entry.vehicle;
    if (!inner) continue;
    if (String(inner.trip?.routeId ?? '') !== route.routeId) continue;

    const dirRaw = inner.trip?.directionId;
    const dir: 0 | 1 | null =
      dirRaw === 0 || dirRaw === '0' ? 0 :
      dirRaw === 1 || dirRaw === '1' ? 1 :
      null;
    if (dir == null || !wantDirs.has(dir)) continue;

    const pos = inner.position;
    if (!pos) continue;
    const known = inner.vehicle?.id != null ? datasetById.get(String(inner.vehicle.id)) : undefined;
    const thId = inner.vehicle?.th_id ?? known?.vehicle?.vehicle?.th_id;
    if (thId == null) continue;

    const fleet = String(thId);
    const fleetNum = parseInt(fleet, 10);
    const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
    const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
    const passenger_sensor = resolvePassengerSensor(info);
    const ds = known ?? datasetByThId.get(fleet);
    out.push({
      id: thId,
      fleet,
      lat: pos.latitude,
      lon: pos.longitude,
      direction: dir,
      model: info.model,
      class: info.class === 'unknown' ? classifyRouteType(route.routeType) : info.class,
      passenger_sensor,
      on_board: getOnBoard(ds),
      ac,
      ...plateOf(ds, fleet),
      ...stepFreeField(fleet),
    });
  }
  return out;
}

routesRouter.get('/routes/:routeId/vehicles', async (c) => {
  await ensureGtfs();
  const route = await getRoute(c.req.param('routeId'));
  if (!route) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);

  const dirParam = c.req.query('dir');
  const dirs: Array<0 | 1> = dirParam === '0' ? [0] : dirParam === '1' ? [1] : [0, 1];
  const { vehicles, live, asOf, source: backupSource } = await enrichedVehiclesFor(route, dirs);
  const poly = await getEffectivePolylineFor(route.routeId);
  // Disclosure of which upstream produced the vehicle list. Mode-A
  // routes (info.stb-mapped) source vehicles from info.stb; mode-B
  // routes (no mapping) fall back to mo-bi busData. null when vehicles
  // null — the class doesn't support live vehicles in the first place.
  const source: 'info_stb' | 'mobi' | null =
    vehicles == null ? null : backupSource ?? (route.infoStbLineId != null ? 'info_stb' : 'mobi');
  return c.json({
    route: routeShape(route, route.alertDeviationState, poly.isDeviated),
    source,
    vehicles,
    live,
    live_as_of: asOf == null ? null : new Date(asOf).toISOString(),
  });
});

/* -------------------- /api/routes/:id/full (combined) --------------------- */

// Single-shot view of a route: shape + stops (both directions) +
// vehicles (both directions). Convenient for the line-detail page,
// which would otherwise issue three sequential requests.
routesRouter.get('/routes/:routeId/full', async (c) => {
  await ensureGtfs();
  const routeId = c.req.param('routeId');
  const route = await getRoute(routeId);
  if (!route) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);

  const lineId = route.infoStbLineId;
  const poly = await getEffectivePolylineFor(routeId);
  const state = route.alertDeviationState;

  // Vehicles run on info.stb's vehicles endpoint and apply only to
  // mode-A routes — enrichedVehiclesFor returns null for routes that
  // can't have live vehicles. Fan out concurrently with shape/stops.
  const vehiclesPromise = enrichedVehiclesFor(route, [0, 1]).then((r) => r.vehicles);

  // Mode-B (no info.stb mapping) → GTFS shape + GTFS stops.
  if (lineId == null) {
    const [gtfsShape, gtfsStops, vehicles] = await Promise.all([
      gtfsShapeFor(routeId),
      gtfsStopsFor(routeId, null) as Promise<{ tour: StopMin[]; retour: StopMin[] }>,
      vehiclesPromise,
    ]);
    return c.json({
      route: routeShape(route, state, poly.isDeviated),
      source: 'gtfs' as const,
      shape: gtfsShape,
      stops: gtfsStops,
      vehicles,
    });
  }

  // Mode-A → info.stb shape (stale-while-refresh) + info.stb stops
  // Stops now come through the DB-backed cache, so a cold-cache call
  // when info.stb is unhealthy returns the stale-on-disk pair (if any)
  // rather than hanging on a 15 s timeout. The pre-call health gate
  // is no longer necessary — getOrFetchStops handles the degraded
  // path internally.
  const stopsPromise: Promise<{ tour: LineDirectionStop[]; retour: LineDirectionStop[] } | LineDirectionStop[]> =
    infoStbStopsFor(routeId, lineId, null).catch((err) => {
      log.warn('info.stb stops fetch failed', { routeId, err: String(err) });
      return { tour: [] as LineDirectionStop[], retour: [] as LineDirectionStop[] };
    });
  const [shape, stops, vehicles] = await Promise.all([
    getOrFetchPolyline(routeId, lineId),
    stopsPromise,
    vehiclesPromise,
  ]);

  return c.json({
    route: routeShape(route, state, poly.isDeviated),
    source: 'info_stb' as const,
    degraded: shape.degraded,
    shape: { tour: shape.tour, retour: shape.retour },
    stops,
    vehicles,
  });
});

/* ----------------------- /api/routes/:id/timetable ------------------------ */

// Today's departures of one line in one direction at one stop, by hour:
// the line page's timetable. info.stb's own timetable for its lines, at
// its own stops, read through the same daily cache the arrivals use (one
// request per line, stop and direction a day). GTFS when info.stb has
// none for it (at the same stop, or the GTFS stops that moved to it), and
// for the metro and the lines info.stb doesn't carry.
const HOUR_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', hour12: false,
});

routesRouter.get('/routes/:routeId/timetable', async (c) => {
  await ensureGtfs();
  const r = await getRoute(c.req.param('routeId'));
  if (!r) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);
  const stopParam = c.req.query('stop') ?? '';
  const dirQ = c.req.query('dir');
  if (!stopParam || (dirQ !== '0' && dirQ !== '1')) return c.json({ error: 'INVALID_QUERY' }, 400);
  const dir = dirQ === '0' ? 0 : 1;
  const cls = classifyRouteType(r.routeType);
  const date = todayLocalYmd();

  // Service-day order: hours as the line runs them, so a night past
  // midnight follows 23.
  let hours: Array<{ hour: number; minutes: number[] }> = [];
  let source: 'info_stb' | 'gtfs' = 'gtfs';
  let degraded = false;

  // An old GTFS id stands for the info.stb stop that replaced it.
  // An unknown stop is refused: its raw text would otherwise become a
  // single-flight key that never expires and an info.stb call.
  const stop = await getStop(stopParam);
  if (!stop) return c.json({ error: 'STOP_NOT_FOUND' }, 404);
  const stopId = stop.stop_id;
  const onInfoStb = r.infoStbLineId != null && getPolicy(cls).stopArrivals === 'info_stb';

  if (onInfoStb) {
    source = 'info_stb';
    const tt = await getTimetable(r.infoStbLineId!, stopId, dir);
    if (tt && tt.payload.hours.length > 0) {
      hours = tt.payload.hours
        .map((h) => ({
          hour: parseInt(h.hour, 10),
          minutes: [...new Set(h.minutes.map((m) => parseInt(m, 10)).filter((m) => m >= 0 && m < 60))].sort((a, b) => a - b),
        }))
        .filter((h) => Number.isFinite(h.hour) && h.minutes.length > 0);
      degraded = tt.degraded;
    }
  }
  // GTFS's timetable for today: 03:00 to 03:00, so tonight's run past
  // midnight is today's and last night's is not.
  const gtfsToday = async () => {
    const children = onInfoStb ? await gtfsStandIns(stop.stop_id) : await getChildPlatformStopIds(stop.stop_id);
    const dayStart = localMidnightUnixForYmd(date) + 3 * 3600;
    const times = new Set<number>();
    for (const id of children.length > 0 ? children : [stop.stop_id]) {
      for (const t of await getGtfsScheduleTimes(id, r.routeId, dir, dayStart, dayStart + 86_400 - 1)) times.add(t);
    }
    return [...times];
  };
  const hhmm = (t: number) => HOUR_FMT.format(new Date(t * 1000)).split(':').map((x) => parseInt(x, 10));
  if (hours.length > 0) {
    // A cut-off info.stb grid: GTFS fills the hours it lacks.
    const stand = (await gtfsToday()).map((t) => { const [hh, mm] = hhmm(t); return { t, minute: hh * 60 + mm }; });
    const gridMinutes = hours.flatMap((h) => h.minutes.map((m) => h.hour * 60 + m));
    for (const t of fillGridGaps(gridMinutes, stand)) {
      const [hh, mm] = hhmm(t);
      hours.push({ hour: hh, minutes: [mm] });
    }
  }
  if (hours.length === 0 && stop) {
    for (const t of (await gtfsToday()).sort((a, b) => a - b)) {
      const [hh, mm] = hhmm(t);
      const last = hours.at(-1);
      if (last && last.hour === hh) { if (!last.minutes.includes(mm)) last.minutes.push(mm); }
      else hours.push({ hour: hh, minutes: [mm] });
    }
    if (hours.length > 0) source = 'gtfs';
  }

  c.header('Cache-Control', 'public, max-age=300');
  return c.json({ route_id: r.routeId, stop_id: stopParam, direction: dir, date, source, degraded, hours: serviceOrder(hours) });
});

// One row per hour, in the order the line runs them: it starts after its
// longest pause, so a night line reads 23, 0, 1 … 5 and a day line 5 … 23.
function serviceOrder(hours: Array<{ hour: number; minutes: number[] }>) {
  const byHour = new Map<number, Set<number>>();
  for (const h of hours) {
    const set = byHour.get(h.hour) ?? new Set<number>();
    for (const m of h.minutes) set.add(m);
    byHour.set(h.hour, set);
  }
  const sorted = [...byHour.keys()].sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  let start = 0;
  let longest = -1;
  sorted.forEach((h, i) => {
    const next = sorted[(i + 1) % sorted.length];
    const gap = (next - h + 24) % 24 || 24;
    if (gap > longest) { longest = gap; start = (i + 1) % sorted.length; }
  });
  return [...sorted.slice(start), ...sorted.slice(0, start)]
    .map((hour) => ({ hour, minutes: [...byHour.get(hour)!].sort((a, b) => a - b) }));
}
