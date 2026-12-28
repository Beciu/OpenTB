// Per-line upcoming list for the stop-arrivals endpoint. Live entries
// (vehicles ranked by distance along the route; info.stb's ETAs paired
// nearest-first, and OpenTB's own estimate for the vehicles beyond
// info.stb's list, see etaEstimate) come first; schedule entries fill
// afterwards, filtered to arrive after the last live one, for trips with
// no vehicle on the road yet. Capped at MAX_PER_LINE.

import { stepFreeField } from './stepFree.js';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import { fetchVehicles, type Vehicle as StbVehicle } from './stbInfo.js';
import { getDirectionShapesForRoute, getShape } from './gtfs.js';
import { getTimetable, timetableTimesInWindow } from './istbTimetableSync.js';
import { getGtfsScheduleTimes } from './gtfsArrivals.js';
import { gtfsStandIns } from './stopCatalog.js';
import { getCachedPolyline } from './polylineSync.js';
import * as upstreamHealth from './upstreamHealth.js';
import {
  lookupVehicle,
  resolveAc,
  resolvePassengerSensor,
  type AcStatus,
  type EquipmentStatus,
} from './vehicles.js';
import { distanceAlongShape, haversine, type LatLon } from './geo.js';
import {
  type VehicleClass,
  classifyInfoStbType,
} from './dataPolicy.js';
import { getOnBoard, getPlate, stayAt, type MobiDatasetEntry } from './mobi.js';
import { registryPlate as knownPlate } from './fleetRegistry.js';
import * as leadTracker from './leadTracker.js';
import * as vehicleApproach from './vehicleApproach.js';
import * as etaEstimate from './etaEstimate.js';
import { log } from '../log.js';

export const MAX_PER_LINE = 12;

export type UpcomingEntry = {
  // Seconds from now, sourced from upstream (info.stb or mo-bi).
  // Null on live entries past the closest one — info.stb gives one
  // arriving_time per line, not per vehicle, and we don't fabricate.
  arriving_time: number | null;
  // Absolute unix seconds. Null whenever arriving_time is.
  arriving_unix: number | null;
  is_live: boolean;
  fleet?: string;
  model?: string;
  // Whether the vehicle's class carries the mo-bi passenger sensor.
  // Disambiguates `on_board === null`: equipped + null → sensor offline,
  // not_equipped → no sensor at all, unknown → can't tell.
  passenger_sensor?: EquipmentStatus;
  on_board?: number | null;
  ac?: AcStatus;
  // Live entries: where arriving_time came from. 'info_stb' = info.stb's
  // own ETA paired to this vehicle; 'estimate' = OpenTB's estimate for a
  // vehicle info.stb gave no ETA for (see etaEstimate).
  eta_source?: 'info_stb' | 'estimate';
  // Live entries: OpenTB's estimate for this vehicle made before this
  // poll's info.stb ETAs were learned, rounded like info.stb's. On
  // info.stb-timed vehicles it shows how well the estimate agrees.
  eta_model?: number;
  // Registration plate: mo-bi's dataset, else the one OpenTB has on
  // record for this fleet number (fleetRegistry, plateReports).
  plate?: string;
  // Live entries: the vehicle is step-free (low floor or ramp), as
  // info.stb has told it for this fleet number (stepFree); absent while
  // not known.
  step_free?: boolean;
  // Live entries: a vehicle still finishing the other direction, which
  // turns round where this one starts (see returningVehicles). Its time
  // is OpenTB's estimate and the soonest it can be here.
  returning?: true;
  // Schedule entries: no vehicle the live lists show can make this time
  // (see markUnseen).
  unseen?: true;
  // How far the vehicle still has to travel to the stop along the route,
  // in metres (0 = at the platform). Live entries with a position only.
  distance_m?: number;
  // Schedule entries carry the underlying trip identifier so a planner
  // can chain into /api/v1/trips/:tripId. Omitted on live entries
  // (info.stb doesn't expose a stable trip id we can resolve).
  trip_id?: string;
  // Schedule entries: fleet number of the vehicle waiting at the start of
  // the route for this trip (see markWaitingAtTerminus).
  waiting_fleet?: string;
  // Live entries with no time: the vehicle stands at the start of the
  // route, waiting out its layover (see markWaitingAtTerminus).
  waiting?: true;
  // Waiting entries at the stop the route starts from: the timetable's time
  // for the trip this vehicle makes, and seconds from now to it (below 0
  // when it is late to leave). Absent when not known.
  departing_time?: number;
  departing_unix?: number;
  // Vehicle position. Only present on live entries when the caller
  // requested positions via `?with_positions=true`. Schedule entries
  // never have these. Coordinate convention matches `Stop.stop_lat` /
  // `Stop.stop_lon`.
  lat?: number;
  lon?: number;
};

type LineCtx = {
  // info.stb.ro line id (numeric)
  infoStbId: number;
  // Class as classified from info.stb.ro's transport_type
  cls: VehicleClass;
  // 0 / 1 — direction the rider is travelling in
  direction: number;
  // Per-vehicle ETAs from info.stb /lines/v2/{lineId}/stops/{stopId},
  // ranked-order. [0] is the lead (also used by leadTracker for jump
  // detection). Empty/null when /lines/v2 didn't carry data.
  upstreamLiveEtas: number[] | null;
};

// Look up our route_id + operator from an info.stb.ro line id.
// Returns null when the mapping isn't established.
export async function getRouteByInfoStbId(
  infoStbId: number,
): Promise<{ routeId: string; operator: string | null } | null> {
  const rows = await db.execute<{ route_id: string; operator: string | null }>(sql`
    SELECT route_id, operator FROM ${routesTable}
    WHERE info_stb_line_id = ${infoStbId}
    LIMIT 1
  `);
  const r = rows.rows[0];
  return r ? { routeId: r.route_id, operator: r.operator } : null;
}

type UpcomingOptions = {
  wantsLive: boolean;
  wantsSchedule: boolean;
  datasetByThId?: Map<string, MobiDatasetEntry>;
  // Attach `lat` / `lon` to live entries so callers can render vehicles
  // on a map. Adds no upstream cost — coordinates are already in
  // scope (we use them to rank vehicles by distance-along-shape) and
  // were previously discarded after that ranking step.
  wantsPositions?: boolean;
} & (
  | { mode?: 'horizon'; horizonSeconds: number }
  | { mode: 'window'; fromUnix: number; toUnix: number }
);

async function lineShape(routeId: string, dir: 0 | 1): Promise<readonly LatLon[] | null> {
  const cached = await getCachedPolyline(routeId, dir);
  if (cached) return cached;
  const dirs = await getDirectionShapesForRoute(routeId);
  const shapeId = dir === 0 ? dirs.tour : dirs.retour;
  return shapeId ? await getShape(shapeId) : null;
}

// Lines info.stb does not list at a stop get only their timetable there
// (routes/stops). Most of them start at that stop, and info.stb lists them
// only as arriving: 627 at M Nicolae Teclu. The vehicles waiting to leave
// are still worth showing, so they are added the same way as on a live
// line (markWaitingAtTerminus). Returns the list with them in front.
export async function waitingAtStart(
  upcoming: UpcomingEntry[],
  stopPos: LatLon,
  ctx: Pick<LineCtx, 'infoStbId' | 'cls' | 'direction'>,
  routeId: string,
  options: Pick<UpcomingOptions, 'wantsPositions' | 'datasetByThId'>,
  past: number[] = [], // the timetable's latest times gone by (LOOK_BACK_S)
): Promise<UpcomingEntry[]> {
  if (!upstreamHealth.isHealthy('info_stb') || (ctx.direction !== 0 && ctx.direction !== 1)) return upcoming;
  const dir = ctx.direction as 0 | 1;
  const shape = await lineShape(routeId, dir);
  if (!shape || shape.length < 2) return upcoming;
  const vehicles = await fetchVehicles(ctx.infoStbId, dir).catch(() => null);
  if (!vehicles) return upcoming;
  const out = [...upcoming];
  await markWaitingAtTerminus(out, shape, vehicles, null, stopPos, { ...ctx, upstreamLiveEtas: null }, options, past);
  return out;
}

// info.stb's timetable at the last stop of a direction can be the departures
// again (627, M Nicolae Teclu: 20:40 and 21:00 where buses are due in at
// 20:42 and 21:04), which lists every trip twice. GTFS has the arrivals then.
export async function timesAtEnd(
  times: number[],
  stopPos: LatLon,
  stopId: string,
  infoStbId: number,
  dir: 0 | 1,
  routeId: string,
  fromUnix: number,
  toUnix: number,
): Promise<number[]> {
  const shape = await lineShape(routeId, dir);
  if (!shape?.length || haversine(shape[shape.length - 1], stopPos) > WAIT_AT_START_M) return times;
  const [mine, back] = await Promise.all([dir, 1 - dir].map((d) => getTimetable(infoStbId, stopId, d as 0 | 1, { staleOk: true })));
  if (!mine?.payload.hours.length || JSON.stringify(mine.payload.hours) !== JSON.stringify(back?.payload.hours)) return times;
  const own: number[] = [];
  for (const id of await gtfsStandIns(stopId)) own.push(...await getGtfsScheduleTimes(id, routeId, dir, fromUnix, toUnix));
  return own.length > 0 ? own : times;
}

// The same lines in the direction that ends at the stop: the vehicles coming
// in, timed by OpenTB's estimate (see atLineEnd), then the timetable after
// them. One that has pulled in is listed as waiting to leave instead, or it
// would read "now" for its whole layover, and its trip leaves the timetable
// if it is in early.
export async function comingInAtEnd(
  rows: UpcomingEntry[],
  stopPos: LatLon,
  stopId: string,
  ctx: Pick<LineCtx, 'infoStbId' | 'cls' | 'direction'>,
  routeId: string,
  options: UpcomingOptions,
  past: number[] = [],
): Promise<UpcomingEntry[]> {
  const dir = ctx.direction as 0 | 1;
  const shape = await lineShape(routeId, dir);
  if (!shape?.length || haversine(shape[shape.length - 1], stopPos) > WAIT_AT_START_M) return rows;
  for (const v of await fetchVehicles(ctx.infoStbId, dir).catch(() => [])) {
    const since = haversine([v.lat, v.lon], stopPos) <= WAIT_AT_START_M ? stayAt(String(v.id), stopPos)?.here : null;
    if (!since) continue;
    const off = (t: number | null) => Math.abs((t ?? 0) - since / 1000);
    const nearest = Math.min(...past.map(off), ...rows.map((r) => off(r.arriving_unix)));
    rows = rows.filter((r) => off(r.arriving_unix) !== nearest);
  }
  const live = (await computeUpcomingForLine(stopPos, stopId, { ...ctx, upstreamLiveEtas: null }, { ...options, wantsLive: true, wantsSchedule: false }))
    .filter((u) => u.arriving_time != null && (u.distance_m ?? 0) > WAIT_AT_START_M);
  if (live.length === 0) return rows;
  const last = live[live.length - 1].arriving_time!;
  return [...live, ...rows.filter((r) => r.arriving_time == null || r.arriving_time > last + 30)];
}

// What every live entry says about its vehicle, whatever its time.
async function vehicleFields(v: StbVehicle, options: Pick<UpcomingOptions, 'wantsPositions' | 'datasetByThId'>) {
  const fleetNum = parseInt(v.fleet, 10);
  const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
  const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
  const ds = options.datasetByThId?.get(v.fleet);
  const plate = getPlate(ds) ?? knownPlate(v.fleet);
  return {
    fleet: v.fleet,
    model: info.model,
    passenger_sensor: resolvePassengerSensor(info),
    on_board: getOnBoard(ds),
    ac,
    ...(plate ? { plate } : {}),
    ...stepFreeField(v.fleet),
    ...(options.wantsPositions ? { lat: v.lat, lon: v.lon } : {}),
  };
}

// Live ETAs are predictions for vehicles in motion right now. They're
// meaningless for a future window — if the caller's `from` is more than
// LIVE_WINDOW_SLACK_S past "now," we skip live entirely and serve
// schedule-only.
const LIVE_WINDOW_SLACK_S = 60;

export async function computeUpcomingForLine(
  stopPos: LatLon,
  stopId: string,
  ctx: LineCtx,
  options: UpcomingOptions,
): Promise<UpcomingEntry[]> {
  const upcoming: UpcomingEntry[] = [];
  const nowUnix = Math.floor(Date.now() / 1000);
  const windowed = 'mode' in options && options.mode === 'window';
  const liveApplicable = !windowed || options.fromUnix <= nowUnix + LIVE_WINDOW_SLACK_S;

  // Resolve our local route_id (needed for both shape lookup and the
  // GTFS schedule query). If we don't have it, neither branch can do
  // its work — surface a single best-effort entry from upstream.
  const route = await getRouteByInfoStbId(ctx.infoStbId);
  // Kept from the live block for the waiting-at-the-terminus check below.
  let liveShape: readonly LatLon[] | null = null;
  let liveVehicles: StbVehicle[] | null = null;
  let liveProfile: etaEstimate.RunProfile | null = null;
  let returning: UpcomingEntry[] = [];
  let past: number[] = [];

  // ---- LIVE ----
  // Gate on info.stb health: vehicle fetches are the dominant cost
  // when the upstream is sick (one ~15s timeout per line × direction).
  // Skip the live block entirely when unhealthy; the schedule block
  // below still runs and serves cached/info.stb timetable data.
  if (
    options.wantsLive &&
    liveApplicable &&
    route &&
    (ctx.direction === 0 || ctx.direction === 1) &&
    upstreamHealth.isHealthy('info_stb')
  ) {
    // The route as info.stb draws it today (what the map shows), else
    // the GTFS shape. See getCachedPolyline for why GTFS alone isn't
    // enough.
    const shape = await lineShape(route.routeId, ctx.direction as 0 | 1);
    if (shape && shape.length >= 2) {
      // Null when the fetch failed (even after stbInfo's stale-list
      // fallback): an unknown vehicle list must not be read as "the
      // lead has left", or the grace logic below would announce a
      // phantom arrival. Such a poll simply has no live entries.
      let vehicles: StbVehicle[] | null;
      try {
        vehicles = await fetchVehicles(ctx.infoStbId, ctx.direction as 0 | 1);
      } catch (err) {
        log.warn('upcoming live fetch failed', {
          line: ctx.infoStbId,
          dir: ctx.direction,
          err: String(err),
        });
        vehicles = null;
      }
      if (vehicles) {
        liveShape = shape;
        liveVehicles = vehicles;
        // Planned running times to this stop, for estimating the
        // vehicles info.stb gives no ETA for. Cached per quarter hour.
        const profile = await etaEstimate.getRunProfile(
          route.routeId, ctx.direction as 0 | 1, stopId, stopPos, shape, nowUnix,
        );
        liveProfile = profile;
        await addLiveEntries(vehicles, shape, stopPos, stopId, ctx, options, nowUnix, upcoming, profile);
        returning = await returningVehicles(route.routeId, vehicles, shape, stopPos, stopId, ctx, options, nowUnix, upcoming, profile);
      }
    }
  }

  // ---- SCHEDULE ----
  //
  // info.stb-only. Every line that reaches this function comes from
  // info.stb's per-stop enumeration, so it's by definition a mode-A
  // line (info.stb publishes a schedule for it). Mode-B lines (the
  // handful of regional PV1 routes info.stb doesn't carry) come
  // through the GTFS-only path in the /arrivals handler, not here.
  //
  // Failure handling: when getTimetable returns degraded cache, we
  // still anchor it to TODAY's date and project. The stored grid may
  // have been captured days ago; serving yesterday-anchored times
  // against a today window would surface nothing, which is worse than
  // best-guess data flagged as degraded upstream. The day-of-week
  // mismatch is accepted — typical urban schedules don't swing wildly
  // day to day, and the degraded signal is available to callers that
  // care.
  if (options.wantsSchedule && route) {
    const windowStart = windowed ? options.fromUnix : nowUnix;
    const windowEnd = windowed
      ? options.toUnix
      : nowUnix + options.horizonSeconds;
    // For the vehicles waiting at the start, also the times just gone by.
    const readFrom = liveShape ? Math.min(windowStart, nowUnix - LOOK_BACK_S) : windowStart;

    // info.stb's hour-grid endpoint is keyed by direction; the rare
    // unknown-direction case fans out to both and merges.
    const directions: Array<0 | 1> =
      ctx.direction === 0 || ctx.direction === 1
        ? [ctx.direction as 0 | 1]
        : [0, 1];

    let allTimes: number[] = [];
    // info.stb occasionally publishes an empty grid for one platform of
    // a line it still lists as serving that stop. Then, and only then,
    // the local GTFS timetable fills in — see getGtfsScheduleTimes — at
    // the same stop, or the GTFS stops that moved to it (stopCatalog).
    let gridPresent = false;
    for (const dir of directions) {
      const tt = await getTimetable(ctx.infoStbId, stopId, dir, { staleOk: true });
      if (!tt) continue;
      if (tt.payload.hours.length > 0) gridPresent = true;
      // Tomorrow, with no timetable of its kind kept yet: GTFS's.
      const gtfsFor = async (from: number, to: number) => {
        const out: number[] = [];
        for (const gtfsId of await gtfsStandIns(stopId)) out.push(...await getGtfsScheduleTimes(gtfsId, route.routeId, dir, from, to));
        return out;
      };
      allTimes.push(...await timetableTimesInWindow(ctx.infoStbId, stopId, dir, tt, readFrom, windowEnd, gtfsFor));
    }
    if (!gridPresent) {
      for (const gtfsId of await gtfsStandIns(stopId)) {
        for (const dir of directions) {
          allTimes.push(
            ...await getGtfsScheduleTimes(gtfsId, route.routeId, dir, readFrom, windowEnd),
          );
        }
      }
    }
    if (gridPresent && directions.length === 1) {
      allTimes = await timesAtEnd(allTimes, stopPos, stopId, ctx.infoStbId, directions[0], route.routeId, readFrom, windowEnd);
    }
    allTimes.sort((a, b) => a - b);
    past = allTimes.filter((t) => t < nowUnix);
    allTimes = allTimes.filter((t) => t >= windowStart);

    // A vehicle on its way back counts only when the timetable has a trip
    // for it: one finishing its last run goes to the depot instead.
    for (const r of returning) {
      const at = nowUnix + r.arriving_time!;
      if (allTimes.some((t) => t >= at - RETURN_MATCH_BEFORE_S && t <= at + RETURN_MATCH_AFTER_S)) upcoming.push(r);
    }

    // Pad past the last live ETA so a slightly-late live entry doesn't
    // collide with a scheduled one for the same physical run. Only live
    // entries with a time count, vehicles on their way back too.
    // A vehicle on its way back is timed at the soonest it can come, so
    // the trip it runs is usually a few minutes after that: RETURN_PAD_S.
    let minArriveAfter = 0;
    for (const u of upcoming) {
      if (u.is_live && u.arriving_time != null) {
        minArriveAfter = Math.max(minArriveAfter, u.arriving_time + (u.returning ? RETURN_PAD_S : 30));
      }
    }

    for (const t of allTimes) {
      const at = t - nowUnix;
      if (at <= minArriveAfter) continue;
      upcoming.push({
        arriving_time: at,
        arriving_unix: t,
        is_live: false,
      });
      if (upcoming.length >= MAX_PER_LINE) break;
    }
  }

  if (liveShape && liveVehicles) {
    await markWaitingAtTerminus(upcoming, liveShape, liveVehicles, liveProfile, stopPos, ctx, options, past);
    markUnseen(upcoming, liveShape, liveProfile, stopPos);
  }

  return upcoming.slice(0, MAX_PER_LINE);
}

// Vehicles finishing the other direction, on lines that turn straight
// round (627 at Dristorului, 2026-11-14: bus 6683 reached the end at
// 13:16:21 and was listed in the other direction 20 s later, while the
// stop showed only a timetable "3 min" no bus could make; info.stb timed
// it 21 min once it had turned). Such a vehicle is still due here later:
// the rest of its run plus this direction up to the stop, by OpenTB's
// estimator. Only where the other direction ends at this one's start, and
// not for vehicles already at that end (markWaitingAtTerminus has those).
// The schedule block keeps them only when the timetable has a trip near
// that time.
const RETURN_JOIN_M = 400;
const RETURN_MAX_M = 8_000;
const RETURN_MATCH_BEFORE_S = 5 * 60;
const RETURN_MATCH_AFTER_S = 25 * 60;
const RETURN_PAD_S = 5 * 60;
// The least a vehicle on its way back may be kept behind the one in front of
// it. Every estimate is snapped to a whole minute by roundLikeInfoStb, so a
// floor that only forbids arriving *earlier* lets the two land on the same
// minute, and a stop list that prints minutes then shows two buses arriving
// together. One minute apart is the least that still reads as two buses.
const RETURN_MIN_GAP_S = 60;
// A vehicle that has just reached the end of the other direction is turning
// round for this short while; after that it is waiting out a layover and
// markWaitingAtTerminus speaks for it (627 turns at once at Dristorului but
// stands for minutes at Nicolae Teclu).
const RETURN_TURN_MS = 2 * 60_000;
const atJoinSince = new Map<string, { since: number; last: number }>();
// Vehicles timed here on their way back, by line + direction + fleet: when
// last. See keepsEstimate.
const carried = new Map<string, number>();
const CARRY_GAP_MS = 2 * 60_000;

// A vehicle timed on its way back keeps OpenTB's estimate once it is listed
// in this direction, until info.stb times it: info.stb gives it no time for
// its first minutes, and a live vehicle with no time is hidden (627,
// 2026-12-03: the bus that had turned round dropped off the stop list while
// the one still on its way back stayed). At the start of the route only
// while it is turning round (RETURN_TURN_MS); after that it is waiting out
// a layover.
function keepsEstimate(key: string, atStart: boolean): boolean {
  const now = Date.now();
  const last = carried.get(key);
  if (last == null || now - last > CARRY_GAP_MS) return false;
  if (atStart) {
    const j = atJoinSince.get(key) ?? { since: now, last: now };
    atJoinSince.set(key, { since: j.since, last: now });
    if (now - j.since > RETURN_TURN_MS) return false;
  }
  carried.set(key, now);
  return true;
}

async function returningVehicles(
  routeId: string,
  vehicles: StbVehicle[],
  shape: readonly LatLon[],
  stopPos: LatLon,
  stopId: string,
  ctx: LineCtx,
  options: UpcomingOptions,
  nowUnix: number,
  upcoming: UpcomingEntry[],
  profile: etaEstimate.RunProfile | null,
): Promise<UpcomingEntry[]> {
  if (!options.wantsSchedule) return [];
  const fromStart = distanceAlongShape(shape[0], stopPos, shape);
  if (typeof fromStart !== 'number') return [];
  const otherDir = ctx.direction === 0 ? 1 : 0;
  let other: readonly LatLon[] | null = await getCachedPolyline(routeId, otherDir);
  if (!other) {
    const dirs = await getDirectionShapesForRoute(routeId);
    const id = otherDir === 0 ? dirs.tour : dirs.retour;
    other = id ? await getShape(id) : null;
  }
  if (!other || other.length < 2) return [];
  const end = other[other.length - 1];
  if (haversine(end, shape[0]) > RETURN_JOIN_M) return [];
  const others = await fetchVehicles(ctx.infoStbId, otherDir).catch(() => null);
  if (!others) return [];
  const here = new Set(vehicles.map((v) => v.fleet));
  const now = Date.now();
  for (const [k, w] of atJoinSince) if (now - w.last > WAIT_FORGET_MS) atJoinSince.delete(k);
  for (const [k, last] of carried) if (now - last > CARRY_GAP_MS) carried.delete(k);
  const found: Array<{ v: StbVehicle; toEnd: number; distance: number }> = [];
  for (const v of others) {
    if (!v.fleet || here.has(v.fleet)) continue;
    if (haversine([v.lat, v.lon], shape[0]) <= WAIT_AT_START_M) {
      const key = `${ctx.infoStbId}:${ctx.direction}:${v.fleet}`;
      const at = atJoinSince.get(key) ?? { since: now, last: now };
      atJoinSince.set(key, { since: at.since, last: now });
      if (now - at.since <= RETURN_TURN_MS) found.push({ v, toEnd: 0, distance: fromStart });
      continue;
    }
    const toEnd = distanceAlongShape([v.lat, v.lon], end, other);
    if (typeof toEnd !== 'number' || toEnd > RETURN_MAX_M) continue;
    found.push({ v, toEnd, distance: toEnd + fromStart });
  }
  if (found.length === 0) return [];
  found.sort((a, b) => a.distance - b.distance);

  const lineKey = etaEstimate.calibKey(ctx.infoStbId, ctx.direction);
  const histKey = etaEstimate.stopKey(ctx.infoStbId, ctx.direction, stopId);
  const horizonEnd = 'mode' in options && options.mode === 'window'
    ? options.toUnix - nowUnix
    : options.horizonSeconds;
  // Never ahead of a vehicle already on this direction, and never level with
  // one either: this vehicle has not turned round yet, so it cannot reach the
  // stop in the same minute as one already on the road towards it.
  // (19.11.2026: 627 towards Dristorului listed 4747 at 5 min, timed by
  // info.stb, and 4853 at 5 min as well - still on the other direction, timed
  // by our own estimate and clamped up onto the same minute by this floor.)
  let floor = 0;
  for (const u of upcoming) if (u.is_live && u.arriving_time != null) floor = Math.max(floor, u.arriving_time);
  if (floor > 0) floor += RETURN_MIN_GAP_S;
  // The time from this direction's start to the stop, plus the rest of the
  // other direction timed by that direction's own running times (to the
  // stop where it ends). The estimator on this direction alone switches to
  // plain speed past the end of its run profile, and put a bus 1.6 km
  // further back only 3 minutes later. Stretching this direction's first
  // stretch over the other one failed too: at a stop 511 m from the start
  // (90, Universitatea Politehnica, 2026-12-08) those 55 planned seconds,
  // pulled towards 0 by info.stb's "now" near the start, timed buses 6.5
  // and 8.3 km away at 1 and 2 min.
  const fromStartEst = etaEstimate.estimate(lineKey, histKey, ctx.cls, fromStart, profile);
  if (!fromStartEst || fromStart <= FIRST_STOP_M) return [];
  const otherProfile = await etaEstimate.getRunProfile(routeId, otherDir, '', end, other, nowUnix);
  const otherLineKey = etaEstimate.calibKey(ctx.infoStbId, otherDir);
  const otherHistKey = etaEstimate.stopKey(ctx.infoStbId, otherDir, '');
  const out: UpcomingEntry[] = [];
  for (const { v, toEnd, distance } of found) {
    const rest = toEnd > 0 ? etaEstimate.estimate(otherLineKey, otherHistKey, ctx.cls, toEnd, otherProfile) : { seconds: 0 };
    if (!rest) continue;
    const t = Math.max(etaEstimate.roundLikeInfoStb(fromStartEst.seconds + rest.seconds), floor);
    if (t > horizonEnd) break;
    floor = t + RETURN_MIN_GAP_S;      // and two of them may not share a minute either
    carried.set(`${ctx.infoStbId}:${ctx.direction}:${v.fleet}`, Date.now());
    out.push({
      arriving_time: t,
      arriving_unix: nowUnix + t,
      is_live: true,
      eta_source: 'estimate',
      returning: true,
      ...await vehicleFields(v, options),
      distance_m: Math.round(distance),
    });
  }
  return out;
}

// A timetable row sooner than the drive from the start of the route can
// only be made by a vehicle already on its way. When the live lists (both
// directions, see above) show none, the row is flagged, not dropped:
// info.stb sometimes misses a vehicle that is running.
// Live entries left without a time because their estimate is past the
// look-ahead (not sent to the app).
const pastWindow = new WeakSet<UpcomingEntry>();

function markUnseen(
  upcoming: UpcomingEntry[],
  shape: readonly LatLon[],
  profile: etaEstimate.RunProfile | null,
  stopPos: LatLon,
): void {
  const fromStart = distanceAlongShape(shape[0], stopPos, shape);
  if (typeof fromStart !== 'number' || fromStart <= FIRST_STOP_M) return;
  const run = (profile ? etaEstimate.plannedRun(profile, fromStart) : null) ?? fromStart / WAIT_FALLBACK_MS;
  // A vehicle on its way that has no time yet covers one such row; one
  // still standing at the start of the route is not on its way, and one
  // estimated past the look-ahead can't make a row inside it.
  let onWay = upcoming.filter((u) => u.is_live && u.arriving_time == null && !pastWindow.has(u)
    && (u.distance_m == null || u.distance_m < fromStart - TERMINUS_M)).length;
  for (const u of upcoming) {
    if (!u.is_live && !u.waiting_fleet && u.arriving_time != null && u.arriving_time < run - WAIT_RUN_SLACK_S) {
      if (onWay > 0) onWay--;
      else u.unseen = true;
    }
  }
}

// A vehicle standing at the start of the route with no time of its own is
// waiting out its layover: the next timetable rows are its trips, but
// nobody can say when the driver leaves (619 bus 4964 stood at its
// terminus 13:13-13:28 on 2026-11-05 while Iosif Hodos, 1.5 km on, showed
// only "Scheduled 13:31"). So those rows say a vehicle is waiting, one
// vehicle per row, longest-waiting first. Only at stops up to
// WAIT_NEAR_M along the route: further on, the next row may belong to a
// vehicle already on its way without GPS. A vehicle that just finished
// the other direction is still listed there, so both lists are read.
const WAIT_NEAR_M = 5_000;
const WAIT_AT_START_M = 250;
const WAIT_ROW_MAX_S = 45 * 60;
// How late a vehicle still leaves for a departure gone by, how early one
// leaves, how many later comers go first before one counts as parked, and
// how near one that just left still is. These gave the most right trips over
// 180 termini on 2026-12-28.
const WAIT_LATE_S = 4 * 60;
const WAIT_AHEAD_S = 150;
const WAIT_OVERTAKEN_MS = 30_000;
const WAIT_OVERTAKEN_BY = 2;
const JUST_LEFT_M = 1_500;
// The timetable read back from now, to tell which trips are already made.
export const LOOK_BACK_S = 45 * 60;
const WAIT_FORGET_MS = 5 * 60_000;
const WAIT_BACK_MS = 2 * 60_000;
const WAIT_RUN_SLACK_S = 120;
// Metres a second, when the line has no planned running times here.
const WAIT_FALLBACK_MS = 10;
// When each vehicle was first and last seen waiting, per line + direction + fleet.
const waitingSince = new Map<string, { since: number; last: number }>();
// When each vehicle that had waited was last seen clear of the start. A line may
// turn back past its first stop (627, M Nicolae Teclu): such a vehicle is
// not waiting there again until it has run the other direction.
const leftStart = new Map<string, number>();

async function markWaitingAtTerminus(
  upcoming: UpcomingEntry[],
  shape: readonly LatLon[],
  vehicles: StbVehicle[],
  profile: etaEstimate.RunProfile | null,
  stopPos: LatLon,
  ctx: LineCtx,
  options: Pick<UpcomingOptions, 'wantsPositions' | 'datasetByThId'>,
  past: number[] = [],
): Promise<void> {
  const fromStart = distanceAlongShape(shape[0], stopPos, shape);
  if (typeof fromStart !== 'number' || fromStart > WAIT_NEAR_M) return;
  const dir = ctx.direction as 0 | 1;
  const other = await fetchVehicles(ctx.infoStbId, dir === 0 ? 1 : 0).catch(() => [] as StbVehicle[]);
  const timed = new Set(upcoming.filter((u) => u.is_live && u.arriving_time != null).map((u) => u.fleet));
  const now = Date.now();
  const seen = new Set<string>();
  const waiting: Array<{ v: StbVehicle; fleet: string; since: number; here: number }> = [];
  for (const [k, last] of leftStart) if (now - last > WAIT_FORGET_MS) leftStart.delete(k);
  for (const v of other) leftStart.delete(`${ctx.infoStbId}:${dir}:${v.fleet}`);
  for (const v of [...vehicles, ...other]) {
    if (!v.fleet || seen.has(v.fleet)) continue;
    const key = `${ctx.infoStbId}:${dir}:${v.fleet}`;
    const p: LatLon = [v.lat, v.lon];
    const stood = waitingSince.get(key);
    const thisWay = vehicles.includes(v);
    const away = haversine(p, shape[0]) > WAIT_AT_START_M;
    const stay = stayAt(String(v.id), shape[0]);
    // Back and standing for a while: waiting again, not driving by.
    if (stay?.here != null && now - stay.here > WAIT_BACK_MS) leftStart.delete(key);
    else if (thisWay && (leftStart.has(key) || (stood ? away : stay?.gone))) leftStart.set(key, now);
    if (away || timed.has(v.fleet) || leftStart.has(key)) continue;
    seen.add(v.fleet);
    const since = stood?.since ?? now;
    waitingSince.set(key, { since, last: now });
    waiting.push({ v, fleet: v.fleet, since, here: stay?.here ?? since });
  }
  // Forget vehicles not seen waiting for a while (they left, or went to the depot).
  for (const [k, w] of waitingSince) if (now - w.last > WAIT_FORGET_MS) waitingSince.delete(k);
  // The first to come is the first to leave, for the first departure after
  // the ones made: a trip older than the last vehicle to leave did not run.
  // They leave up to a few minutes late. A time at
  // this stop is a departure `run` seconds earlier.
  const run = fromStart <= FIRST_STOP_M ? 0
    : (profile ? etaEstimate.plannedRun(profile, fromStart) : null) ?? fromStart / WAIT_FALLBACK_MS;
  const nowUnix = Math.floor(now / 1000);
  const rowAt = new Map(upcoming.filter((u) => !u.is_live && u.arriving_unix != null).map((u) => [u.arriving_unix!, u]));
  const times = [...past, ...rowAt.keys()].filter((t) => t - run >= nowUnix - WAIT_LATE_S && t - run <= nowUnix + WAIT_ROW_MAX_S);
  const gone = vehicles.flatMap((v) => {
    const stay = stayAt(String(v.id), shape[0]);
    if (stay) return stay.gone ?? [];
    return !seen.has(v.fleet) && haversine([v.lat, v.lon], shape[0]) <= JUST_LEFT_M ? { came: 0, left: now } : [];
  }).sort((a, b) => a.left - b.left);
  for (const g of gone) times.splice(0, times.filter((t) => t - run <= g.left / 1000 + WAIT_AHEAD_S).length);
  // One that let later comers go first is parked, or so late that it skips
  // its trip: it goes after the others.
  const last = (w: { here: number }) => Number(gone.filter((g) => g.came > w.here + WAIT_OVERTAKEN_MS).length >= WAIT_OVERTAKEN_BY);
  waiting.sort((a, b) => last(a) - last(b) || a.here - b.here || a.since - b.since);
  // Each waiting vehicle is also listed as itself, with no time, so the map
  // can draw it where it stands. Without this it vanished for its whole
  // layover (627, M Nicolae Teclu, 2026-12-20: bus 6241 stood there for
  // minutes and the stop's map showed no bus). Placed after the other live
  // entries, so the per-line cut never drops it.
  let at = upcoming.findIndex((u) => !u.is_live);
  if (at < 0) at = upcoming.length;
  for (const [i, { v }] of waiting.entries()) {
    const row = i < times.length ? rowAt.get(times[i]) : undefined;
    if (row) row.waiting_fleet = v.fleet;
    const departs = run === 0 && i < times.length
      ? { departing_time: times[i] - nowUnix, departing_unix: times[i] } : {};
    const listed = upcoming.find((u) => u.is_live && u.fleet === v.fleet);
    if (listed) { Object.assign(listed, { waiting: true }, departs); continue; }
    upcoming.splice(at++, 0, {
      arriving_time: null,
      arriving_unix: null,
      is_live: true,
      waiting: true,
      ...departs,
      ...await vehicleFields(v, options),
      distance_m: Math.round(fromStart),
    });
  }
}

// info.stb keeps reporting a vehicle as "0 min" for a while after it has
// passed the stop, while our projection has already dropped it. Zipping
// ETAs onto the ranked vehicles would then hand that 0 to the next
// vehicle, possibly kilometres away, and shift every ETA behind it by
// one. So before zipping, leading ETAs are dropped when they belong to a
// vehicle that has just passed (still within JUST_PASSED_M of the stop),
// or when the nearest vehicle couldn't possibly meet them — it would
// have to exceed MAX_SPEED_MS, allowing for the one-minute rounding.
const JUST_PASSED_M = 150;
// A vehicle projected past the stop but no further than this from it
// (straight line) is still at the platform.
const AT_PLATFORM_M = 50;
const MAX_SPEED_MS = 16;
const ETA_ROUNDING_S = 60;
// "Now" on screen means an ETA under this (see format.ts), and no
// vehicle further away than NOW_MAX_M can honestly claim it. Anything
// above NOW_ETA_S renders as "1 min" or more, which is fine at range.
const NOW_ETA_S = 30;
const NOW_MAX_M = 300;
// Holding a missing lead ETA (see addLiveEntries): only from a poll at
// most this old, and only when the new first ETA is this much later.
const HELD_LEAD_MAX_AGE_S = 60;
const HELD_LEAD_JUMP_S = 150;
// A vehicle this close to the stop along the route is at the platform;
// an ETA of AT_STOP_STALE_ETA_S or more can't be its own. Stops within
// FIRST_STOP_M of the route's start count as its first stop.
const AT_STOP_M = 40;
const AT_STOP_STALE_ETA_S = 120;
const FIRST_STOP_M = 300;
// A vehicle this close to the route's start (measured back from this
// stop) is at the first stop, waiting to depart.
const TERMINUS_M = 200;

async function addLiveEntries(
  vehicles: StbVehicle[],
  shape: readonly LatLon[],
  stopPos: LatLon,
  stopId: string,
  ctx: LineCtx,
  options: UpcomingOptions,
  nowUnix: number,
  upcoming: UpcomingEntry[],
  profile: etaEstimate.RunProfile | null,
): Promise<void> {
  type Ranked = { v: StbVehicle; distance: number };
  const ranked: Ranked[] = [];
  let justPassed = 0;
  // Vehicles still in the feed that have plainly left this stop.
  const left = new Set<string>();
  for (const v of vehicles) {
    const straight = haversine([v.lat, v.lon], stopPos);
    // Second opinion on "has it gone?": a vehicle that came to the stop
    // and is now measurably further away has left, whatever the
    // projection onto the route line says. Lagging AVL positions and
    // shapes that run a few metres off the kerb used to keep a departed
    // bus sitting in the list for minutes. See vehicleApproach.
    const approach = vehicleApproach.note(
      ctx.infoStbId,
      stopId,
      ctx.direction as 0 | 1,
      v.fleet,
      straight,
    );
    const d = distanceAlongShape([v.lat, v.lon], stopPos, shape, 500);
    // Projected a little past the pole but still right beside it (GPS
    // jitter, a long platform, an articulated bus pulled up past the
    // sign): still at the stop. Beyond AT_PLATFORM_M, or measurably
    // further out than its closest approach, it has left.
    const atPlatform = d === 'past' && straight <= AT_PLATFORM_M && !approach.departed;
    if ((d === 'past' && !atPlatform) || approach.departed) {
      left.add(v.fleet);
      // Its "0 min" may still be in the upstream's list; count it so the
      // zip below drops that ETA instead of handing it to the next bus.
      if (straight <= JUST_PASSED_M || approach.justDeparted) justPassed++;
      continue;
    }
    const distance = atPlatform ? 0 : d;
    if (distance == null || distance === 'past') continue;
    ranked.push({ v, distance });
  }
  ranked.sort((a, b) => a.distance - b.distance);

  const upstreamLeadEta = ctx.upstreamLiveEtas?.[0] ?? null;
  // Exclude the previous lead if it departed (see leadTracker).
  const drop = leadTracker.shouldDropPreviousLead(
    ctx.infoStbId,
    stopId,
    ctx.direction as 0 | 1,
    upstreamLeadEta,
  );
  const filtered = drop ? ranked.filter((r) => r.v.fleet !== drop) : ranked;

  const liveEtas = [...(ctx.upstreamLiveEtas ?? [])];
  for (; justPassed > 0 && liveEtas.length > 0 && liveEtas[0] <= ETA_ROUNDING_S; justPassed--) {
    liveEtas.shift();
  }
  while (
    liveEtas.length > 0 &&
    filtered.length > 0 &&
    liveEtas[0] + ETA_ROUNDING_S < filtered[0].distance / MAX_SPEED_MS
  ) {
    liveEtas.shift();
  }
  // "Arriving now" has to belong to a vehicle that is actually here. The
  // speed check above can't catch a stale 0 handed to a bus a few
  // hundred metres out, because at 16 m/s that trip is under a minute
  // and the rounding allowance covers it.
  while (
    liveEtas.length > 0 &&
    filtered.length > 0 &&
    liveEtas[0] < NOW_ETA_S &&
    filtered[0].distance > NOW_MAX_M
  ) {
    liveEtas.shift();
  }

  const prevLead = leadTracker.getPrevLeadInfo(
    ctx.infoStbId,
    stopId,
    ctx.direction as 0 | 1,
  );

  // A vehicle standing at the platform has arrived, but info.stb has
  // usually moved its list on to the next one by then: at Piata Eroii
  // Revolutiei a tram 24 m from the stop was listed at 5 min and every
  // tram behind it one slot late. It gets "now" without taking the next
  // vehicle's ETA. Not at the line's first stop, where a vehicle
  // standing at the platform is waiting out its layover.
  const leadAtStop =
    filtered.length > 0 &&
    filtered[0].distance <= AT_STOP_M &&
    (liveEtas[0] ?? Infinity) >= AT_STOP_STALE_ETA_S &&
    (() => {
      const offset = distanceAlongShape(shape[0], stopPos, shape);
      return typeof offset === 'number' && offset > FIRST_STOP_M;
    })();
  // Whether liveEtas[0] was put there here rather than by info.stb; such
  // an ETA must not teach the estimator.
  let syntheticLead = false;
  if (leadAtStop) {
    liveEtas.unshift(0);
    syntheticLead = true;
  }

  // info.stb sometimes leaves the lead's ETA out for a few polls while
  // that vehicle is still on its way in (line 25 at Piata Eroii
  // Revolutiei: [120, 360, 600], then [300, 600] with the lead tram
  // 120 m out, then [60, 300, 600]). Zipped as-is, every vehicle takes
  // the next one's ETA. So when the lead is the same vehicle as last
  // poll, still short of the stop, and the list now starts well after
  // its last ETA, keep that ETA counting down. Not below NOW_ETA_S, so
  // a vehicle that really is late can't be held at "now".
  else if (!drop && prevLead && filtered.length > 0 && filtered[0].v.fleet === prevLead.fleet && liveEtas.length > 0) {
    const elapsed = (Date.now() - prevLead.seenAt) / 1000;
    const expected = Math.round(prevLead.arrivingTime - elapsed);
    if (elapsed <= HELD_LEAD_MAX_AGE_S && expected >= NOW_ETA_S && liveEtas[0] > expected + HELD_LEAD_JUMP_S) {
      liveEtas.unshift(expected);
      syntheticLead = true;
    }
  }

  // Open grace if the prev lead is gone from the ranked list —
  // either past the stop or jump-dropped.
  if (prevLead && !filtered.some((r) => r.v.fleet === prevLead.fleet)) {
    leadTracker.markDeparted(
      ctx.infoStbId,
      stopId,
      ctx.direction as 0 | 1,
      prevLead.fleet,
      left.has(prevLead.fleet),
    );
  }

  // ---- ETAs: info.stb's where it gave one, OpenTB's estimate beyond ----
  const lineKey = etaEstimate.calibKey(ctx.infoStbId, ctx.direction);
  const histKey = etaEstimate.stopKey(ctx.infoStbId, ctx.direction, stopId);
  const estimateFor = (d: number) => etaEstimate.estimate(lineKey, histKey, ctx.cls, d, profile);
  // Out-of-sample check, before this poll teaches anything.
  const modelEtas = filtered.map((r) => {
    const e = estimateFor(r.distance);
    return e ? etaEstimate.roundLikeInfoStb(e.seconds) : null;
  });
  // Every ETA info.stb itself gave, paired to its vehicle, teaches the
  // estimator its current curve for this stop.
  for (let i = 0; i < Math.min(liveEtas.length, filtered.length); i++) {
    if (i === 0 && syntheticLead) continue;
    const d = filtered[i].distance;
    etaEstimate.observe(histKey, d, liveEtas[i]);
    etaEstimate.teach(lineKey, liveEtas[i], d, profile ? etaEstimate.plannedRun(profile, d) : null);
  }
  // A vehicle at the line's first stop is waiting out its layover: when
  // it leaves is the timetable's call, so it gets no estimate (its trip
  // shows as a timetable row instead).
  const routeStart = distanceAlongShape(shape[0], stopPos, shape);
  const atTerminus = (d: number) => typeof routeStart === 'number' && d >= routeStart - TERMINUS_M;
  const horizonEnd = 'mode' in options && options.mode === 'window'
    ? options.toUnix - nowUnix
    : options.horizonSeconds;
  // Estimates only fill in behind info.stb's own list, and only when it
  // gave this line at least one live ETA. A vehicle info.stb leaves out
  // entirely is usually not on its way yet: the night buses wait at the
  // Piata Unirii hub, 76 m from the stop, for their synchronised departure
  // (2026-09-26), and an estimate would call them "now" for half an hour.
  // Except where this direction ends: info.stb gives no times there at all,
  // and a vehicle on this direction's list is plainly coming in to finish
  // (627, M Nicolae Teclu, 2026-12-20: bus 4663 drove its last 1.5 km
  // unseen on the stop's list and map).
  const toEnd = distanceAlongShape(stopPos, shape[shape.length - 1], shape);
  const atLineEnd = typeof toEnd === 'number' && toEnd <= TERMINUS_M;
  const canEstimate = (ctx.upstreamLiveEtas?.length ?? 0) > 0 || atLineEnd;

  let lastEta = -Infinity;
  for (let i = 0; i < filtered.length; i++) {
    const { v } = filtered[i];
    // info.stb's ETA, zipped in ranked order; beyond its list, OpenTB's
    // estimate from the vehicle's position (never earlier than the
    // vehicle ahead, never past the look-ahead window).
    let arriving_time: number | null = liveEtas[i] ?? null;
    let eta_source: 'info_stb' | 'estimate' | undefined = arriving_time != null ? 'info_stb' : undefined;
    let beyond = false;
    const atStart = atTerminus(filtered[i].distance);
    if (arriving_time == null && ((canEstimate && !atStart)
      || keepsEstimate(`${ctx.infoStbId}:${ctx.direction}:${v.fleet}`, atStart))) {
      const e = estimateFor(filtered[i].distance);
      if (e) {
        const t = Math.max(etaEstimate.roundLikeInfoStb(e.seconds), lastEta);
        if (t <= horizonEnd) {
          arriving_time = t;
          eta_source = 'estimate';
        } else beyond = true;
      }
    }
    if (arriving_time != null) lastEta = Math.max(lastEta, arriving_time);
    const arriving_unix = arriving_time != null ? nowUnix + arriving_time : null;
    const model = modelEtas[i];
    const entry: UpcomingEntry = {
      arriving_time,
      arriving_unix,
      is_live: true,
      ...(eta_source ? { eta_source } : {}),
      ...(model != null ? { eta_model: model } : {}),
      ...await vehicleFields(v, options),
      distance_m: Math.round(filtered[i].distance),
    };
    if (beyond) pastWindow.add(entry);
    upcoming.push(entry);
  }

  // Only record state when there's a real lead — preserves the
  // baseline across empty-live blips so a real departure jump
  // immediately after one still fires.
  if (filtered.length > 0) {
    leadTracker.update(
      ctx.infoStbId,
      stopId,
      ctx.direction as 0 | 1,
      liveEtas[0] ?? null,
      filtered[0].v.fleet,
    );
  }

  // Prepend the departed lead as "Arriving now" while grace
  // is open and the fleet isn't already back in the live list.
  let grace = leadTracker.getGraceFleet(
    ctx.infoStbId,
    stopId,
    ctx.direction as 0 | 1,
  );
  // Seen leaving since the grace opened: drop it now.
  if (grace && left.has(grace)) {
    leadTracker.cancelGrace(ctx.infoStbId, stopId, ctx.direction as 0 | 1);
    grace = null;
  }
  if (grace && !upcoming.some((u) => u.fleet === grace)) {
    const fleetNum = parseInt(grace, 10);
    const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
    const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
    // The plate too, or the card would ask riders for one it already has.
    const plate = getPlate(options.datasetByThId?.get(grace)) ?? knownPlate(grace);
    upcoming.unshift({
      arriving_time: 0,
      arriving_unix: nowUnix,
      is_live: true,
      fleet: grace,
      model: info.model,
      passenger_sensor: resolvePassengerSensor(info),
      on_board: null,
      ac,
      ...(plate ? { plate } : {}),
      ...stepFreeField(grace),
    });
  }
}

// Per-stop line → LineCtx. `multiEta` is the upcoming[] list from
// /lines/stop, each entry tagged live or scheduled. We only feed the
// live ones to per-vehicle ETA zipping; scheduled entries from
// /lines/stop are dropped here because getTimetable will produce
// them with the longer horizon. Falls back to the lead's
// arriving_time when /lines/stop didn't return upcoming entries.
export function ctxFromInfoStbLine(
  L: {
    id: number;
    type: string;
    direction: number;
    arriving_time: number | null;
    is_timetable: boolean;
  },
  multiEta?: Array<{ sec: number; is_timetable: boolean }> | null,
): LineCtx {
  let upstreamLiveEtas: number[] | null = null;
  if (multiEta && multiEta.length > 0) {
    // Sorted because the ETAs are zipped onto vehicles nearest-first, and
    // info.stb doesn't always send them in order: with two buses bunched
    // together it sent [600, 960, 900], and the panel listed 16 min above
    // 15 min.
    const live = multiEta.filter((e) => !e.is_timetable).map((e) => e.sec).sort((a, b) => a - b);
    if (live.length > 0) upstreamLiveEtas = live;
  }
  if (upstreamLiveEtas == null && typeof L.arriving_time === 'number' && !L.is_timetable) {
    upstreamLiveEtas = [L.arriving_time];
  }
  return {
    infoStbId: L.id,
    cls: classifyInfoStbType(L.type),
    direction: L.direction,
    upstreamLiveEtas,
  };
}
