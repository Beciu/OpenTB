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
import * as upstreamHealth from './upstreamHealth.js';
import {
  lookupVehicle,
  resolveAc,
  resolvePassengerSensor,
  type AcStatus,
  type EquipmentStatus,
} from './vehicles.js';
import { distanceAlongShape, type LatLon } from './geo.js';
import {
  type VehicleClass,
  classifyInfoStbType,
} from './dataPolicy.js';
import { getOnBoard, type MobiDatasetEntry } from './mobi.js';
import * as leadTracker from './leadTracker.js';
import { log } from '../log.js';

export const MAX_PER_LINE = 12;

export type UpcomingEntry = {
  // Seconds from now, sourced from info.stb (or mo-bi for mode-B).
  // Null when there's no upstream-provided ETA for this entry — for
  // example, every live vehicle past the closest one, since info.stb
  // gives one arriving_time per line, not per vehicle. We do not
  // fabricate ETAs from distance/speed.
  arriving_time: number | null;
  // Absolute unix seconds. Authoritative for arithmetic. Mirrors
  // `arriving_time` — null when the latter is null.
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
  // The arriving_time info.stb.ro gave us for the next vehicle, when
  // they're publishing a real-AVL number (is_timetable=false). We trust
  // this for the closest live entry instead of the distance estimate.
  upstreamLiveEta: number | null;
};

// Look up our route_id from an info.stb.ro line id. Returns null when
// the mapping isn't established (e.g. unrecognised upstream id).
export async function getRouteByInfoStbId(
  infoStbId: number,
): Promise<{ routeId: string } | null> {
  const rows = await db.execute<{ route_id: string }>(sql`
    SELECT route_id FROM ${routesTable}
    WHERE info_stb_line_id = ${infoStbId}
    LIMIT 1
  `);
  const r = rows.rows[0];
  return r ? { routeId: r.route_id } : null;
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
    const dirs = await getDirectionShapesForRoute(route.routeId);
    const shapeId = ctx.direction === 0 ? dirs.tour : dirs.retour;
    if (shapeId) {
      const shape = await getShape(shapeId);
      if (shape.length >= 2) {
        let vehicles: StbVehicle[];
        try {
          vehicles = await fetchVehicles(ctx.infoStbId, ctx.direction as 0 | 1);
        } catch (err) {
          log.warn('upcoming live fetch failed', {
            line: ctx.infoStbId,
            dir: ctx.direction,
            err: String(err),
          });
          vehicles = [];
        }

        type Ranked = { v: StbVehicle; distance: number };
        const ranked: Ranked[] = [];
        for (const v of vehicles) {
          const d = distanceAlongShape([v.lat, v.lon], stopPos, shape, 500);
          if (d === 'past' || d == null) continue;
          ranked.push({ v, distance: d });
        }
        ranked.sort((a, b) => a.distance - b.distance);

        // Self-healing staple: ask the lead tracker whether the bus we
        // labelled "next-up" on the previous poll has departed. If so,
        // exclude that fleet from this poll's candidates BEFORE ranking
        // picks the new lead — otherwise we'd keep stapling info.stb's
        // freshly-rebased arriving_time (which now refers to the bus
        // BEHIND the one that left) onto the bus that just departed.
        // Detector is fail-safe: any internal error returns null and
        // we fall back to the unmodified ranking.
        const drop = leadTracker.shouldDropPreviousLead(
          ctx.infoStbId,
          stopId,
          ctx.direction as 0 | 1,
          ctx.upstreamLiveEta,
        );
        const filtered = drop ? ranked.filter((r) => r.v.fleet !== drop) : ranked;

        for (let i = 0; i < filtered.length; i++) {
          const { v } = filtered[i];
          const fleetNum = parseInt(v.fleet, 10);
          const info = await lookupVehicle(Number.isFinite(fleetNum) ? fleetNum : null);
          const ac = await resolveAc(Number.isFinite(fleetNum) ? fleetNum : null, info);
          const ds = options.datasetByThId?.get(v.fleet);
          // Only the lead carries an ETA — and only when info.stb
          // actually gave us one. Everyone else has no time; we
          // refuse to fabricate from distance / speed because any
          // such number is uncorrelated with the real bus motion
          // we can't observe between polls.
          const arriving_time = i === 0 ? ctx.upstreamLiveEta : null;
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
            ...(options.wantsPositions ? { lat: v.lat, lon: v.lon } : {}),
          });
        }

        // Record what we just stapled (or that no vehicle was
        // available) so the next poll can detect a departure.
        const newLeadFleet = filtered.length > 0 ? filtered[0].v.fleet : null;
        leadTracker.update(
          ctx.infoStbId,
          stopId,
          ctx.direction as 0 | 1,
          ctx.upstreamLiveEta,
          newLeadFleet,
        );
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
    // Pad past the latest live ETA by 30s so a slightly-late live entry
    // doesn't collide with a scheduled one for the same physical run.
    // Only the lead live entry has a non-null arriving_time; the rest
    // (vehicles behind the lead) are time-less and don't gate anything.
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
    for (const dir of directions) {
      const tt = await getTimetable(ctx.infoStbId, stopId, dir);
      if (!tt) continue;
      const anchor = tt.degraded ? today : tt.cachedAtDate;
      allTimes.push(...projectTimetableToWindow(tt.payload, anchor, windowStart, windowEnd));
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

// Convenience: helper that turns info.stb.ro per-stop arrival lines into
// LineCtx records. Keeps the wiring out of the route handler.
export function ctxFromInfoStbLine(L: {
  id: number;
  type: string;
  direction: number;
  arriving_time: number | null;
  is_timetable: boolean;
}): LineCtx {
  return {
    infoStbId: L.id,
    cls: classifyInfoStbType(L.type),
    direction: L.direction,
    upstreamLiveEta:
      typeof L.arriving_time === 'number' && !L.is_timetable ? L.arriving_time : null,
  };
}
