// Stop endpoints. All stop_ids are GTFS-native — surface, metro and
// rail share one id space sourced from TPBI's GTFS feed.

import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import {
  ensureGtfs,
  getAllStops,
  getStop,
  getChildPlatformStopIds,
  getStopClassesMap,
} from '../services/gtfs.js';
import { fetchStopArrivals, type StopArrivalsRaw } from '../services/stbInfo.js';
import { getGtfsArrivalsForStop } from '../services/gtfsArrivals.js';
import {
  computeUpcomingForLine,
  ctxFromInfoStbLine,
  getRouteByInfoStbId,
  type UpcomingEntry,
} from '../services/stopUpcoming.js';
import { fetchDataset, fetchNextArrivals, indexDatasetByThId } from '../services/mobi.js';
import * as upstreamHealth from '../services/upstreamHealth.js';
import { getTimetable, projectTimetableToWindow, todayLocalYmd } from '../services/istbTimetableSync.js';
import {
  classifyInfoStbType,
  capabilitiesFor,
  type VehicleClass,
  type Capabilities,
} from '../services/dataPolicy.js';
import { log } from '../log.js';

export const stopsRouter = new Hono();

/* ------------------------------- /api/stops -------------------------------- */

// Optional filters:
//   ?bbox=west,south,east,north  — only stops inside the geographic box
//   ?near=lat,lon&radius=meters  — only stops within `radius` m of (lat, lon)
//   ?class=bus,tram,...          — only stops served by routes of these classes
// Filters combine with AND. No filter returns the full catalog.
stopsRouter.get('/stops', async (c) => {
  await ensureGtfs();
  const bbox = parseBbox(c.req.query('bbox'));
  const near = parseNear(c.req.query('near'), c.req.query('radius'));
  const classes = parseClassList(c.req.query('class'));
  if (bbox === 'invalid' || near === 'invalid' || classes === 'invalid') {
    return c.json({ error: 'INVALID_FILTER' }, 400);
  }

  const [stops, classesByStop] = await Promise.all([
    getAllStops(),
    getStopClassesMap(),
  ]);

  const out = [];
  for (const s of stops) {
    // Stops without coords (e.g. station nodes) can't be geo-filtered;
    // skip them entirely when a geo filter is active.
    const hasCoords = s.stop_lat != null && s.stop_lon != null;
    if (bbox && (!hasCoords || !insideBbox(s.stop_lat!, s.stop_lon!, bbox))) continue;
    if (near && (!hasCoords || haversineM(s.stop_lat!, s.stop_lon!, near.lat, near.lon) > near.radius)) continue;
    const cls = classesByStop.get(s.stop_id) ?? [];
    if (classes && !cls.some((c) => classes.includes(c))) continue;
    out.push({
      stop_id: s.stop_id,
      stop_name: s.stop_name,
      stop_desc: s.stop_desc,
      stop_lat: s.stop_lat,
      stop_lon: s.stop_lon,
      location_type: s.location_type,
      parent_station: s.parent_station,
      platform_code: s.platform_code,
      level_id: s.level_id,
      // Vehicle classes the stop's routes belong to. Parent stations
      // inherit from their platform children. Used by the frontend to
      // filter the map by vehicle type without per-stop lookups.
      classes: cls,
    });
  }
  return c.json(out);
});

type Bbox = { west: number; south: number; east: number; north: number };

function parseBbox(q: string | undefined): Bbox | null | 'invalid' {
  if (!q) return null;
  const parts = q.split(',').map((p) => parseFloat(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return 'invalid';
  const [west, south, east, north] = parts;
  if (west >= east || south >= north) return 'invalid';
  return { west, south, east, north };
}

function insideBbox(lat: number, lon: number, b: Bbox): boolean {
  return lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;
}

function parseNear(
  nearQ: string | undefined,
  radiusQ: string | undefined,
): { lat: number; lon: number; radius: number } | null | 'invalid' {
  if (!nearQ && !radiusQ) return null;
  if (!nearQ || !radiusQ) return 'invalid';
  const [latS, lonS] = nearQ.split(',');
  const lat = parseFloat(latS);
  const lon = parseFloat(lonS);
  const radius = parseFloat(radiusQ);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius) || radius <= 0) {
    return 'invalid';
  }
  // Hard cap: nobody legitimately needs a 1000 km radius search; treat
  // pathological values as a request error.
  if (radius > 100_000) return 'invalid';
  return { lat, lon, radius };
}

const VALID_CLASSES: VehicleClass[] = ['tram', 'trolleybus', 'bus', 'metro', 'rail', 'unknown'];
function parseClassList(q: string | undefined): VehicleClass[] | null | 'invalid' {
  if (!q) return null;
  const parts = q.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return 'invalid';
  for (const p of parts) {
    if (!VALID_CLASSES.includes(p as VehicleClass)) return 'invalid';
  }
  return parts as VehicleClass[];
}

// Haversine distance in metres. Same formula as services/geo.ts but
// inlined here to keep the route handler self-contained.
function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_008.8;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

stopsRouter.get('/stops/:stopId', async (c) => {
  await ensureGtfs();
  const stopId = c.req.param('stopId');

  const stop = await getStop(stopId);
  if (!stop) return c.json({ error: 'STOP_NOT_FOUND' }, 404);
  return c.json(stop);
});

/* --------------------------- /api/stops/:id/arrivals ------------------------- */

type ArrivalLine = {
  // Always the GTFS route_id. Frontend uses this to navigate to
  // /api/routes/{id}. Lines info.stb surfaces but our routes table
  // doesn't know about are skipped — emitting an id that can't be
  // resolved downstream would be noise.
  id: string;
  name: string;
  class: VehicleClass;
  color: string;
  direction: number | null;
  direction_name: string | null;
  has_disability: boolean | null;
  operator: string | null;
  capabilities: Capabilities;
  // Up to MAX_PER_LINE upcoming vehicles for this line at this stop:
  // live entries first (sorted by ETA ascending), then schedule entries
  // for what comes after the latest live one. Frontend takes a
  // user-configurable slice (default 4).
  vehicles_upcoming: UpcomingEntry[];
};

type Source = 'live' | 'schedule' | 'both';

function parseSource(q: string | undefined): Source {
  return q === 'live' || q === 'schedule' ? q : 'both';
}

// How far ahead the schedule query looks under horizon mode. Defaults
// to 2 h, capped at 24 h. Client passes seconds; we clamp.
const DEFAULT_HORIZON_S = 2 * 60 * 60;
const MAX_HORIZON_S = 24 * 60 * 60;
// Slack to tolerate clock skew when deciding whether a window includes
// "now" (and so whether live ETAs are meaningful).
const NOW_SLACK_S = 60;

function parseHorizon(q: string | undefined): number {
  if (!q) return DEFAULT_HORIZON_S;
  const n = parseInt(q, 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_HORIZON_S;
  return Math.min(n, MAX_HORIZON_S);
}

type TimeMode =
  | { mode: 'horizon'; horizonSeconds: number }
  | { mode: 'window'; fromUnix: number; toUnix: number };

type TimeModeError =
  | 'INVALID_WINDOW'
  | 'WINDOW_AND_HORIZON_CONFLICT';

// Local-Bucharest midnight (in unix seconds) for the calendar day that
// contains `nowUnix`. Probes the local time-of-day at `nowUnix` and
// subtracts it.
const AGENCY_TZ = 'Europe/Bucharest';
const _localTimeFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: AGENCY_TZ,
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hour12: false,
});
function localMidnightUnix(nowUnix: number): number {
  const parts = Object.fromEntries(
    _localTimeFmt.formatToParts(new Date(nowUnix * 1000)).map((p) => [p.type, p.value]),
  );
  const h = parseInt(parts.hour as string, 10);
  const m = parseInt(parts.minute as string, 10);
  const s = parseInt(parts.second as string, 10);
  return nowUnix - (h * 3600 + m * 60 + s);
}

// "HH:MM" or "HH:MM:SS" → seconds since local midnight (0..86399).
// Returns null on malformed input or out-of-range components.
function parseHmsAsSecondsOfDay(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const sec = m[3] != null ? parseInt(m[3], 10) : 0;
  if (h > 23 || min > 59 || sec > 59) return null;
  return h * 3600 + min * 60 + sec;
}

// Parse the time-mode params. Three caller-facing forms:
//   - no params              → horizon mode, default 2 h from now
//   - ?horizon=<seconds>     → horizon mode, N seconds from now (capped 24 h)
//   - ?from=HH:MM&?to=HH:MM  → window mode, today's [from, to] in
//                              Europe/Bucharest. Inclusive on both ends.
//                              `to <= from` rejected (no cross-midnight).
//                              Past-of-today windows allowed (trip-archive
//                              view); live ETAs become inapplicable in
//                              that case — handled by liveWindowApplicable
//                              at the call site.
// Mixing window and horizon → WINDOW_AND_HORIZON_CONFLICT.
function parseTimeMode(
  fromQ: string | undefined,
  toQ: string | undefined,
  horizonQ: string | undefined,
  nowUnix: number,
): TimeMode | { error: TimeModeError } {
  const hasWindow = fromQ != null || toQ != null;
  const hasHorizon = horizonQ != null;
  if (hasWindow && hasHorizon) return { error: 'WINDOW_AND_HORIZON_CONFLICT' };
  if (!hasWindow) {
    return { mode: 'horizon', horizonSeconds: parseHorizon(horizonQ) };
  }
  if (fromQ == null || toQ == null) return { error: 'INVALID_WINDOW' };
  const fromSod = parseHmsAsSecondsOfDay(fromQ);
  const toSod = parseHmsAsSecondsOfDay(toQ);
  if (fromSod == null || toSod == null) return { error: 'INVALID_WINDOW' };
  if (toSod <= fromSod) return { error: 'INVALID_WINDOW' };
  const midnight = localMidnightUnix(nowUnix);
  return { mode: 'window', fromUnix: midnight + fromSod, toUnix: midnight + toSod };
}

stopsRouter.get('/stops/:stopId/arrivals', async (c) => {
  await ensureGtfs();
  const stopId = c.req.param('stopId');

  const source = parseSource(c.req.query('source'));
  // Live entries carry lat/lon when `with_positions=true`. Default
  // false to keep the side-panel response lean.
  const wantsPositions = c.req.query('with_positions') === 'true';
  // CSV vehicle-class filter (same grammar as /stops?class=). Lines
  // not in the list are skipped before their per-line vehicle fetch,
  // so excluded classes incur no upstream cost.
  const classFilter = parseClassList(c.req.query('class'));
  if (classFilter === 'invalid') return c.json({ error: 'INVALID_CLASS' }, 400);
  const classFilterSet = classFilter ? new Set<VehicleClass>(classFilter) : null;
  const nowUnix = Math.floor(Date.now() / 1000);
  const tm = parseTimeMode(
    c.req.query('from'),
    c.req.query('to'),
    c.req.query('horizon'),
    nowUnix,
  );
  if ('error' in tm) return c.json({ error: tm.error }, 400);

  const windowMin = tm.mode === 'window' ? tm.fromUnix : nowUnix;
  const windowMax = tm.mode === 'window' ? tm.toUnix : nowUnix + tm.horizonSeconds;

  const stop = await getStop(stopId);
  if (!stop) return c.json({ error: 'STOP_NOT_FOUND' }, 404);

  // Live ETAs are only meaningful when the window straddles "now".
  // Horizon mode is always anchored there; explicit window mode passes
  // when now sits inside [from, to] within a clock-skew slack.
  const liveWindowApplicable =
    tm.mode === 'horizon' ||
    (tm.fromUnix <= nowUnix + NOW_SLACK_S && tm.toUnix >= nowUnix - NOW_SLACK_S);
  const wantsInfoStb = source !== 'schedule' && liveWindowApplicable;
  const wantsGtfs = source !== 'live';

  // GTFS parent-station fan-out: stop_times rows hang off the platform
  // children, not the station itself. info.stb's per-stop endpoint
  // accepts the same ids.
  const childStopIds = stop.location_type === '1'
    ? await getChildPlatformStopIds(stopId)
    : [];
  const gtfsStopIds = childStopIds.length > 0 ? childStopIds : [stopId];
  const stbStopIdList = gtfsStopIds;

  const infoStbHealthy = upstreamHealth.isHealthy('info_stb');
  // GTFS-introduced ids (PV1_*, etc.) aren't in info.stb's namespace —
  // it returns 400 on them. Skip those stops on the info.stb side.
  const stbKnowsStop = (id: string) => /^\d+$/.test(id);
  const anyStbKnownStop = gtfsStopIds.some(stbKnowsStop);
  const [stbAggregate, datasetResult, gtfsArrivals] = await Promise.allSettled([
    wantsInfoStb && infoStbHealthy && anyStbKnownStop
      ? Promise.all(stbStopIdList.filter(stbKnowsStop).map(async (id) => {
          try {
            return { stopId: id, raw: await fetchStopArrivals(id) };
          } catch (err) {
            log.warn('stop arrivals: info.stb.ro fetch failed', { stopId: id, err: String(err) });
            return { stopId: id, raw: null as StopArrivalsRaw | null };
          }
        }))
      : Promise.resolve([] as Array<{ stopId: string; raw: StopArrivalsRaw | null }>),
    wantsInfoStb ? fetchDataset() : Promise.resolve([]),
    wantsGtfs
      ? Promise.all(gtfsStopIds.map((id) =>
          getGtfsArrivalsForStop(id, {
            unique: false,
            limit: 60,
            ...(tm.mode === 'window'
              ? { mode: 'window' as const, fromUnix: tm.fromUnix, toUnix: tm.toUnix }
              : { horizonSeconds: tm.horizonSeconds }),
          })
        )).then((arrs) => arrs.flat())
      : Promise.resolve([]),
  ]);

  const stbPerChild = stbAggregate.status === 'fulfilled' ? stbAggregate.value : [];
  const dataset = datasetResult.status === 'fulfilled' ? datasetResult.value : [];
  const gtfsLines = gtfsArrivals.status === 'fulfilled' ? gtfsArrivals.value : [];

  const datasetByThId = indexDatasetByThId(dataset);
  const stopPos: [number, number] = [stop.stop_lat, stop.stop_lon];

  const lines: ArrivalLine[] = [];
  // Track route_id + direction pairs already covered by info.stb.ro so
  // we don't re-emit them as schedule-only entries from GTFS below.
  const coveredRoutes = new Set<string>();
  const routeKey = (rid: string, dir: number | null) => `${rid}|${dir ?? 'x'}`;
  // Dedup info.stb lines across child platforms (same line shows up at
  // each platform of a parent station). Key = `${id}|${direction}`.
  const seenStbLines = new Set<string>();

  // 1. info.stb.ro-sourced lines. Surface-only by policy — metro and
  //    rail are GTFS-only and never enter this loop; if info.stb ever
  //    does return such a line we skip it explicitly below. For
  //    surface vehicles we fan out to /lines/v2/{id}/vehicles/{dir}
  //    to compute up to N live upcoming vehicles, then top up with
  //    GTFS schedule. Multiple per-child results get flattened here;
  //    first occurrence of each (line, direction) wins, the rest
  //    skipped.
  for (const { stopId: childStopId, raw: stb } of stbPerChild) {
  for (const L of stb?.lines ?? []) {
    const cls = classifyInfoStbType(L.type);
    // Drop classes the caller filtered out before paying the per-line
    // Drops classes excluded by the filter before the per-line
    // upstream fetches in computeUpcomingForLine.
    if (classFilterSet && !classFilterSet.has(cls)) continue;
    if (source === 'live' && L.is_timetable) continue;

    const stbKey = `${L.id}|${typeof L.direction === 'number' ? L.direction : 'x'}`;
    if (seenStbLines.has(stbKey)) continue;
    seenStbLines.add(stbKey);

    const caps = capabilitiesFor(cls);

    // Metro/rail are GTFS-only by policy; the phase-2 GTFS pass
    // surfaces them from stop_times.
    if (cls === 'metro' || cls === 'rail') continue;

    let upcoming: UpcomingEntry[] = [];
    {
      const ctx = ctxFromInfoStbLine({
        id: L.id,
        type: L.type,
        direction: L.direction,
        arriving_time: L.arriving_time,
        is_timetable: L.is_timetable,
      });
      try {
        upcoming = await computeUpcomingForLine(stopPos, childStopId, ctx, {
          wantsLive: wantsInfoStb,
          wantsSchedule: wantsGtfs,
          wantsPositions,
          datasetByThId,
          ...(tm.mode === 'window'
            ? { mode: 'window' as const, fromUnix: tm.fromUnix, toUnix: tm.toUnix }
            : { horizonSeconds: tm.horizonSeconds }),
        });
      } catch (err) {
        log.warn('upcoming compute failed', { stopId: childStopId, line: L.id, err: String(err) });
      }
    }

    // Live-only mode: drop schedule entries from the upcoming list.
    if ((source as Source) === 'live') upcoming = upcoming.filter((u) => u.is_live);

    // Resolve info.stb's line id to our route_id. Used both as the
    // exposed id and to mark this (route, direction) covered so the
    // GTFS sweep below skips it. Lines info.stb publishes that don't
    // map to anything in our routes table are skipped — emitting an
    // unresolvable id wouldn't be useful to callers.
    const resolved = await getRouteByInfoStbId(L.id);
    if (!resolved) continue;
    coveredRoutes.add(routeKey(resolved.routeId, typeof L.direction === 'number' ? L.direction : null));

    lines.push({
      id: resolved.routeId,
      name: L.name,
      class: cls,
      color: L.color,
      direction: typeof L.direction === 'number' ? L.direction : null,
      direction_name: L.direction_name ?? null,
      has_disability: L.has_disability ?? null,
      operator: typeof L.organization?.logo === 'string'
        ? (L.organization.logo.match(/\/avl\/([a-z]+)\/logos/)?.[1] ?? null)
        : null,
      capabilities: caps,
      vehicles_upcoming: upcoming,
    });
  }
  }

  // 2. Routes info.stb didn't surface in phase 1. Discovered from GTFS
  //    (the only source that knows which route_ids serve every stop),
  //    then per-route dispatched on mode:
  //      - mode-A (info_stb_line_id != null) — schedule comes from
  //        info.stb's hour-grid via `getTimetable` (stale cache on
  //        outage, empty if cold). NEVER substituted with GTFS schedule.
  //        Live overlay would require another info.stb call which
  //        phase 1 already attempted — if phase 1 didn't surface the
  //        line, info.stb either doesn't track this stop or is sick;
  //        either way no second attempt here.
  //      - mode-B — schedule from GTFS + mo-bi nextArrivals live overlay.
  type GroupKey = string;
  const groups = new Map<GroupKey, typeof gtfsLines>();
  for (const a of gtfsLines) {
    if (coveredRoutes.has(routeKey(a.route_id, a.direction_id))) continue;
    const key = routeKey(a.route_id, a.direction_id);
    const arr = groups.get(key) ?? [];
    arr.push(a);
    groups.set(key, arr);
  }
  // Bulk-resolve each route's info.stb line id (null ⇒ mode-B). Used
  // to dispatch the per-line source decision below.
  const lineIdByRoute = new Map<string, number | null>();
  if (groups.size > 0) {
    const ids = [...new Set([...groups.values()].map((g) => g[0].route_id))];
    const rows = await db.execute<{ route_id: string; info_stb_line_id: number | null }>(sql`
      SELECT route_id, info_stb_line_id FROM ${routesTable}
      WHERE route_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    `);
    for (const r of rows.rows) lineIdByRoute.set(r.route_id, r.info_stb_line_id);
  }

  // mo-bi nextArrivals fan-out for mode-B routes at this stop. Built
  // once before the line loop; each mode-B group looks itself up by
  // (route_short_name, direction). Only runs when live data is wanted
  // AND there's at least one mode-B group that could benefit. Skip
  // entirely otherwise to avoid burning upstream calls.
  type MobiLiveKey = string;
  const mobiLiveByKey = new Map<MobiLiveKey, number>();
  const mobiLiveKey = (name: string, dir: number | null) => `${name}|${dir ?? 'x'}`;
  const hasModeBGroup = [...groups.values()].some(
    (g) => lineIdByRoute.get(g[0].route_id) == null,
  );
  if (wantsInfoStb && hasModeBGroup) {
    const mobiResults = await Promise.allSettled(
      gtfsStopIds.map((id) => fetchNextArrivals(id)),
    );
    for (const r of mobiResults) {
      if (r.status !== 'fulfilled') continue;
      for (const L of r.value.lines ?? []) {
        const atRaw = L.arrivingTime;
        const at = typeof atRaw === 'number'
          ? atRaw
          : parseInt(String(atRaw ?? ''), 10);
        if (!Number.isFinite(at) || at < 0) continue;
        const dirRaw = L.direction;
        const dir: 0 | 1 | null =
          dirRaw === 0 || dirRaw === '0' ? 0 :
          dirRaw === 1 || dirRaw === '1' ? 1 :
          null;
        if (dir == null) continue;
        const key = mobiLiveKey(String(L.name), dir);
        const existing = mobiLiveByKey.get(key);
        if (existing == null || at < existing) {
          mobiLiveByKey.set(key, at);
        }
      }
    }
  }

  const todayYmd = todayLocalYmd();

  for (const [, group] of groups) {
    const head = group[0];
    // Same class filter the phase-1 loop applies, mirrored here for
    // the GTFS-discovered routes phase 1 didn't cover.
    if (classFilterSet && !classFilterSet.has(head.class)) continue;
    const caps = capabilitiesFor(head.class);
    const lineId = lineIdByRoute.get(head.route_id) ?? null;
    const isModeA = lineId != null;

    // Don't surface mode-A (info.stb-mapped) lines at stops info.stb
    // doesn't know about — the live overlay would otherwise pin one
    // of the line's live vehicles to a stop that's only in the GTFS
    // catalog, and the schedule lookup would 400-spam upstream.
    // Mode-B lines (GTFS+mo-bi sourced) are fine here.
    if (isModeA && !anyStbKnownStop) continue;

    let vehiclesUpcoming: UpcomingEntry[];

    if (isModeA) {
      // Mode-A: schedule entries come from info.stb's hour-grid cache.
      // GTFS is never substituted as a schedule source for mode-A —
      // when info.stb has no cached timetable for (line, stop, dir),
      // we emit zero schedule entries.
      //
      // Live entries: info.stb's per-stop /lines/stops endpoint is
      // patchy and sometimes misses lines it tracks elsewhere, so we
      // can't rely on phase 1 to surface every mode-A line at every
      // stop. Independently compute live vehicles here via
      // `computeUpcomingForLine` (wantsLive only) — it ranks
      // info.stb-reported vehicles by distance along the route shape
      // and emits per-vehicle ETAs. Health-gated inside the function;
      // when info.stb is sick, returns []. No GTFS substitution.
      //
      // Parent stations fan out across their platforms for the
      // schedule lookup (each platform has its own (line, stop, dir)
      // timetable); the live computation uses the parent's coordinates
      // and any platform's id (the per-stop id is only used for the
      // schedule branch we're skipping in this call).
      const dir: 0 | 1 | null =
        head.direction_id === 0 || head.direction_id === 1
          ? (head.direction_id as 0 | 1)
          : null;
      // Schedule lookup hits info.stb's hour-grid endpoint (the only
      // schedule source we honour for mode-A). Skip it when the caller
      // asked for live-only — no schedule wanted means no reason to
      // pay for the timetable fetch.
      const istbScheduleEntries: UpcomingEntry[] = [];
      if (dir != null && wantsGtfs) {
        const allTimes: number[] = [];
        for (const psid of gtfsStopIds) {
          const tt = await getTimetable(lineId!, psid, dir);
          if (!tt) continue;
          const anchor = tt.degraded ? todayYmd : tt.cachedAtDate;
          allTimes.push(...projectTimetableToWindow(tt.payload, anchor, windowMin, windowMax));
        }
        allTimes.sort((a, b) => a - b);
        for (const t of allTimes) {
          istbScheduleEntries.push({
            arriving_time: t - nowUnix,
            arriving_unix: t,
            is_live: false,
          });
        }
      }

      // Live overlay hits info.stb's /vehicles endpoint. Skip when the
      // caller asked for schedule-only — that was the single biggest
      // hole in the source filter (this branch used to fire regardless,
      // so source='schedule' still triggered upstream live calls).
      let istbLiveEntries: UpcomingEntry[] = [];
      if (dir != null && wantsInfoStb) {
        try {
          istbLiveEntries = await computeUpcomingForLine(
            stopPos,
            gtfsStopIds[0] ?? stop.stop_id,
            { infoStbId: lineId!, cls: head.class, direction: dir, upstreamLiveEta: null },
            {
              wantsLive: true,
              wantsSchedule: false,
              wantsPositions,
              datasetByThId,
              ...(tm.mode === 'window'
                ? { mode: 'window' as const, fromUnix: tm.fromUnix, toUnix: tm.toUnix }
                : { horizonSeconds: tm.horizonSeconds }),
            },
          );
        } catch (err) {
          log.warn('phase-2 mode-A live overlay failed', {
            routeId: head.route_id, lineId, dir, err: String(err),
          });
        }
      }

      // Merge: live first, schedule after, dropping schedule entries
      // within DUP_WINDOW of the latest live ETA (same physical run,
      // two sources). Only the lead live entry has a non-null
      // arriving_time — the rest are time-less and don't gate.
      const DUP_WINDOW = 30;
      let latestLiveEta = -Infinity;
      for (const e of istbLiveEntries) {
        if (e.arriving_time != null && e.arriving_time > latestLiveEta) {
          latestLiveEta = e.arriving_time;
        }
      }
      const lastLiveAt = Number.isFinite(latestLiveEta) ? latestLiveEta + DUP_WINDOW : 0;
      vehiclesUpcoming = [
        ...istbLiveEntries,
        ...istbScheduleEntries.filter((s) => s.arriving_time != null && s.arriving_time > lastLiveAt),
      ];
    } else {
      // Mode-B: schedule from GTFS + mo-bi live overlay.
      vehiclesUpcoming = group.map((a) => ({
        arriving_time: a.arriving_time,
        arriving_unix: a.arriving_unix,
        is_live: false,
        trip_id: a.trip_id,
      }));
      const liveEta = mobiLiveByKey.get(mobiLiveKey(head.route_short_name, head.direction_id));
      if (liveEta != null) {
        const liveAbs = nowUnix + liveEta;
        if (liveAbs >= windowMin && liveAbs <= windowMax) {
          const DUP_WINDOW = 60;
          vehiclesUpcoming = [
            { arriving_time: liveEta, arriving_unix: liveAbs, is_live: true },
            ...vehiclesUpcoming.filter(
              (u) => u.arriving_time == null || Math.abs(u.arriving_time - liveEta) > DUP_WINDOW,
            ),
          ];
        }
      }
    }

    // Live-only mode: drop the schedule tail.
    if (source === 'live') vehiclesUpcoming = vehiclesUpcoming.filter((u) => u.is_live);

    lines.push({
      id: head.route_id,
      name: head.route_short_name,
      class: head.class,
      color: head.route_color,
      direction: head.direction_id,
      direction_name: head.trip_headsign,
      has_disability: null,
      operator: head.class === 'metro' ? 'metrorex' : null,
      capabilities: caps,
      vehicles_upcoming: vehiclesUpcoming,
    });
  }

  // Stable order: by class (metro first), then arriving_time ascending,
  // then name. Frontend can re-sort if it wants something else.
  const classOrder: Record<VehicleClass, number> = {
    metro: 0, rail: 1, tram: 2, trolleybus: 3, bus: 4, unknown: 5,
  };
  lines.sort((a, b) => {
    const c = classOrder[a.class] - classOrder[b.class];
    if (c !== 0) return c;
    const at = a.vehicles_upcoming[0]?.arriving_time ?? Number.POSITIVE_INFINITY;
    const bt = b.vehicles_upcoming[0]?.arriving_time ?? Number.POSITIVE_INFINITY;
    if (at !== bt) return at - bt;
    return a.name.localeCompare(b.name);
  });

  return c.json({
    stop: {
      stop_id: stop.stop_id,
      stop_name: stop.stop_name,
      stop_desc: stop.stop_desc,
      stop_lat: stop.stop_lat,
      stop_lon: stop.stop_lon,
    },
    source,
    // Echo the resolved time window in absolute unix seconds. `now_unix`
    // lets clients reconcile their own clock with the server's without
    // needing a separate /time endpoint.
    now_unix: nowUnix,
    from_unix: windowMin,
    to_unix: windowMax,
    lines,
  });
});
