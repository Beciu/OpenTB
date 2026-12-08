import crypto from 'node:crypto';
import { unzip } from 'fflate';
import { parse as parseCsv } from 'csv-parse/sync';
import cron from 'node-cron';
import { sql, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { log } from '../log.js';
import { db } from '../db/client.js';
import * as upstreamHealth from './upstreamHealth.js';
import {
  stops as stopsTable,
  infoStbStops as infoStbStopsTable,
  stopMoves as stopMovesTable,
  routes as routesTable,
  trips as tripsTable,
  stopTimes as stopTimesTable,
  shapePoints as shapePointsTable,
  calendar as calendarTable,
  calendarDates as calendarDatesTable,
  routeShapeDirections as routeShapeDirectionsTable,
  routePolyline as routePolylineTable,
  routeStops as routeStopsTable,
  seedMeta,
} from '../db/schema.js';
import { applyRouteSplits, sourceRouteIds } from './routeOverrides.js';
import { classifyRouteType, type VehicleClass } from './dataPolicy.js';
import { driftedRoutes, readStbGtfs } from './stbGtfs.js';
import { mergeStb } from './stbGtfsMerge.js';
import type { LatLon } from './geo.js';

let inFlight: Promise<void> | null = null;
// Once ensureGtfs() proves the DB has data + splits applied, we never
// need to re-check within this process. Skips a SELECT count(*) + a log
// line on every API request.
let gtfsReady = false;

async function getStoredHash(): Promise<string | null> {
  const rows = await db.select().from(seedMeta).where(eq(seedMeta.id, 1)).limit(1);
  return rows[0]?.gtfsZipSha256 ?? null;
}

async function setStoredHash(hash: string): Promise<void> {
  await db
    .insert(seedMeta)
    .values({ id: 1, gtfsZipSha256: hash })
    .onConflictDoUpdate({
      target: seedMeta.id,
      set: { gtfsZipSha256: hash, updatedAt: new Date() },
    });
}

// Download the zip into memory and hash it. We never touch disk — the
// hash recorded in seed_meta replaces the old on-disk cache. If the new
// hash matches what we last wrote, the caller can short-circuit.
async function downloadZip(): Promise<{ buf: Uint8Array; hash: string; storedHash: string | null }> {
  log.info('downloading GTFS zip', { url: config.gtfsZipUrl });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.upstreamTimeoutMs * 4);
  try {
    let res: Response;
    try {
      res = await fetch(config.gtfsZipUrl, { signal: ctrl.signal });
    } catch (err) {
      upstreamHealth.recordFailure('gtfs', err);
      throw err;
    }
    if (!res.ok) {
      const err = new Error(`GTFS download failed: ${res.status}`);
      upstreamHealth.recordFailure('gtfs', err);
      throw err;
    }
    const buf = await readCapped(res, MAX_ZIP_BYTES);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const storedHash = await getStoredHash();
    upstreamHealth.recordSuccess('gtfs');
    return { buf, hash, storedHash };
  } finally {
    clearTimeout(timer);
  }
}

// Caps on the GTFS zip (the real one is ~9 MB, ~76 MB unpacked): a bad
// or tampered file must fail the refresh, not take the server's memory.
const MAX_ZIP_BYTES = 150 * 1024 * 1024;
const MAX_ENTRY_BYTES = 400 * 1024 * 1024;
const MAX_TOTAL_BYTES = 800 * 1024 * 1024;

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error('GTFS zip too large');
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw new Error('GTFS zip too large');
    parts.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function unzipFiles(buf: Uint8Array, names: string[]): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    let total = 0;
    let tooBig = '';
    const filter = (file: { name: string; originalSize: number }) => {
      if (!names.includes(file.name)) return false;
      total += file.originalSize;
      if (file.originalSize > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES) { tooBig ||= file.name; return false; }
      return true;
    };
    unzip(buf, { filter }, (err, files) => {
      if (err) return reject(err);
      if (tooBig) return reject(new Error(`GTFS entry too large: ${tooBig}`));
      resolve(files as Record<string, Uint8Array>);
    });
  });
}

/* -------------------------- Bulk insert helper --------------------------- */

// Postgres has a 65 535 placeholder limit per statement. Drizzle's parameter
// count = (column count) × (rows in batch), so we chunk by row count.
//
// `tx` and `table` are typed loosely on purpose: the function is called with
// either the top-level `db` or a Drizzle transaction handle, and across
// multiple table types. Strict typing here just forces ceremony at call-
// sites without buying any extra safety in this internal helper.
async function bulkInsert<T extends Record<string, unknown>>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any,
  rows: T[],
  columnsPerRow: number,
): Promise<void> {
  if (rows.length === 0) return;
  const maxParams = 60_000;
  const batchSize = Math.max(1, Math.floor(maxParams / columnsPerRow));
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    await tx.insert(table).values(slice);
  }
}

/* ------------------------------ The big refresh ------------------------------ */

export async function refreshGtfs(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const { buf, hash: tpbiHash, storedHash } = await downloadZip();
      // STB's one-time copy and the lines it no longer matches are part
      // of what was loaded: a change to either reloads like a new feed.
      const stb = readStbGtfs();
      const drifted = driftedRoutes();
      const hash = stb
        ? crypto.createHash('sha256').update(`${tpbiHash}|${stb.hash}|${[...drifted].sort().join(',')}`).digest('hex')
        : tpbiHash;
      if (storedHash && storedHash === hash) {
        log.info('GTFS zip unchanged (hash matches DB), skipping parse', { hash });
        return;
      }

      const t0 = Date.now();
      const files = await unzipFiles(buf, [
        'stops.txt',
        'routes.txt',
        'shapes.txt',
        'trips.txt',
        'stop_times.txt',
        'calendar.txt',
        'calendar_dates.txt',
      ]);

      if (!files['stops.txt']) throw new Error('stops.txt missing in GTFS zip');
      if (!files['routes.txt']) throw new Error('routes.txt missing in GTFS zip');
      if (!files['shapes.txt']) throw new Error('shapes.txt missing in GTFS zip');

      const dec = new TextDecoder('utf8');
      const csv = (raw: Uint8Array) =>
        parseCsv(dec.decode(raw), { columns: true, skip_empty_lines: true }) as Array<Record<string, string>>;

      // Parse outside the transaction — only the writes need to be atomic.
      let stops = csv(files['stops.txt']).map((r) => ({
        stopId: (r.stop_id ?? '').trim(),
        stopName: r.stop_name ?? '',
        stopDesc: r.stop_desc ?? '',
        stopLat: r.stop_lat ? parseFloat(r.stop_lat) : null,
        stopLon: r.stop_lon ? parseFloat(r.stop_lon) : null,
        locationType: r.location_type ?? '',
        parentStation: r.parent_station ?? '',
        platformCode: r.platform_code ?? null,
        levelId: r.level_id ?? null,
      })).filter((s) => s.stopId);

      const routes = csv(files['routes.txt']).map((r) => ({
        routeId: (r.route_id ?? '').trim(),
        routeShortName: r.route_short_name ?? '',
        routeLongName: r.route_long_name ?? '',
        routeColor: r.route_color ?? '',
        routeType: r.route_type ?? '',
      })).filter((r) => r.routeId);

      const shapeRows = csv(files['shapes.txt']);
      let shapePoints = shapeRows.map((r) => ({
        shapeId: r.shape_id,
        seq: parseInt(r.shape_pt_sequence ?? '0', 10),
        lat: parseFloat(r.shape_pt_lat),
        lon: parseFloat(r.shape_pt_lon),
      })).filter(
        (s) => s.shapeId && Number.isFinite(s.seq) && Number.isFinite(s.lat) && Number.isFinite(s.lon),
      );

      let trips = files['trips.txt']
        ? csv(files['trips.txt']).map((r) => ({
            tripId: (r.trip_id ?? '').trim(),
            routeId: (r.route_id ?? '').trim(),
            serviceId: (r.service_id ?? '').trim(),
            shapeId: (r.shape_id ?? '').trim() || null,
            directionId:
              r.direction_id != null && r.direction_id !== '' ? Number(r.direction_id) : null,
            headsign: r.trip_headsign ?? null,
            shortName: r.trip_short_name ?? null,
          })).filter((t) => t.tripId && t.routeId)
        : [];

      let stopTimes = files['stop_times.txt']
        ? csv(files['stop_times.txt']).map((r) => ({
            tripId: (r.trip_id ?? '').trim(),
            stopSequence: parseInt(r.stop_sequence ?? '0', 10),
            stopId: (r.stop_id ?? '').trim(),
            arrivalTime: r.arrival_time ?? null,
            departureTime: r.departure_time ?? null,
            pickupType: r.pickup_type ? Number(r.pickup_type) : null,
            dropOffType: r.drop_off_type ? Number(r.drop_off_type) : null,
          })).filter((s) => s.tripId && s.stopId && Number.isFinite(s.stopSequence))
        : [];

      // TPBI publishes stop_times in "timepoints-only" form for the
      // metro network: terminals and a handful of interior stations
      // carry concrete arrival/departure_time strings, every other
      // stop on the trip has them empty. The GTFS spec says consumers
      // should interpolate between timepoints; downstream `arrivals`
      // queries filter empty rows out, so without this pass the metro
      // routes return no per-stop schedule data outside the timepoint
      // set. Surface routes are unaffected — every stop is already a
      // timepoint there. Linear interpolation by stop_sequence
      // position between adjacent timepoints; rows that can't be
      // bracketed (trip prefix/suffix outside the timepoint range)
      // stay empty and remain filtered downstream.
      const tInterpStart = Date.now();
      const interpolated = interpolateMissingStopTimes(stopTimes);

      let calendar = files['calendar.txt']
        ? csv(files['calendar.txt']).map((r) => ({
            serviceId: (r.service_id ?? '').trim(),
            monday: r.monday === '1',
            tuesday: r.tuesday === '1',
            wednesday: r.wednesday === '1',
            thursday: r.thursday === '1',
            friday: r.friday === '1',
            saturday: r.saturday === '1',
            sunday: r.sunday === '1',
            startDate: r.start_date ?? null,
            endDate: r.end_date ?? null,
          })).filter((c) => c.serviceId)
        : [];

      const calendarDates = files['calendar_dates.txt']
        ? csv(files['calendar_dates.txt']).map((r) => ({
            serviceId: (r.service_id ?? '').trim(),
            date: (r.date ?? '').trim(),
            exceptionType: r.exception_type ? Number(r.exception_type) : 1,
          })).filter((c) => c.serviceId && c.date)
        : [];

      // Bus, tram and trolleybus lines run on STB's own copy (services/stbGtfsMerge).
      const feed = { stops, routes, trips, stopTimes, calendar, shapePoints };
      let stbLines = 0;
      if (stb) {
        const f = await unzipFiles(stb.buf, ['routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'shapes.txt', 'stops.txt']);
        stbLines = mergeStb(feed, {
          routes: csv(f['routes.txt']), trips: csv(f['trips.txt']), stopTimes: csv(f['stop_times.txt']),
          calendar: csv(f['calendar.txt']), shapes: csv(f['shapes.txt']), stops: csv(f['stops.txt']),
        }, drifted).length;
      }
      ({ stops, trips, stopTimes, calendar, shapePoints } = feed);

      // Apply configured route splits (e.g. M5's Y-branch → two synthetic
      // routes). Mutates `routes` and `trips` in place — we run it BEFORE
      // computing route_shape_directions so each branch's directions are
      // derived from its own reassigned trips.
      const splitResult = applyRouteSplits(routes, trips);

      // Derive route → (direction → shape_id). Pick the first shape_id we
      // see for each (routeId, directionId); after splits, every (route,
      // direction) maps cleanly to a single shape.
      const seenRouteDir = new Set<string>();
      const routeShapeDirs: Array<{ routeId: string; directionId: number; shapeId: string }> = [];
      for (const t of trips) {
        if (!t.shapeId || t.directionId == null) continue;
        const key = `${t.routeId}|${t.directionId}`;
        if (seenRouteDir.has(key)) continue;
        seenRouteDir.add(key);
        routeShapeDirs.push({
          routeId: t.routeId,
          directionId: t.directionId,
          shapeId: t.shapeId,
        });
      }

      const tParse = Date.now() - t0;
      log.info('GTFS parsed', {
        stops: stops.length,
        routes: routes.length,
        shapePoints: shapePoints.length,
        trips: trips.length,
        stopTimes: stopTimes.length,
        stopTimesInterpolated: interpolated,
        interpolateMs: Date.now() - tInterpStart,
        calendar: calendar.length,
        calendarDates: calendarDates.length,
        routeShapeDirs: routeShapeDirs.length,
        splits: splitResult,
        stbLines,
        stbLinesLeftToTpbi: drifted.size,
        ms: tParse,
      });

      // All writes in a single transaction. Readers see the OLD snapshot
      // until commit, then atomically see the new state — no partial
      // state ever visible to the frontend.
      const tWriteStart = Date.now();
      await db.transaction(async (tx) => {
        // CASCADE because `route_polyline` carries an FK into `routes`
        // (ON DELETE CASCADE). Without CASCADE, Postgres rejects the
        // TRUNCATE outright — even when route_polyline is empty on a
        // fresh DB. The cascade wipes route_polyline alongside `routes`;
        // the comparator will repopulate it on the next sweep.
        // Keep what info.stb gave us (line mapping, stb-only routes, stop
        // lists, route lines) and put it back below: otherwise surface
        // stops vanish until the next sweep, or all day if info.stb is down.
        await tx.execute(sql`CREATE TEMP TABLE keep_routes ON COMMIT DROP AS SELECT * FROM ${routesTable}`);
        await tx.execute(sql`CREATE TEMP TABLE keep_polyline ON COMMIT DROP AS SELECT * FROM ${routePolylineTable}`);
        await tx.execute(sql`CREATE TEMP TABLE keep_route_stops ON COMMIT DROP AS SELECT * FROM ${routeStopsTable}`);
        await tx.execute(sql`TRUNCATE TABLE
          ${stopTimesTable},
          ${shapePointsTable},
          ${routeShapeDirectionsTable},
          ${tripsTable},
          ${calendarDatesTable},
          ${calendarTable},
          ${routesTable},
          ${stopsTable}
        CASCADE`);

        await bulkInsert(tx, stopsTable, stops, 9);
        await bulkInsert(tx, routesTable, routes, 5);
        await bulkInsert(tx, shapePointsTable, shapePoints, 4);
        await bulkInsert(tx, tripsTable, trips, 7);
        await bulkInsert(tx, stopTimesTable, stopTimes, 7);
        await bulkInsert(tx, calendarTable, calendar, 10);
        await bulkInsert(tx, calendarDatesTable, calendarDates, 3);
        await bulkInsert(tx, routeShapeDirectionsTable, routeShapeDirs, 3);

        await tx.execute(sql`UPDATE ${routesTable} r SET
            info_stb_line_id = k.info_stb_line_id, operator = k.operator,
            is_deviated = k.is_deviated, alert_deviation_state = k.alert_deviation_state
          FROM keep_routes k WHERE r.route_id = k.route_id`);
        // A line only info.stb had (stb-<id>) that the new feed now has as
        // one route of the same name and type: that route takes over its
        // info.stb id, route line and stops, and stb-<id> is not put back.
        await tx.execute(sql`CREATE TEMP TABLE took_over ON COMMIT DROP AS
          SELECT min(g.route_id) AS new_id, k.route_id AS old_id
          FROM keep_routes k JOIN ${routesTable} g ON g.route_short_name = k.route_short_name
            AND g.route_type = k.route_type AND g.route_id NOT LIKE 'stb-%'
          WHERE k.route_id LIKE 'stb-%' AND g.info_stb_line_id IS NULL
          GROUP BY k.route_id HAVING count(*) = 1`);
        await tx.execute(sql`UPDATE ${routesTable} g SET info_stb_line_id = k.info_stb_line_id, operator = k.operator
          FROM took_over t JOIN keep_routes k ON k.route_id = t.old_id WHERE g.route_id = t.new_id`);
        await tx.execute(sql`INSERT INTO ${routesTable}
          SELECT k.* FROM keep_routes k WHERE k.route_id LIKE 'stb-%'
            AND NOT EXISTS (SELECT 1 FROM ${routesTable} g WHERE g.route_short_name = k.route_short_name
              AND g.route_type = k.route_type AND g.route_id NOT LIKE 'stb-%')
          ON CONFLICT (route_id) DO NOTHING`);
        await tx.execute(sql`INSERT INTO ${routePolylineTable}
          SELECT k.* FROM keep_polyline k WHERE k.route_id IN (SELECT route_id FROM ${routesTable})`);
        await tx.execute(sql`INSERT INTO ${routeStopsTable}
          SELECT k.* FROM keep_route_stops k WHERE k.route_id IN (SELECT route_id FROM ${routesTable})`);
        await tx.execute(sql`INSERT INTO ${routePolylineTable} (route_id, direction, polyline, polyline_hash, fetched_at)
          SELECT t.new_id, k.direction, k.polyline, k.polyline_hash, k.fetched_at
          FROM keep_polyline k JOIN took_over t ON t.old_id = k.route_id ON CONFLICT DO NOTHING`);
        await tx.execute(sql`INSERT INTO ${routeStopsTable} (route_id, direction, stops, stops_hash, fetched_at)
          SELECT t.new_id, k.direction, k.stops, k.stops_hash, k.fetched_at
          FROM keep_route_stops k JOIN took_over t ON t.old_id = k.route_id ON CONFLICT DO NOTHING`);
      });
      const tWrite = Date.now() - tWriteStart;
      log.info('GTFS written to DB', { ms: tWrite });

      // Record the hash AFTER the write commits, so a crash mid-import
      // leaves the hash on its previous value and the next boot retries.
      await setStoredHash(hash);
      // Derived caches built from the old data are now stale.
      invalidateStopClassesCache();
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export async function ensureGtfs(): Promise<void> {
  if (gtfsReady) return;

  const result = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(stopsTable);
  const count = Number(result[0]?.count ?? 0);

  // If a route_split's source route_id is still in the routes table, the
  // current data was loaded by an older code version that didn't know
  // about that split. Force a refresh by clearing the recorded hash so
  // refreshGtfs re-parses the (already-cached upstream) zip.
  if (count > 0) {
    const sources = [...sourceRouteIds()];
    if (sources.length > 0) {
      const stale = await db.execute<{ route_id: string }>(sql`
        SELECT route_id FROM ${routesTable}
        WHERE route_id IN (${sql.join(sources.map((s) => sql`${s}`), sql`, `)})
        LIMIT 1
      `);
      if (stale.rows.length > 0) {
        log.info('GTFS in DB pre-dates current splits config, forcing refresh', {
          unsplitSource: stale.rows[0].route_id,
        });
        await db
          .update(seedMeta)
          .set({ gtfsZipSha256: null })
          .where(eq(seedMeta.id, 1));
        await refreshGtfs();
        gtfsReady = true;
        return;
      }
    }
    log.info('GTFS already loaded in DB', { stops: count });
    gtfsReady = true;
    return;
  }
  await refreshGtfs();
  gtfsReady = true;
}

export function startGtfsSync(onAfterRefresh?: () => Promise<void>): void {
  if (!cron.validate(config.gtfsRefreshCron)) {
    log.error('invalid GTFS_REFRESH_CRON, scheduler not started', { cron: config.gtfsRefreshCron });
    return;
  }
  cron.schedule(config.gtfsRefreshCron, async () => {
    try {
      await refreshGtfs();
      // Anything downstream of GTFS that needs to reconcile on each refresh
      // (e.g. the info.stb.ro routes mapping) can hook in here. Failures
      // are swallowed so a downstream issue doesn't kill the cron entry.
      if (onAfterRefresh) await onAfterRefresh();
    } catch (err) {
      log.error('scheduled GTFS refresh failed', { err: String(err) });
    }
  });
  log.info('GTFS cron scheduled', { cron: config.gtfsRefreshCron });
}

/* ------------------------------ Read helpers ------------------------------ */

// All the route handlers used to read in-memory maps. Now they read from
// the DB through these helpers; the surface-level shape stays the same.

type StopRow = {
  stop_id: string;
  stop_name: string;
  stop_desc: string;
  stop_lat: number | null;
  stop_lon: number | null;
  location_type: string;
  parent_station: string;
  platform_code: string;
  level_id: string;
};

function gtfsStopRow(r: typeof stopsTable.$inferSelect): StopRow {
  return {
    stop_id: r.stopId,
    stop_name: r.stopName,
    stop_desc: r.stopDesc,
    stop_lat: r.stopLat,
    stop_lon: r.stopLon,
    location_type: r.locationType,
    parent_station: r.parentStation,
    platform_code: r.platformCode ?? '',
    level_id: r.levelId ?? '',
  };
}

// info.stb's stops (services/stopCatalog), shown like any platform.
function infoStbStopRow(r: typeof infoStbStopsTable.$inferSelect): StopRow {
  return {
    stop_id: r.stopId,
    stop_name: r.stopName,
    stop_desc: r.stopDesc,
    stop_lat: r.stopLat,
    stop_lon: r.stopLon,
    location_type: '0',
    parent_station: '',
    platform_code: '',
    level_id: '',
  };
}

// One stop: info.stb's when it is one of its lines' stops, the info.stb
// stop that replaced an old GTFS id, else GTFS's (the metro). A GTFS
// surface stop info.stb's lines don't list is gone. Before the first
// sweep left info.stb's stops in the database, GTFS's as they are.
export async function getStop(stopId: string): Promise<(StopRow & { stop_lat: number; stop_lon: number }) | null> {
  const own = await db.select().from(infoStbStopsTable).where(eq(infoStbStopsTable.stopId, stopId)).limit(1);
  if (own[0]) return infoStbStopRow(own[0]) as StopRow & { stop_lat: number; stop_lon: number };
  const moved = await db.select({ to: stopMovesTable.infoStbStopId }).from(stopMovesTable).where(eq(stopMovesTable.gtfsStopId, stopId)).limit(1);
  if (moved[0]) return getStop(moved[0].to);
  const rows = await db.select().from(stopsTable).where(eq(stopsTable.stopId, stopId)).limit(1);
  const row = rows[0];
  if (!row || row.stopLat == null || row.stopLon == null) return null;
  if (!(await gtfsStopShown(row))) return null;
  return gtfsStopRow(row) as StopRow & { stop_lat: number; stop_lon: number };
}

// The map's stops: info.stb's for its lines, GTFS's for the rest.
export async function getAllStops(): Promise<StopRow[]> {
  const [rows, own] = await Promise.all([db.select().from(stopsTable), db.select().from(infoStbStopsTable)]);
  if (own.length === 0) return rows.map(gtfsStopRow);
  const keep = await getGtfsOnlyStopIds();
  const ownIds = new Set(own.map((r) => r.stopId));
  return [
    ...rows.filter((r) => keep.has(r.stopId) && !ownIds.has(r.stopId)).map(gtfsStopRow),
    ...own.map(infoStbStopRow),
  ];
}

// GTFS stops still shown once info.stb's are in: stations and their
// entrances, and the platforms a line info.stb doesn't carry calls at.
// Cached with the classes map.
let gtfsOnlyCache: Set<string> | null = null;
async function getGtfsOnlyStopIds(): Promise<Set<string>> {
  if (gtfsOnlyCache) return gtfsOnlyCache;
  const rows = await db.execute<{ stop_id: string }>(sql`
    SELECT s.stop_id FROM ${stopsTable} s WHERE s.location_type NOT IN ('', '0')
    UNION
    SELECT DISTINCT st.stop_id
    FROM ${stopTimesTable} st
    JOIN ${tripsTable} t ON t.trip_id = st.trip_id
    JOIN ${routesTable} r ON r.route_id = t.route_id
    WHERE r.info_stb_line_id IS NULL
  `);
  gtfsOnlyCache = new Set(rows.rows.map((r) => r.stop_id));
  return gtfsOnlyCache;
}

async function gtfsStopShown(row: typeof stopsTable.$inferSelect): Promise<boolean> {
  const any = await db.select({ id: infoStbStopsTable.stopId }).from(infoStbStopsTable).limit(1);
  return any.length === 0 || (await getGtfsOnlyStopIds()).has(row.stopId);
}

export async function getAllRoutes(): Promise<Array<{
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_color: string;
  route_type: string;
}>> {
  const rows = await db.select().from(routesTable);
  return rows.map((r) => ({
    route_id: r.routeId,
    route_short_name: r.routeShortName,
    route_long_name: r.routeLongName,
    route_color: r.routeColor,
    route_type: r.routeType,
  }));
}

export async function getShape(shapeId: string): Promise<LatLon[]> {
  const rows = await db
    .select()
    .from(shapePointsTable)
    .where(eq(shapePointsTable.shapeId, shapeId))
    .orderBy(shapePointsTable.seq);
  return rows.map((r) => [r.lat, r.lon] as LatLon);
}

// Returns the shape_id pair {tour, retour} for a given route_id. Replaces
// the legacy `${routeId}0/1` brittleness — works for STB urban (numeric)
// and for regional (PV*) routes alike.
export async function getDirectionShapesForRoute(routeId: string): Promise<{
  tour: string | null;
  retour: string | null;
}> {
  const rows = await db
    .select()
    .from(routeShapeDirectionsTable)
    .where(eq(routeShapeDirectionsTable.routeId, routeId));
  let tour: string | null = null;
  let retour: string | null = null;
  for (const r of rows) {
    if (r.directionId === 0) tour = r.shapeId;
    else if (r.directionId === 1) retour = r.shapeId;
  }
  return { tour, retour };
}

// Returns the platform stops that belong to a parent station, in GTFS terms:
// rows where parent_station = this id AND location_type is empty/'0' (meaning
// "stop or platform" per the spec). Excludes nested-entrance variants
// (location_type='2') and other non-platform children.
export async function getChildPlatformStopIds(parentId: string): Promise<string[]> {
  const rows = await db.execute<{ stop_id: string }>(sql`
    SELECT stop_id FROM ${stopsTable}
    WHERE parent_station = ${parentId}
      AND (location_type = '' OR location_type = '0')
  `);
  return rows.rows.map((r) => r.stop_id);
}

/* ----------------- stop → vehicle classes (cached) ----------------------- */

// Map of stop_id → distinct VehicleClass values for trips that serve it.
// Computed lazily on first access from a single grouped query; invalidated
// whenever a GTFS refresh commits new rows. The /api/stops handler uses
// this to hand the frontend a `classes` field so the map can filter stops
// by vehicle type without re-querying the join.
//
// Parent stations (location_type='1') are NOT in `stop_times` themselves;
// we backfill them by unioning their children's classes so a metro
// station on the map carries the 'metro' tag even though only its
// platform children appear in trips.
let stopClassesCache: Map<string, VehicleClass[]> | null = null;

// Stops whose buses are all regional lines. Regional lines are the ones
// the feed colours purple (the 4xx lines into Ilfov, whoever runs them);
// the map draws such stops purple instead of city-bus blue. Built by the
// same query as the classes map.
const REGIONAL_BUS_COLOR = '662483';
let regionalBusOnlyCache: Set<string> | null = null;

// Metro lines calling at each stop ("M1", "M3"; both M5 branches are
// "M5"), sorted, so the map can draw a station in its lines' colours.
// Built by the same query as the classes map; parents get their
// platforms' lines.
let metroLinesCache: Map<string, string[]> | null = null;

export function invalidateStopClassesCache(): void {
  stopClassesCache = null;
  gtfsOnlyCache = null;
  regionalBusOnlyCache = null;
  metroLinesCache = null;
}

export async function getStopMetroLines(): Promise<Map<string, string[]>> {
  if (!metroLinesCache) await getStopClassesMap();
  return metroLinesCache ?? new Map();
}

export async function getRegionalBusOnlyStops(): Promise<Set<string>> {
  if (!regionalBusOnlyCache) await getStopClassesMap();
  return regionalBusOnlyCache ?? new Set();
}

export async function getStopClassesMap(): Promise<Map<string, VehicleClass[]>> {
  if (stopClassesCache) return stopClassesCache;
  // Single aggregated read: one row per stop with the distinct route_types
  // seen. Much cheaper than streaming every stop_time and grouping in JS.
  const rows = await db.execute<{ stop_id: string; route_types: string[]; kinds: string[]; names: string[] }>(sql`
    SELECT st.stop_id, array_agg(DISTINCT r.route_type) AS route_types,
      array_agg(DISTINCT r.route_type || ':' || upper(coalesce(r.route_color, ''))) AS kinds,
      array_agg(DISTINCT r.route_type || ':' || coalesce(r.route_short_name, '')) AS names
    FROM ${stopTimesTable} st
    JOIN ${tripsTable} t ON t.trip_id = st.trip_id
    JOIN ${routesTable} r ON r.route_id = t.route_id
    GROUP BY st.stop_id
  `);
  const out = new Map<string, VehicleClass[]>();
  const regionalOnly = new Set<string>();
  const metroLines = new Map<string, string[]>();
  for (const r of rows.rows) {
    const metro = new Set<string>();
    for (const n of r.names) {
      const i = n.indexOf(':');
      if (classifyRouteType(n.slice(0, i)) !== 'metro') continue;
      const line = /^M\d+/i.exec(n.slice(i + 1).trim())?.[0].toUpperCase();
      if (line) metro.add(line);
    }
    if (metro.size > 0) metroLines.set(r.stop_id, [...metro].sort());
    const classes = new Set<VehicleClass>();
    for (const rt of r.route_types) classes.add(classifyRouteType(rt));
    out.set(r.stop_id, [...classes]);
    const busColors = r.kinds
      .map((k) => k.split(':'))
      .filter(([type]) => classifyRouteType(type) === 'bus')
      .map(([, color]) => color);
    if (busColors.length > 0 && busColors.every((c) => c === REGIONAL_BUS_COLOR)) regionalOnly.add(r.stop_id);
  }
  regionalBusOnlyCache = regionalOnly;
  // info.stb's stops take the modes of the info.stb lines whose stop
  // lists name them, never GTFS's (services/stopCatalog).
  const own = await db.execute<{ stop_id: string; route_types: string[]; kinds: string[] }>(sql`
    SELECT e->>'stop_id' AS stop_id, array_agg(DISTINCT r.route_type) AS route_types,
      array_agg(DISTINCT r.route_type || ':' || upper(replace(coalesce(r.route_color, ''), '#', ''))) AS kinds
    FROM route_stops rs
    JOIN ${routesTable} r ON r.route_id = rs.route_id AND r.info_stb_line_id IS NOT NULL,
         jsonb_array_elements(rs.stops) e
    GROUP BY 1
  `);
  for (const r of own.rows) {
    out.set(r.stop_id, [...new Set(r.route_types.map(classifyRouteType))]);
    const busColors = r.kinds
      .map((k) => k.split(':'))
      .filter(([type]) => classifyRouteType(type) === 'bus')
      .map(([, color]) => color);
    if (busColors.length > 0 && busColors.every((c) => c === REGIONAL_BUS_COLOR)) regionalOnly.add(r.stop_id);
    else regionalOnly.delete(r.stop_id);
  }
  // Backfill parent stations: union their platform-children's classes.
  const parents = await db.execute<{ stop_id: string; child_id: string }>(sql`
    SELECT s.stop_id AS stop_id, c.stop_id AS child_id
    FROM ${stopsTable} s
    JOIN ${stopsTable} c ON c.parent_station = s.stop_id
    WHERE s.location_type = '1'
      AND (c.location_type = '' OR c.location_type = '0')
  `);
  const byParent = new Map<string, Set<VehicleClass>>();
  const metroByParent = new Map<string, Set<string>>();
  for (const row of parents.rows) {
    for (const line of metroLines.get(row.child_id) ?? []) {
      let lines = metroByParent.get(row.stop_id);
      if (!lines) { lines = new Set(); metroByParent.set(row.stop_id, lines); }
      lines.add(line);
    }
    const childClasses = out.get(row.child_id);
    if (!childClasses) continue;
    let bucket = byParent.get(row.stop_id);
    if (!bucket) { bucket = new Set(); byParent.set(row.stop_id, bucket); }
    for (const c of childClasses) bucket.add(c);
  }
  for (const [parentId, bucket] of byParent) {
    out.set(parentId, [...bucket]);
  }
  for (const [parentId, lines] of metroByParent) metroLines.set(parentId, [...lines].sort());
  metroLinesCache = metroLines;
  stopClassesCache = out;
  return out;
}

// Ordered list of stops served by a shape. Picks the trip with the most
// stops (handles short-turn variants on the same shape).
export async function getStopsByShapeId(shapeId: string): Promise<Array<{
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
}>> {
  const tripRow = await db.execute<{ trip_id: string; n_stops: number }>(sql`
    SELECT t.trip_id, COUNT(st.*)::int AS n_stops
    FROM ${tripsTable} t
    JOIN ${stopTimesTable} st ON st.trip_id = t.trip_id
    WHERE t.shape_id = ${shapeId}
    GROUP BY t.trip_id
    ORDER BY n_stops DESC
    LIMIT 1
  `);
  const tripId = tripRow.rows[0]?.trip_id;
  if (!tripId) return [];

  const rows = await db.execute<{
    stop_id: string;
    stop_name: string;
    stop_lat: number;
    stop_lon: number;
  }>(sql`
    SELECT s.stop_id, s.stop_name, s.stop_lat, s.stop_lon
    FROM ${stopTimesTable} st
    JOIN ${stopsTable} s ON s.stop_id = st.stop_id
    WHERE st.trip_id = ${tripId}
    ORDER BY st.stop_sequence
  `);
  return rows.rows.filter((r) => r.stop_lat != null && r.stop_lon != null);
}

/* ----------------- stop_times timepoint interpolation -------------------- */

// `HH:MM:SS` → seconds since midnight (allows hours ≥ 24 for trips
// that cross local midnight, per GTFS spec).
function gtfsTimeToSeconds(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

// Seconds → `HH:MM:SS` (zero-padded; hours can exceed 24).
function secondsToGtfsTime(total: number): string {
  const t = Math.round(total);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Linearly interpolate empty arrival/departure_time values within each
// trip, using stop_sequence position between adjacent timepoints.
// Mutates the input rows in place and returns the count of fills.
//
// Why in-place: this is the load path; doing it once per GTFS refresh
// is cheap, and downstream queries read these fields as-is. Rows that
// fall outside any timepoint pair (a trip's prefix before its first
// timepoint, or suffix after its last) stay empty and continue to be
// filtered by the arrivals query — without bracketing data we have no
// principled value to fill in.
function interpolateMissingStopTimes<T extends {
  tripId: string;
  stopSequence: number;
  arrivalTime: string | null;
  departureTime: string | null;
}>(rows: T[]): number {
  const byTrip = new Map<string, T[]>();
  for (const r of rows) {
    const arr = byTrip.get(r.tripId) ?? [];
    arr.push(r);
    byTrip.set(r.tripId, arr);
  }
  let filled = 0;
  for (const trip of byTrip.values()) {
    trip.sort((a, b) => a.stopSequence - b.stopSequence);
    // Walk timepoint→timepoint pairs; fill the rows between them.
    let prev: { idx: number; dep: number } | null = null;
    for (let i = 0; i < trip.length; i++) {
      const arr = gtfsTimeToSeconds(trip[i].arrivalTime);
      if (arr == null) continue;
      const dep = gtfsTimeToSeconds(trip[i].departureTime) ?? arr;
      const cur = { idx: i, dep, arr };
      if (prev && cur.idx - prev.idx > 1) {
        // Distribute (cur.arr - prev.dep) across the rows strictly
        // between prev and cur, indexed by their offset from prev.
        const span = cur.idx - prev.idx;
        const step = (cur.arr - prev.dep) / span;
        for (let j = prev.idx + 1; j < cur.idx; j++) {
          const t = prev.dep + step * (j - prev.idx);
          const hms = secondsToGtfsTime(t);
          trip[j].arrivalTime = hms;
          trip[j].departureTime = hms;
          filled++;
        }
      }
      prev = { idx: i, dep };
    }
  }
  return filled;
}
