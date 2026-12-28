// Stop endpoints. All stop_ids are GTFS-native — surface, metro and
// rail share one id space sourced from TPBI's GTFS feed.

import { Hono } from 'hono';
import { etag } from 'hono/etag';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import {
  ensureGtfs,
  getAllStops,
  getStop,
  getChildPlatformStopIds,
  getStopClassesMap,
  getRegionalBusOnlyStops,
  getStopMetroLines,
} from '../services/gtfs.js';
import { fetchStopArrivals, type StopArrivalsRaw } from '../services/stbInfo.js';
import { getGtfsArrivalsForStop, getGtfsScheduleTimes } from '../services/gtfsArrivals.js';
import {
  computeUpcomingForLine,
  comingInAtEnd,
  LOOK_BACK_S,
  timesAtEnd,
  waitingAtStart,
  ctxFromInfoStbLine,
  getRouteByInfoStbId,
  type UpcomingEntry,
} from '../services/stopUpcoming.js';
import { fetchDataset, fetchNextArrivals, indexDatasetByThId } from '../services/mobi.js';
import * as upstreamHealth from '../services/upstreamHealth.js';
import { getTimetable, localWallToUnix, timetableTimesInWindow, todayLocalYmd } from '../services/istbTimetableSync.js';
import {
  classifyInfoStbType,
  classifyRouteType,
  capabilitiesFor,
  getPolicy,
  type VehicleClass,
  type Capabilities,
} from '../services/dataPolicy.js';
import { inLineTurn } from '../services/lineTurns.js';
import { log } from '../log.js';
import { groupOfRoute, type RouteGroupInfo } from '../services/routeOverrides.js';
import { gtfsStandIns, isInfoStbStop, movedStops } from '../services/stopCatalog.js';

export const stopsRouter = new Hono();

// The stop catalog is ~1 MB (126 KB gzipped) and changes only with a
// GTFS refresh. Browsers keep it 5 minutes, then ask again with its
// ETag and get a bodiless 304 while it's unchanged; past that they may
// show the copy they have while fetching a fresh one. Weak, so the tag
// survives nginx gzipping the body.
stopsRouter.use('/stops', etag({ weak: true }));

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

  const [stops, classesByStop, regionalBusOnly, metroLines] = await Promise.all([
    getAllStops(),
    getStopClassesMap(),
    getRegionalBusOnlyStops(),
    getStopMetroLines(),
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
      // Present (true) only when every bus serving the stop is a
      // regional line; the map colours those stops purple.
      ...(regionalBusOnly.has(s.stop_id) ? { regional_bus_only: true } : {}),
      // Metro lines calling here ("M1", "M3"), for metro stops only; the
      // map draws a station in its lines' colours.
      ...(metroLines.has(s.stop_id) ? { metro_lines: metroLines.get(s.stop_id) } : {}),
    });
  }
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
  return c.json(out);
});

type Bbox = { west: number; south: number; east: number; north: number };

// GTFS stores route colours bare ("BE1622"); info.stb's own lines come
// with the '#'. Arrivals mixes both, so give every line the same form.
function hexColor(c: string): string {
  return c && !c.startsWith('#') ? `#${c}` : c;
}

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

// Old GTFS stop ids → the info.stb stop that replaced each, so the app
// can move favourites saved under them (services/stopCatalog).
stopsRouter.get('/stops/moved', async (c) => {
  c.header('Cache-Control', 'public, max-age=300');
  return c.json(await movedStops());
});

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
  // The split line this route belongs to (M5), so the app can show its
  // branches as one line. null for every other route.
  group?: RouteGroupInfo | null;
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

// A line with nothing live and its next timetabled arrival further off
// than this has no vehicle worth following yet (the night lines all
// evening), so info.stb is not asked for its /vehicles. Each such call
// costs a few hundred ms, one line after another: at Piata Unirii 1 in
// the evening, 22 of its 33 lines were night lines, and the stop took
// half a minute. The line's timetable is still listed.
const NO_LIVE_SOON_S = 60 * 60;

// Whether info.stb's own listing for a line at this stop rules out a
// vehicle arriving soon: no live ETA, and a first timetabled one past
// NO_LIVE_SOON_S. A listing with no times at all rules nothing out.
function nothingLiveSoon(L: NonNullable<StopArrivalsRaw['lines']>[number]): boolean {
  if (typeof L.arriving_time === 'number' && !L.is_timetable) return false;
  const times = L.arriving_times ?? [];
  if (times.some((t) => !t.is_timetable)) return false;
  const next = Math.min(...times.map((t) => t.sec), L.arriving_time ?? Infinity);
  return Number.isFinite(next) && next > NO_LIVE_SOON_S;
}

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

// A time of day today in Bucharest, in unix seconds, with the offset in
// force at that time (right on the two clock-change days too).
const atToday = (sod: number) =>
  localWallToUnix(todayLocalYmd(), Math.floor(sod / 3600), Math.floor(sod / 60) % 60) + (sod % 60);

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
  return { mode: 'window', fromUnix: atToday(fromSod), toUnix: atToday(toSod) };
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
  );
  if ('error' in tm) return c.json({ error: tm.error }, 400);

  const windowMin = tm.mode === 'window' ? tm.fromUnix : nowUnix;
  const windowMax = tm.mode === 'window' ? tm.toUnix : nowUnix + tm.horizonSeconds;

  // An old GTFS id comes back as the info.stb stop that replaced it
  // (services/stopCatalog).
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
    ? await getChildPlatformStopIds(stop.stop_id)
    : [];
  const gtfsStopIds = childStopIds.length > 0 ? childStopIds : [stop.stop_id];

  const infoStbHealthy = upstreamHealth.isHealthy('info_stb');
  // info.stb's stops are asked as they are. Before the first sweep left
  // them in the database, GTFS's all-digit ids are its own; the
  // GTFS-introduced ones (PV1_*, etc.) return 400 there.
  const onInfoStb = await isInfoStbStop(stop.stop_id);
  const stbStopIdList = onInfoStb
    ? [stop.stop_id]
    : gtfsStopIds.filter((id) => /^\d+$/.test(id));
  const anyStbKnownStop = stbStopIdList.length > 0;
  const [stbAggregate, datasetResult, gtfsArrivals] = await Promise.allSettled([
    wantsInfoStb && infoStbHealthy && anyStbKnownStop
      ? Promise.all(stbStopIdList.map(async (id) => {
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
            // All lines' rows share it: at a busy stop 60 covered about
            // half an hour and a regional bus further out lost its card.
            limit: 1000,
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
  const stbKnownGtfsStopIds = stbStopIdList;

  const datasetByThId = indexDatasetByThId(dataset);
  const stopPos: [number, number] = [stop.stop_lat, stop.stop_lon];

  // Authoritative (lineId, direction) → does the per-route stop list
  // include this stop. info.stb's /lines/stops can lag the per-route
  // list during a deviation; the per-route list wins when set.
  // Unset = no route_stops data yet, fall through to /lines/stops.
  const stbMembership = new Map<string, boolean>();
  if (stbKnownGtfsStopIds.length > 0) {
    const rows = await db.execute<{
      info_stb_line_id: number;
      direction: number;
      includes_stop: boolean;
    }>(sql`
      SELECT r.info_stb_line_id, rs.direction,
             EXISTS(
               SELECT 1 FROM jsonb_array_elements(rs.stops) e
               WHERE e->>'stop_id' IN (${sql.join(stbKnownGtfsStopIds.map((i) => sql`${i}`), sql`, `)})
             ) AS includes_stop
      FROM route_stops rs
      JOIN routes r ON r.route_id = rs.route_id
      WHERE r.info_stb_line_id IS NOT NULL
    `);
    for (const row of rows.rows) {
      stbMembership.set(`${row.info_stb_line_id}|${row.direction}`, row.includes_stop);
    }
  }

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
  //    skipped. The lines are worked out together (lineTurns) and
  //    listed in info.stb's order.
  const stbLines: Array<Promise<ArrivalLine | null>> = [];
  for (const { stopId: childStopId, raw: stb } of stbPerChild) {
  for (const L of stb?.lines ?? []) {
    const cls = classifyInfoStbType(L.type);
    // Drop classes the caller filtered out before paying the per-line
    // Drops classes excluded by the filter before the per-line
    // upstream fetches in computeUpcomingForLine.
    if (classFilterSet && !classFilterSet.has(cls)) continue;
    if (source === 'live' && L.is_timetable) continue;

    // route_stops reconciliation: /lines/stop's direction is sometimes
    // out of sync with the per-route stop list. If the reported
    // direction doesn't include this stop but the other direction
    // does, rewrite to the matching one — same live ETAs, correct
    // direction. If neither direction includes the stop, the line
    // truly doesn't serve it anymore — drop.
    let effectiveDir: number | null = typeof L.direction === 'number' ? L.direction : null;
    if (effectiveDir != null) {
      const here = stbMembership.get(`${L.id}|${effectiveDir}`);
      if (here === false) {
        const other: 0 | 1 = effectiveDir === 0 ? 1 : 0;
        if (stbMembership.get(`${L.id}|${other}`) === true) {
          effectiveDir = other;
        } else if (here === false) {
          // explicit `false` (data exists, doesn't include) — drop
          continue;
        }
      }
    }

    const stbKey = `${L.id}|${effectiveDir ?? 'x'}`;
    if (seenStbLines.has(stbKey)) continue;
    seenStbLines.add(stbKey);

    const caps = capabilitiesFor(cls);

    // Metro/rail are GTFS-only by policy; the phase-2 GTFS pass
    // surfaces them from stop_times.
    if (cls === 'metro' || cls === 'rail') continue;

    stbLines.push(inLineTurn(async () => {
    let upcoming: UpcomingEntry[] = [];
    {
      const ctx = ctxFromInfoStbLine(
        {
          id: L.id,
          type: L.type,
          direction: effectiveDir ?? L.direction,
          arriving_time: L.arriving_time,
          is_timetable: L.is_timetable,
        },
        L.arriving_times ?? null,
      );
      try {
        upcoming = await computeUpcomingForLine(stopPos, childStopId, ctx, {
          wantsLive: wantsInfoStb && !nothingLiveSoon(L),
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
    if (!resolved) return null;
    return {
      id: resolved.routeId,
      name: L.name,
      class: cls,
      color: L.color,
      direction: effectiveDir,
      direction_name: L.direction_name ?? null,
      has_disability: L.has_disability ?? null,
      operator: resolved.operator,
      capabilities: caps,
      vehicles_upcoming: upcoming,
    };
    }));
  }
  }
  for (const line of await Promise.all(stbLines)) {
    if (!line) continue;
    coveredRoutes.add(routeKey(line.id, line.direction));
    lines.push(line);
  }

  // 2. Routes phase 1 didn't surface. Discovery is split by mode and
  //    the two sources are NEVER blended:
  //      - mode-A from `route_stops` (info.stb's per-direction stop list)
  //        Authoritative for "does this route currently serve this stop",
  //        including deviations: when a route is rerouted, info.stb drops
  //        the affected stops from its list and route_stops mirrors that.
  //        GTFS stop_times would still claim the route serves the
  //        deviated stop, so using it here re-introduces wrongness.
  //      - mode-B from GTFS stop_times. Info.stb doesn't carry these
  //        routes at all (today: a handful of regional PV1 lines), so
  //        GTFS is the only source that knows them.

  // Resolve info_stb_line_id for every route GTFS knows at this stop.
  // Drives the mode-A/mode-B partition of gtfsLines below.
  const lineIdByRoute = new Map<string, number | null>();
  if (gtfsLines.length > 0) {
    const ids = [...new Set(gtfsLines.map((a) => a.route_id))];
    const rows = await db.execute<{ route_id: string; info_stb_line_id: number | null }>(sql`
      SELECT route_id, info_stb_line_id FROM ${routesTable}
      WHERE route_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    `);
    for (const r of rows.rows) lineIdByRoute.set(r.route_id, r.info_stb_line_id);
  }

  // mode-A discovery: route_stops index. Direction-name is taken from
  // the direction's last stop (info.stb's own headsign convention).
  // Routes not yet swept (cold cache) won't surface here; the comparator
  // catches them on the next pass.
  type StbModeAGroup = {
    route_id: string;
    direction_id: 0 | 1;
    info_stb_line_id: number;
    route_short_name: string;
    route_color: string;
    class: VehicleClass;
    direction_name: string | null;
  };
  const stbModeAGroups: StbModeAGroup[] = [];
  if (stbKnownGtfsStopIds.length > 0) {
    const rows = await db.execute<{
      route_id: string;
      direction: number;
      info_stb_line_id: number;
      route_short_name: string;
      route_color: string;
      route_type: string;
      destination: string | null;
    }>(sql`
      SELECT rs.route_id, rs.direction,
             r.info_stb_line_id, r.route_short_name, r.route_color, r.route_type,
             (rs.stops -> (jsonb_array_length(rs.stops) - 1) ->> 'stop_name') AS destination
      FROM route_stops rs
      JOIN routes r ON r.route_id = rs.route_id
      WHERE r.info_stb_line_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(rs.stops) e
          WHERE e->>'stop_id' IN (${sql.join(stbKnownGtfsStopIds.map((i) => sql`${i}`), sql`, `)})
        )
    `);
    for (const r of rows.rows) {
      if (r.direction !== 0 && r.direction !== 1) continue;
      if (coveredRoutes.has(routeKey(r.route_id, r.direction))) continue;
      stbModeAGroups.push({
        route_id: r.route_id,
        direction_id: r.direction,
        info_stb_line_id: r.info_stb_line_id,
        route_short_name: r.route_short_name,
        route_color: r.route_color,
        class: classifyRouteType(r.route_type),
        direction_name: r.destination,
      });
    }
  }

  // mode-B groups from gtfsLines, restricted to routes info.stb doesn't
  // carry. Keeping mode-A entries here would re-introduce the mixing
  // the project explicitly forbids.
  type GroupKey = string;
  const modeBGroups = new Map<GroupKey, typeof gtfsLines>();
  for (const a of gtfsLines) {
    if (lineIdByRoute.get(a.route_id) != null) continue;
    if (coveredRoutes.has(routeKey(a.route_id, a.direction_id))) continue;
    const key = routeKey(a.route_id, a.direction_id);
    const arr = modeBGroups.get(key) ?? [];
    arr.push(a);
    modeBGroups.set(key, arr);
  }

  // mo-bi nextArrivals fan-out for mode-B routes only. Skip the upstream
  // calls entirely when there are no mode-B groups to feed.
  type MobiLiveKey = string;
  const mobiLiveByKey = new Map<MobiLiveKey, number>();
  const mobiLiveKey = (name: string, dir: number | null) => `${name}|${dir ?? 'x'}`;
  // Skip the per-stop mo-bi calls too while that upstream is sick: each
  // one costs its 5 s timeout, and it only adds a live ETA to the
  // handful of regional lines info.stb does not carry.
  if (wantsInfoStb && modeBGroups.size > 0 && upstreamHealth.isHealthy('mo_bi')) {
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

  // mode-A processing: info.stb hour-grid schedule (no live overlay, below).
  // No GTFS substitution at any step.
  const modeALines = await Promise.all(stbModeAGroups.map((g) => inLineTurn(async (): Promise<ArrivalLine | null> => {
    if (classFilterSet && !classFilterSet.has(g.class)) return null;
    const caps = capabilitiesFor(g.class);

    // Schedule from info.stb hour-grid. Parent stations fan out across
    // platforms (each has its own (line, stop, dir) timetable). Skipped
    // entirely when caller asked for live-only.
    const istbScheduleEntries: UpcomingEntry[] = [];
    // The times just gone by too: a vehicle still waiting may be late for one.
    const past: number[] = [];
    const readFrom = Math.min(windowMin, nowUnix - LOOK_BACK_S);
    if (wantsGtfs) {
      let allTimes: number[] = [];
      // Empty grid on every platform = info.stb has no schedule to give
      // for a stop its own route_stops list says this line serves. Only
      // then does the local GTFS timetable stand in: at the same stop, or
      // the GTFS stops that moved to it (services/stopCatalog).
      let gridPresent = false;
      for (const psid of stbStopIdList) {
        const tt = await getTimetable(g.info_stb_line_id, psid, g.direction_id, { staleOk: true });
        if (!tt) continue;
        if (tt.payload.hours.length > 0) gridPresent = true;
        // Tomorrow, with no timetable of its kind kept yet: GTFS's.
        const gtfsFor = async (from: number, to: number) => {
          const out: number[] = [];
          for (const id of onInfoStb ? await gtfsStandIns(stop.stop_id) : gtfsStopIds) {
            out.push(...await getGtfsScheduleTimes(id, g.route_id, g.direction_id, from, to));
          }
          return out;
        };
        allTimes.push(...await timetableTimesInWindow(g.info_stb_line_id, psid, g.direction_id, tt, readFrom, windowMax, gtfsFor));
      }
      if (gridPresent) {
        allTimes = await timesAtEnd(allTimes, stopPos, stbStopIdList[0], g.info_stb_line_id, g.direction_id, g.route_id, readFrom, windowMax);
      } else {
        for (const psid of onInfoStb ? await gtfsStandIns(stop.stop_id) : gtfsStopIds) {
          allTimes.push(
            ...await getGtfsScheduleTimes(psid, g.route_id, g.direction_id, readFrom, windowMax),
          );
        }
      }
      allTimes.sort((a, b) => a - b);
      for (const t of allTimes) {
        if (t < nowUnix) past.push(t);
        if (t < windowMin) continue;
        istbScheduleEntries.push({
          arriving_time: t - nowUnix,
          arriving_unix: t,
          is_live: false,
        });
      }
    }

    // info.stb doesn't list these lines at this stop, so it gives no ETA
    // to pair with their vehicles. Across 119 stops every such line either
    // starts or ends at the stop. So they list their timetable, plus the
    // vehicles waiting at the start of the line to make it
    // (waitingAtStart) and those coming in to its end (comingInAtEnd):
    // 627 at M Nicolae Teclu, where the stop showed neither.
    let vehiclesUpcoming: UpcomingEntry[] = istbScheduleEntries;
    if (wantsInfoStb) {
      const ctx = { infoStbId: g.info_stb_line_id, cls: g.class, direction: g.direction_id };
      const timeOpts = tm.mode === 'window'
        ? { mode: 'window' as const, fromUnix: tm.fromUnix, toUnix: tm.toUnix }
        : { horizonSeconds: tm.horizonSeconds };
      vehiclesUpcoming = await waitingAtStart(vehiclesUpcoming, stopPos, ctx, g.route_id, { wantsPositions, datasetByThId }, past)
        .then((rows) => comingInAtEnd(rows, stopPos, stbStopIdList[0] ?? stop.stop_id, ctx, g.route_id, { wantsLive: true, wantsSchedule: false, wantsPositions, datasetByThId, ...timeOpts }, past))
        .catch(() => istbScheduleEntries);
    }

    // Drop empty mode-A lines. Unlike mode-B (where the group exists
    // only if GTFS had an upcoming arrival), route_stops-driven mode-A
    // can surface lines outside their operating hours; an empty tile
    // there is just noise.
    if (vehiclesUpcoming.length === 0) return null;

    if (source === 'live') vehiclesUpcoming = vehiclesUpcoming.filter((u) => u.is_live);

    return {
      id: g.route_id,
      name: g.route_short_name,
      class: g.class,
      color: hexColor(g.route_color),
      direction: g.direction_id,
      direction_name: g.direction_name,
      has_disability: null,
      operator: g.class === 'metro' ? 'metrorex' : null,
      capabilities: caps,
      vehicles_upcoming: vehiclesUpcoming,
    };
  })));
  for (const line of modeALines) if (line) lines.push(line);

  // mode-B processing: GTFS schedule + mo-bi live overlay.
  for (const [, group] of modeBGroups) {
    const head = group[0];
    if (classFilterSet && !classFilterSet.has(head.class)) continue;
    const caps = capabilitiesFor(head.class);

    let vehiclesUpcoming: UpcomingEntry[] = group.map((a) => ({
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

    if (source === 'live') vehiclesUpcoming = vehiclesUpcoming.filter((u) => u.is_live);

    lines.push({
      id: head.route_id,
      name: head.route_short_name,
      class: head.class,
      color: hexColor(head.route_color),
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
      stop_id: stopId,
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
    // info.stb, the live source for trams, trolleybuses and buses, gave
    // nothing for this stop: skipped while marked down, or every call
    // failed. Its lines then show only their timetable, and the app says
    // so. null when it answered, or nothing here depends on it.
    primary_down: wantsInfoStb && anyStbKnownStop
      && lines.some((l) => getPolicy(l.class).stopArrivals === 'info_stb')
      && (!infoStbHealthy || (stbPerChild.length > 0 && stbPerChild.every((x) => x.raw == null)))
      ? { source: 'info_stb', backup: 'timetable' }
      : null,
    lines: lines.map((l) => ({ ...l, group: groupOfRoute(l.id) })),
  });
});
