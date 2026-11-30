// Schedule-derived arrivals from the local GTFS DB.
//
// Two query modes:
//   - Horizon mode  — "next N seconds from now". Convenience for the
//     live-style endpoint; emits `arriving_time` (= seconds-from-now)
//     for caller backward-compat.
//   - Window mode   — "absolute [fromUnix, toUnix] in unix seconds".
//     For arbitrary look-ahead, multi-day spans, trip planners.
//
// Both modes emit `arriving_unix` (absolute) for unambiguous downstream
// arithmetic. Both walk the calendar across every local service date
// the window touches, applying a per-date offset so an overnight
// "25:30:00" trip from a service whose date is yesterday-local maps to
// 01:30 today-local naturally.

import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { classifyRouteType, type VehicleClass } from './dataPolicy.js';

export type GtfsArrival = {
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_color: string;
  route_type: string;
  class: VehicleClass;
  direction_id: number | null;
  trip_id: string;
  trip_headsign: string | null;
  service_id: string;
  // Seconds from now (signed). Always present, even for window-mode
  // queries — lets callers blend window results into "live + schedule"
  // displays without doing the math themselves.
  arriving_time: number;
  // Absolute unix seconds. Authoritative for arithmetic.
  arriving_unix: number;
};

const SECONDS_PER_DAY = 24 * 60 * 60;

// GTFS stop_times are in the agency's local timezone (Europe/Bucharest
// for TPBI). The container clock is UTC — Intl gives us a date partition
// in agency-local time without dragging in moment/dayjs.
const AGENCY_TZ = 'Europe/Bucharest';

type Dow = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export type LocalDate = {
  ymd: string;   // 'YYYYMMDD'
  dow: Dow;
  midnightUnix: number; // unix seconds of local noon minus 12 h (GTFS day start; 00:00 except on clock-change days)
};

const _dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: AGENCY_TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  weekday: 'long',
  hour12: false,
});

// Translate a unix timestamp to its local-time date components.
//
// `dow` ends up interpolated as a column-name fragment via `sql.raw`
// (see buildServicesSql). Even though the value is derived server-side
// from Intl output — not user input — we allowlist-check it here so a
// future locale or Intl behavior shift can't smuggle a malformed
// identifier into a raw-SQL position. Throws if Intl returns anything
// other than one of the seven canonical lowercase weekday names.
const VALID_DOWS: ReadonlySet<string> = new Set([
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);
function localPartsOf(unixSec: number): { ymd: string; dow: Dow; hms: { h: number; m: number; s: number } } {
  const parts = Object.fromEntries(
    _dateFmt.formatToParts(new Date(unixSec * 1000)).map((p) => [p.type, p.value]),
  );
  const ymd = `${parts.year}${parts.month}${parts.day}`;
  const dowRaw = (parts.weekday as string).toLowerCase();
  if (!VALID_DOWS.has(dowRaw)) {
    throw new Error(`unexpected weekday from Intl.DateTimeFormat: ${JSON.stringify(dowRaw)}`);
  }
  const dow = dowRaw as Dow;
  const h = Math.min(23, parseInt(parts.hour as string, 10));
  const m = parseInt(parts.minute as string, 10);
  const s = parseInt(parts.second as string, 10);
  return { ymd, dow, hms: { h, m, s } };
}

// Unix seconds of 00:00:00 local on the given local date. Found by
// probing noon (always inside the date, no DST edge concerns) and
// subtracting the offset to midnight.
function localMidnightUnixFor(unixSecInThatDate: number): number {
  const { hms } = localPartsOf(unixSecInThatDate);
  return unixSecInThatDate - (hms.h * 3600 + hms.m * 60 + hms.s);
}

// Enumerate local dates whose [00:00, 24:00) window overlaps the
// requested unix span. Plus one extra day at the start so overnight
// services from "yesterday-local" (24:xx etc.) reach this window.
export function enumerateLocalDates(fromUnix: number, toUnix: number): LocalDate[] {
  const probeStart = localMidnightUnixFor(fromUnix - SECONDS_PER_DAY);
  const probeEndExclusive = localMidnightUnixFor(toUnix) + SECONDS_PER_DAY;
  const out: LocalDate[] = [];
  // Step by 25h to safely jump over any DST hour-shift; canonicalize
  // each cursor to its local midnight before recording.
  let cursor = probeStart;
  while (cursor < probeEndExclusive) {
    const midnight = localMidnightUnixFor(cursor);
    const probe = midnight + 12 * 3600; // within an hour of local noon
    const parts = localPartsOf(probe);
    // GTFS times count from "noon minus 12 h", not from midnight: on the
    // two clock-change days the two differ by an hour.
    const noon = probe - ((parts.hms.h - 12) * 3600 + parts.hms.m * 60 + parts.hms.s);
    if (!out.length || out[out.length - 1].ymd !== parts.ymd) {
      out.push({ ymd: parts.ymd, dow: parts.dow, midnightUnix: noon - 12 * 3600 });
    }
    cursor = midnight + 25 * 3600;
  }
  return out;
}

// HH:MM:SS (allowing >24h) → seconds since midnight.
export function gtfsTimeToSeconds(t: string | null): number | null {
  if (!t) return null;
  const m = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

type CommonOptions = {
  classes?: VehicleClass[];
  routeId?: string;
  directionId?: 0 | 1;
  limit?: number;
  /** When false, return every upcoming arrival; when true (default),
   * collapse to the soonest per (route, direction). */
  unique?: boolean;
};

type HorizonOptions = CommonOptions & {
  mode?: 'horizon';
  horizonSeconds?: number;
};

type WindowOptions = CommonOptions & {
  mode: 'window';
  fromUnix: number;
  toUnix: number;
};

export type GtfsArrivalsOptions = HorizonOptions | WindowOptions;

export async function getGtfsArrivalsForStop(
  stopId: string,
  options: GtfsArrivalsOptions = {},
): Promise<GtfsArrival[]> {
  const nowUnix = Math.floor(Date.now() / 1000);
  const { fromUnix, toUnix } = resolveWindow(nowUnix, options);
  const { limit = 10, unique = true, classes, routeId, directionId } = options;

  const dates = enumerateLocalDates(fromUnix, toUnix);
  if (dates.length === 0) return [];

  // Build the service set, with each service mapped to the unix
  // midnight of the date it's anchored to. A single service can land in
  // multiple dates' rows (e.g. the same weekday); we keep all
  // (service_id, midnightUnix) pairs and let the SQL produce one row
  // per service. The JS side dedups by (service_id, departure_time)
  // implicitly via the final result map.
  type ServiceOnDate = { service_id: string; midnight_unix: number };
  const serviceRows = await db.execute<ServiceOnDate>(buildServicesSql(dates));
  if (serviceRows.rows.length === 0) return [];

  // Map service_id → list of midnights it's active on (one per date)
  const serviceDateMidnights = new Map<string, number[]>();
  for (const r of serviceRows.rows) {
    const arr = serviceDateMidnights.get(r.service_id) ?? [];
    arr.push(Number(r.midnight_unix));
    serviceDateMidnights.set(r.service_id, arr);
  }
  const serviceIds = [...serviceDateMidnights.keys()];

  const rows = await db.execute<{
    route_id: string;
    route_short_name: string;
    route_long_name: string;
    route_color: string;
    route_type: string;
    direction_id: number | null;
    trip_headsign: string | null;
    departure_time: string | null;
    service_id: string;
    trip_id: string;
  }>(sql`
    SELECT r.route_id, r.route_short_name, r.route_long_name, r.route_color, r.route_type,
           t.direction_id, t.headsign AS trip_headsign,
           st.departure_time, t.service_id, t.trip_id
    FROM stop_times st
    JOIN trips t ON t.trip_id = st.trip_id
    JOIN routes r ON r.route_id = t.route_id
    WHERE st.stop_id = ${stopId}
      AND t.service_id IN (${sql.join(serviceIds.map((s) => sql`${s}`), sql`, `)})
      AND st.departure_time IS NOT NULL
      AND st.departure_time <> ''
  `);

  const out: GtfsArrival[] = [];
  for (const row of rows.rows) {
    const cls = classifyRouteType(row.route_type);
    if (classes && !classes.includes(cls)) continue;
    if (routeId && row.route_id !== routeId) continue;
    if (directionId !== undefined && row.direction_id !== directionId) continue;
    const sec = gtfsTimeToSeconds(row.departure_time);
    if (sec == null) continue;

    // A service may have multiple anchoring dates inside the window
    // (e.g. weekdays). Emit one entry per anchor; the window filter
    // drops the ones outside [fromUnix, toUnix].
    for (const midnightUnix of serviceDateMidnights.get(row.service_id) ?? []) {
      const absUnix = midnightUnix + sec;
      if (absUnix < fromUnix || absUnix > toUnix) continue;
      out.push({
        route_id: row.route_id,
        route_short_name: row.route_short_name,
        route_long_name: row.route_long_name,
        route_color: row.route_color,
        route_type: row.route_type,
        class: cls,
        direction_id: row.direction_id,
        trip_id: row.trip_id,
        trip_headsign: row.trip_headsign,
        service_id: row.service_id,
        arriving_time: absUnix - nowUnix,
        arriving_unix: absUnix,
      });
    }
  }

  out.sort((a, b) => a.arriving_unix - b.arriving_unix);
  if (!unique) return out.slice(0, limit);

  // Per route+direction, keep only the soonest arrival.
  const earliest = new Map<string, GtfsArrival>();
  for (const a of out) {
    const key = `${a.route_id}|${a.direction_id ?? 'x'}`;
    if (!earliest.has(key)) earliest.set(key, a);
  }
  return [...earliest.values()].slice(0, limit);
}

function resolveWindow(
  nowUnix: number,
  options: GtfsArrivalsOptions,
): { fromUnix: number; toUnix: number } {
  if ('mode' in options && options.mode === 'window') {
    return { fromUnix: options.fromUnix, toUnix: options.toUnix };
  }
  const horizon = (options as HorizonOptions).horizonSeconds ?? 60 * 60;
  return { fromUnix: nowUnix, toUnix: nowUnix + horizon };
}

// Build the calendar query for the given local dates. Each row emits
// (service_id, midnight_unix) for every active service-date pair. Both
// `calendar` weekday flags and `calendar_dates` exceptions are honored.
export function buildServicesSql(dates: LocalDate[]) {
  const dateFragments = dates.map((d) => sql`
    SELECT c.service_id, ${d.midnightUnix}::bigint AS midnight_unix
    FROM calendar c
    WHERE c.${sql.raw(d.dow)} = true
      AND (c.start_date IS NULL OR c.start_date <= ${d.ymd})
      AND (c.end_date   IS NULL OR c.end_date   >= ${d.ymd})
      AND c.service_id NOT IN (
        SELECT cd.service_id FROM calendar_dates cd
        WHERE cd.exception_type = 2 AND cd.date = ${d.ymd}
      )
    UNION
    SELECT cd.service_id, ${d.midnightUnix}::bigint
    FROM calendar_dates cd
    WHERE cd.exception_type = 1 AND cd.date = ${d.ymd}
  `);
  return sql.join(dateFragments, sql` UNION ALL `);
}

// Scheduled departures (absolute unix seconds) for one route at one
// stop, straight from the local GTFS timetable.
//
// Mode-A lines normally take their schedule from info.stb's own hour
// grid and never blend GTFS in, because during a deviation info.stb
// drops the affected stops while GTFS still claims they're served. This
// helper is the one exception: when info.stb publishes an *empty* grid
// for a platform its own route_stops list still says the line serves
// (N111 at Lunca Jaristei, 2026-09-23 — one platform full, the other
// blank), the choice is GTFS times or nothing at all.
//
// `directionId` is info.stb's direction. GTFS direction ids agree with
// it in the data we have, but rather than trust that, we prefer rows
// that match and fall back to every row at the platform — a platform
// serves one direction anyway, so the stop id already disambiguates.
export async function getGtfsScheduleTimes(
  stopId: string,
  routeId: string,
  directionId: 0 | 1 | null,
  fromUnix: number,
  toUnix: number,
): Promise<number[]> {
  const rows = await getGtfsArrivalsForStop(stopId, {
    mode: 'window',
    fromUnix,
    toUnix,
    unique: false,
    limit: 500,
    routeId,
  });
  if (rows.length === 0) return [];
  const matching = directionId == null
    ? rows
    : rows.filter((r) => r.direction_id === directionId);
  const use = matching.length > 0 ? matching : rows;
  return [...new Set(use.map((r) => r.arriving_unix))].sort((a, b) => a - b);
}
