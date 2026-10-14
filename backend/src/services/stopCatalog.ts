// The map's stops for info.stb's lines come from info.stb, never from GTFS.
//
// Every bus, tram and trolleybus line is an info.stb line, and its stops
// are the ones in info.stb's own per-line stop lists (route_stops, kept
// fresh by the polyline sweep: one request per line and direction, never
// one per stop). They go into info_stb_stops with info.stb's ids, names
// and places; GTFS keeps only the stops of the lines info.stb doesn't
// carry (the metro). Most ids are the same in both, but about 1,100
// info.stb stops (nearly all the regional PV* platforms) have ids GTFS
// lacks, and GTFS has some 1,400 surface stops info.stb's lines don't
// list: those are gone from the map.
//
// What was saved under such a GTFS id (a favourite, a followed stop) moves
// to the info.stb stop of the same line at the same place: for each line
// and direction, the nearest stop of the SAME line in info.stb's list
// (same direction first, then the same name, within LINE_MATCH_M). Matching
// by place alone picks another line's platform: the big stations have
// several within a few metres. A GTFS stop no line places that way moves
// to the nearest info.stb stop with the same name within NAME_MATCH_M.
//
// Everything is rebuilt in one transaction after every sweep and every
// GTFS reload, from data already in the database: no upstream calls.

import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pushSubscriptions } from '../db/schema.js';
import { log } from '../log.js';
import { invalidateStopClassesCache } from './gtfs.js';

const LINE_MATCH_M = 80;
const NAME_MATCH_M = 80;

// Romanian letters folded, everything but letters and digits dropped:
// "Șoseaua Străulești" and "Soseaua Straulesti" compare equal.
const norm = (col: string) =>
  `regexp_replace(translate(lower(${col}), 'ăâîșşțţ', 'aaisstt'), '[^a-z0-9]', '', 'g')`;
const dist = (latA: string, lonA: string, latB: string, lonB: string) =>
  `sqrt(power((${lonB} - ${lonA}) * cos(radians(${latA})) * 111320, 2) + power((${latB} - ${latA}) * 110540, 2))`;

// info.stb's stops, and old GTFS id → the info.stb stop it moved to.
let infoStbIds = new Set<string>();
let moves = new Map<string, string>();
let movedHere = new Map<string, string[]>();
let loaded = false;

async function load(): Promise<void> {
  const [ids, mv] = await Promise.all([
    db.execute<{ stop_id: string }>(sql`SELECT stop_id FROM info_stb_stops`),
    db.execute<{ gtfs_stop_id: string; info_stb_stop_id: string }>(sql`SELECT gtfs_stop_id, info_stb_stop_id FROM stop_moves`),
  ]);
  infoStbIds = new Set(ids.rows.map((r) => r.stop_id));
  moves = new Map(mv.rows.map((r) => [r.gtfs_stop_id, r.info_stb_stop_id]));
  movedHere = new Map();
  for (const [from, to] of moves) movedHere.set(to, [...(movedHere.get(to) ?? []), from]);
  loaded = true;
}

async function ensureLoaded(): Promise<void> {
  if (!loaded) await load();
}

// Whether this is one of info.stb's stops (asked of info.stb as it is).
export async function isInfoStbStop(stopId: string): Promise<boolean> {
  await ensureLoaded();
  return infoStbIds.has(stopId);
}

// Old GTFS stop id → the info.stb stop that replaced it, if any.
export async function movedStops(): Promise<Record<string, string>> {
  await ensureLoaded();
  return Object.fromEntries(moves);
}

// The GTFS stops that stand for an info.stb stop when info.stb has no
// timetable for one of its lines there: the same id, and the GTFS stops
// that moved to it.
export async function gtfsStandIns(infoStbStopId: string): Promise<string[]> {
  await ensureLoaded();
  return [infoStbStopId, ...(movedHere.get(infoStbStopId) ?? [])];
}

export async function rebuildStopCatalog(): Promise<void> {
  const t0 = Date.now();
  const counts = await db.transaction(async (tx) => {
    // info.stb's stops, per line and direction.
    await tx.execute(sql.raw(`
      CREATE TEMP TABLE _istb ON COMMIT DROP AS
      SELECT DISTINCT rs.route_id, rs.direction::int AS direction,
             e->>'stop_id' AS sid, e->>'stop_name' AS name,
             (e->>'stop_lat')::float8 AS lat, (e->>'stop_lon')::float8 AS lon
      FROM route_stops rs
      JOIN routes r ON r.route_id = rs.route_id AND r.info_stb_line_id IS NOT NULL,
           jsonb_array_elements(rs.stops) e
      WHERE e->>'stop_lat' IS NOT NULL AND e->>'stop_lon' IS NOT NULL
    `));
    // GTFS's platforms that leave the map: not info.stb's, and no line
    // info.stb doesn't carry calls there. With the info.stb lines (and
    // directions) GTFS says call there, if any.
    await tx.execute(sql.raw(`
      CREATE TEMP TABLE _gone ON COMMIT DROP AS
      SELECT s.stop_id AS gid, s.stop_name AS name, s.stop_lat AS lat, s.stop_lon AS lon,
             t.route_id, t.direction_id::int AS direction
      FROM stops s
      LEFT JOIN stop_times st ON st.stop_id = s.stop_id
      LEFT JOIN trips t ON t.trip_id = st.trip_id
      WHERE s.location_type IN ('', '0') AND s.stop_lat IS NOT NULL
        AND s.stop_id NOT IN (SELECT sid FROM _istb)
        AND NOT EXISTS (
          SELECT 1 FROM stop_times st2 JOIN trips t2 ON t2.trip_id = st2.trip_id
          JOIN routes r2 ON r2.route_id = t2.route_id
          WHERE st2.stop_id = s.stop_id AND r2.info_stb_line_id IS NULL)
      GROUP BY s.stop_id, s.stop_name, s.stop_lat, s.stop_lon, t.route_id, t.direction_id
    `));
    // 1. Line level: the same line's nearest info.stb stop, same
    //    direction and same name first.
    await tx.execute(sql.raw(`
      CREATE TEMP TABLE _pair ON COMMIT DROP AS
      SELECT DISTINCT ON (g.route_id, g.direction, g.gid) g.gid, i.sid, x.d
      FROM _gone g
      JOIN _istb i ON i.route_id = g.route_id
      CROSS JOIN LATERAL (SELECT ${dist('g.lat', 'g.lon', 'i.lat', 'i.lon')} AS d) x
      WHERE x.d < ${LINE_MATCH_M}
      ORDER BY g.route_id, g.direction, g.gid,
               (i.direction = g.direction) DESC, (${norm('i.name')} = ${norm('g.name')}) DESC, x.d
    `));
    // 2. What no line placed: the nearest info.stb stop with the same name.
    await tx.execute(sql.raw(`
      INSERT INTO _pair
      SELECT DISTINCT ON (g.gid) g.gid, i.sid, x.d
      FROM (SELECT DISTINCT gid, name, lat, lon FROM _gone WHERE gid NOT IN (SELECT gid FROM _pair)) g
      JOIN (SELECT DISTINCT sid, name, lat, lon FROM _istb) i
        ON abs(i.lat - g.lat) < 0.001 AND abs(i.lon - g.lon) < 0.0014
      CROSS JOIN LATERAL (SELECT ${dist('g.lat', 'g.lon', 'i.lat', 'i.lon')} AS d) x
      WHERE x.d < ${NAME_MATCH_M} AND ${norm('i.name')} = ${norm('g.name')}
      ORDER BY g.gid, x.d
    `));
    await tx.execute(sql.raw(`DELETE FROM stop_moves`));
    await tx.execute(sql.raw(`
      INSERT INTO stop_moves (gtfs_stop_id, info_stb_stop_id, distance_m)
      SELECT DISTINCT ON (gid) gid, sid, d FROM _pair ORDER BY gid, d
    `));
    // The stops themselves. The street line under the name ("Bd. 1 Mai,
    // Bucuresti") is GTFS's for the same id, or the nearest stop that
    // moved here; info.stb gives none.
    await tx.execute(sql.raw(`DELETE FROM info_stb_stops`));
    await tx.execute(sql.raw(`
      INSERT INTO info_stb_stops (stop_id, stop_name, stop_desc, stop_lat, stop_lon)
      SELECT i.sid, i.name,
             coalesce(nullif(s.stop_desc, ''),
                      (SELECT g.stop_desc FROM _pair p JOIN stops g ON g.stop_id = p.gid
                       WHERE p.sid = i.sid AND g.stop_desc <> '' ORDER BY p.d LIMIT 1), ''),
             i.lat, i.lon
      FROM (SELECT DISTINCT ON (sid) sid, name, lat, lon FROM _istb ORDER BY sid) i
      LEFT JOIN stops s ON s.stop_id = i.sid
    `));
    const n = await tx.execute<{ stops: number; gone: number; moved: number }>(sql.raw(`
      SELECT (SELECT count(*) FROM info_stb_stops)::int AS stops,
             (SELECT count(DISTINCT gid) FROM _gone)::int AS gone,
             (SELECT count(*) FROM stop_moves)::int AS moved
    `));
    return n.rows[0];
  });
  await load();
  invalidateStopClassesCache();
  const followed = await moveFollowedStops();
  log.info('stop catalog rebuilt', { ...counts, followed, ms: Date.now() - t0 });
}

// Stops followed for notifications under an old id follow the stop that
// replaced it. The app moves its own copy too (lib/stopMoves).
async function moveFollowedStops(): Promise<number> {
  if (moves.size === 0) return 0;
  const subs = await db.select({ endpoint: pushSubscriptions.endpoint, prefs: pushSubscriptions.prefs }).from(pushSubscriptions);
  let changed = 0;
  for (const s of subs) {
    const prefs = s.prefs as { stops?: Array<{ stopId?: unknown }> } | null;
    if (!Array.isArray(prefs?.stops) || !prefs.stops.some((p) => typeof p.stopId === 'string' && moves.has(p.stopId))) continue;
    const seen = new Set<string>();
    const stops = prefs.stops.flatMap((p) => {
      const id = typeof p.stopId === 'string' ? moves.get(p.stopId) ?? p.stopId : p.stopId;
      if (typeof id === 'string') { if (seen.has(id)) return []; seen.add(id); }
      return [{ ...p, stopId: id }];
    });
    await db.update(pushSubscriptions).set({ prefs: { ...prefs, stops } }).where(sql`${pushSubscriptions.endpoint} = ${s.endpoint}`);
    changed++;
  }
  return changed;
}

// Rebuild failures only leave the previous catalog in place.
export async function rebuildStopCatalogQuietly(): Promise<void> {
  try {
    await rebuildStopCatalog();
  } catch (err) {
    log.warn('stop catalog rebuild failed', { err: String(err) });
  }
}
