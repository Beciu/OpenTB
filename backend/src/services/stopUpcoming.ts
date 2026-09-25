// Per-line upcoming list for the stop-arrivals endpoint. Live entries
// (ranked by distance-along-shape, ETA from a class-typical speed; first
// entry uses info.stb.ro's own arriving_time when it's real-AVL) come
// first; schedule entries fill afterwards, filtered to arrive after the
// last live one. Capped at MAX_PER_LINE.

import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import { fetchVehicles, type Vehicle as StbVehicle } from './stbInfo.js';
import { getDirectionShapesForRoute, getShape } from './gtfs.js';
import { getTimetable, projectTimetableToWindow, todayLocalYmd } from './istbTimetableSync.js';
import { getGtfsScheduleTimes } from './gtfsArrivals.js';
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
import { getOnBoard, getPlate, type MobiDatasetEntry } from './mobi.js';
import * as leadTracker from './leadTracker.js';
import * as vehicleApproach from './vehicleApproach.js';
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
  // Registration plate from mo-bi's dataset, on live entries it matched.
  plate?: string;
  // How far the vehicle still has to travel to the stop along the route,
  // in metres (0 = at the platform). Live entries with a position only.
  distance_m?: number;
  // Schedule entries carry the underlying trip identifier so a planner
  // can chain into /api/v1/trips/:tripId. Omitted on live entries
  // (info.stb doesn't expose a stable trip id we can resolve).
  trip_id?: string;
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
    let shape: readonly LatLon[] | null = await getCachedPolyline(route.routeId, ctx.direction as 0 | 1);
    if (!shape) {
      const dirs = await getDirectionShapesForRoute(route.routeId);
      const shapeId = ctx.direction === 0 ? dirs.tour : dirs.retour;
      shape = shapeId ? await getShape(shapeId) : null;
    }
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
        await addLiveEntries(vehicles, shape, stopPos, stopId, ctx, options, nowUnix, upcoming);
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
    // Pad past the lead's ETA so a slightly-late live entry doesn't
    // collide with a scheduled one for the same physical run. Only
    // the lead live entry carries a non-null arriving_time.
    let latestLiveEta = -Infinity;
    for (const u of upcoming) {
      if (u.is_live && u.arriving_time != null && u.arriving_time > latestLiveEta) {
        latestLiveEta = u.arriving_time;
      }
    }
    const minArriveAfter = Number.isFinite(latestLiveEta) ? latestLiveEta + 30 : 0;
    const windowStart = windowed ? options.fromUnix : nowUnix;
    const windowEnd = windowed
      ? options.toUnix
      : nowUnix + options.horizonSeconds;

    // info.stb's hour-grid endpoint is keyed by direction; the rare
    // unknown-direction case fans out to both and merges.
    const directions: Array<0 | 1> =
      ctx.direction === 0 || ctx.direction === 1
        ? [ctx.direction as 0 | 1]
        : [0, 1];

    const today = todayLocalYmd();
    const allTimes: number[] = [];
    // info.stb occasionally publishes an empty grid for one platform of
    // a line it still lists as serving that stop. Then, and only then,
    // the local GTFS timetable fills in — see getGtfsScheduleTimes.
    let gridPresent = false;
    for (const dir of directions) {
      const tt = await getTimetable(ctx.infoStbId, stopId, dir);
      if (!tt) continue;
      if (tt.payload.hours.length > 0) gridPresent = true;
      const anchor = tt.degraded ? today : tt.cachedAtDate;
      allTimes.push(...projectTimetableToWindow(tt.payload, anchor, windowStart, windowEnd));
    }
    if (!gridPresent) {
      for (const dir of directions) {
        allTimes.push(
          ...await getGtfsScheduleTimes(stopId, route.routeId, dir, windowStart, windowEnd),
        );
      }
    }
    allTimes.sort((a, b) => a - b);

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

  return upcoming.slice(0, MAX_PER_LINE);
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

async function addLiveEntries(
  vehicles: StbVehicle[],
  shape: readonly LatLon[],
  stopPos: LatLon,
  stopId: string,
  ctx: LineCtx,
  options: UpcomingOptions,
  nowUnix: number,
  upcoming: UpcomingEntry[],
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
  if (leadAtStop) {
    liveEtas.unshift(0);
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

  for (let i = 0; i < filtered.length; i++) {
    const { v } = filtered[i];
    const fleetNum = parseInt(v.fleet, 10);
    const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
    const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
    const ds = options.datasetByThId?.get(v.fleet);
    const plate = getPlate(ds);
    // Per-vehicle ETA from info.stb's upcoming[] list, zipped in
    // ranked order. Vehicles past the end of the list get null —
    // info.stb gave us no estimate, we don't fabricate.
    const arriving_time = liveEtas[i] ?? null;
    const arriving_unix = arriving_time != null ? nowUnix + arriving_time : null;
    upcoming.push({
      arriving_time,
      arriving_unix,
      is_live: true,
      fleet: v.fleet,
      model: info.model,
      passenger_sensor: resolvePassengerSensor(info),
      on_board: getOnBoard(ds),
      ac,
      ...(plate ? { plate } : {}),
      distance_m: Math.round(filtered[i].distance),
      ...(options.wantsPositions ? { lat: v.lat, lon: v.lon } : {}),
    });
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
    upcoming.unshift({
      arriving_time: 0,
      arriving_unix: nowUnix,
      is_live: true,
      fleet: grace,
      model: info.model,
      passenger_sensor: resolvePassengerSensor(info),
      on_board: null,
      ac,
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
