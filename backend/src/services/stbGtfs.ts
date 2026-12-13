// STB's one-time GTFS copy (services/stbGtfsMerge): reading the file, and
// the drift check that notices when STB has changed a line's timetable
// since.
//
// The drift check costs no extra call to info.stb: every time the server
// fetches a stop's timetable from info.stb anyway (istbTimetableSync, once
// a day per line, stop and direction riders open), it is compared with
// STB's copy. When fewer than 90% of the departures are within a minute
// of each other, the line is marked as changed in
// local-data/stb-gtfs-drift-2.json and, from the next GTFS refresh (03:00),
// keeps TPBI's trips instead of STB's. A minute either way is not a
// change: info.stb's weekend grids sometimes differ from the copy by that.
//
//   { "<route id>": { "at": "<when>", "lineId": 83, "stopId": "6470", "share": 0.42 } }

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { log } from '../log.js';
import { sameTimetableShareOnGridHours } from './stbGtfsMerge.js';

export const STB_GTFS_FILE = 'stb-gtfs-2026-12-07.zip';
// -2: the first file marked lines whose info.stb grid was only cut off.
const DRIFT_FILE = 'stb-gtfs-drift-2.json';
const MIN_SHARE = 0.9;

type Drift = { at: string; lineId: number; stopId: string; share: number };
let drift: Record<string, Drift> | null = null;
let saving: Promise<void> = Promise.resolve();

function driftMap(): Record<string, Drift> {
  if (drift) return drift;
  try {
    drift = JSON.parse(fs.readFileSync(path.join(config.localDataDir, DRIFT_FILE), 'utf8')) as Record<string, Drift>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('stb gtfs drift file unreadable, starting empty', { err: String(err) });
    drift = {};
  }
  return drift;
}

// Feed route ids whose timetable STB changed since the copy.
export function driftedRoutes(): Set<string> {
  return new Set(Object.keys(driftMap()));
}

// The copy's bytes and hash, or null when the file isn't there (then the
// server runs on TPBI's feed alone, as before).
export function readStbGtfs(): { buf: Uint8Array; hash: string } | null {
  try {
    const buf = new Uint8Array(fs.readFileSync(path.join(config.staticDataDir, STB_GTFS_FILE)));
    return { buf, hash: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch (err) {
    log.warn('STB GTFS copy not found, using TPBI only', { file: STB_GTFS_FILE, err: String(err) });
    return null;
  }
}

// Compares a timetable info.stb just sent with STB's copy (see above).
// Never throws: a failed check changes nothing.
export async function checkStbTimetable(lineId: number, stopId: string, gridMinutes: number[]): Promise<void> {
  if (gridMinutes.length === 0) return;
  try {
    const rows = await db.execute<{ route_id: string; direction_id: number | null; departure_time: string; monday: boolean; saturday: boolean; sunday: boolean }>(sql`
      SELECT t.route_id, t.direction_id, st.departure_time, c.monday, c.saturday, c.sunday
      FROM stop_times st
      JOIN trips t ON t.trip_id = st.trip_id
      JOIN routes r ON r.route_id = t.route_id
      JOIN calendar c ON c.service_id = t.service_id
      WHERE st.stop_id = ${stopId} AND r.info_stb_line_id = ${lineId} AND t.trip_id LIKE 'stb:%'
    `);
    if (rows.rows.length === 0) return;
    const routeId = rows.rows[0].route_id;
    if (driftMap()[routeId]) return;
    // Either direction, any kind of day: info.stb's direction numbers and
    // its holiday grids don't always line up with the copy's.
    let best = 0;
    for (const dir of [0, 1]) {
      for (const day of ['monday', 'saturday', 'sunday'] as const) {
        const times = rows.rows.filter((r) => r.direction_id === dir && r[day]).map((r) => r.departure_time);
        if (times.length > 0) best = Math.max(best, sameTimetableShareOnGridHours(gridMinutes, times));
      }
    }
    if (best >= MIN_SHARE) return;
    driftMap()[routeId] = { at: new Date().toISOString(), lineId, stopId, share: Math.round(best * 100) / 100 };
    log.warn('STB GTFS copy out of date for a line, TPBI takes it from the next GTFS refresh', { routeId, lineId, stopId, share: best });
    // One write at a time: two checks can finish together.
    saving = saving.then(async () => {
      const file = path.join(config.localDataDir, DRIFT_FILE);
      await fs.promises.mkdir(config.localDataDir, { recursive: true });
      await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(driftMap(), null, 1));
      await fs.promises.rename(`${file}.tmp`, file);
    }).catch((err) => log.warn('STB GTFS drift file not saved', { err: String(err) }));
    await saving;
  } catch (err) {
    log.warn('STB GTFS drift check failed', { lineId, stopId, err: String(err) });
  }
}
