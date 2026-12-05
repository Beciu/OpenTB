// The whole STB fleet in one list, in the columns of the original fleet
// file (data/tramvaie.csv → backend/data/vehicles.csv):
//   local-data/exports/parc/parc_stb_2026-W49.csv
// Trams come from that file as they are; every bus and trolleybus the live
// APIs have shown (fleet register) follows, with its model from the ranges
// (data/ranges.csv) and its plate: mo-bi's, or one riders confirmed
// (plateReports). One file per ISO week, like the other weekly files: on
// Monday at 00:25 the list as it stands is written for the week that just
// ended; a file is never replaced. Until 2026-12 the file was daily
// (parc_stb_DD.MM.YYYY.csv); those stay served as they are. Plain ASCII.
// The data repository's workflow copies them
// (GET /api/v1/exports, kind "parc").

import fs from 'node:fs';
import path from 'node:path';
import cron from 'node-cron';
import { sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { log } from '../log.js';
import { writeOnce } from './writeOnce.js';
import { ascii } from './ascii.js';
import { flushFleetRegistry, isoWeekOf } from './fleetRegistry.js';

export const parcExportDir = () => path.join(config.localDataDir, 'exports', 'parc');
// The weekly name, and the old daily one (files written before the change).
export const PARC_NAME = /^parc_stb_(\d{4}-W\d{2}|\d{2}\.\d{2}\.\d{4})\.csv$/;
const WEEK_NAME = /^parc_stb_\d{4}-W\d{2}\.csv$/;
const COLUMNS = ['fleet_no', 'transport_type', 'model', 'sub_model', 'original_model', 'registration', 'year_built', 'depot', 'history', 'notes'] as const;

const esc = (v: unknown) => {
  if (v == null) return '';
  // Spreadsheet formula guard: a text cell starting with = + - @ opens as text.
  let s = ascii(String(v));
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function buildParc(): Promise<string> {
  await flushFleetRegistry();
  const [models, ranges, seen] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`SELECT * FROM vehicle_models`),
    db.execute<{ min_fleet: number; max_fleet: number; model: string; transport_type: string }>(sql`SELECT min_fleet, max_fleet, model, transport_type FROM vehicle_ranges ORDER BY min_fleet`),
    db.execute<{ fleet: string; plate: string | null }>(sql`SELECT fleet, plate FROM fleet_seen WHERE fleet ~ '^[0-9]+$'`),
  ]);
  const rows = new Map<number, Record<string, unknown>>();
  for (const m of models.rows) rows.set(Number(m.fleet_no), m);
  for (const s of seen.rows) {
    const n = Number(s.fleet);
    if (rows.has(n)) continue;
    const r = ranges.rows.find((x) => n >= x.min_fleet && n <= x.max_fleet);
    // Only STB's own numbering: a number in no range is another company's.
    if (!r) continue;
    rows.set(n, { fleet_no: n, transport_type: r.transport_type, model: r.model, registration: s.plate });
  }
  const lines = [...rows.entries()].sort((a, b) => a[0] - b[0])
    .map(([, r]) => COLUMNS.map((c) => esc(c === 'fleet_no' ? Number(r[c]) : r[c])).join(','));
  return [COLUMNS.join(','), ...lines].join('\n') + '\n';
}

// The week that ended before `now` (any day of the next week).
export const parcName = (now: Date) => `parc_stb_${isoWeekOf(new Date(now.getTime() - 7 * 864e5))}.csv`;

// Writes the finished week's file if it isn't there yet.
export async function exportParc(now = new Date()): Promise<string | null> {
  const dir = parcExportDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const name = parcName(now);
  const files = await fs.promises.readdir(dir);
  if (files.includes(name)) return null;
  const csv = await buildParc();
  try { await writeOnce(path.join(dir, name), csv); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'EEXIST') return null; throw err; }
  log.info('parc file exported', { file: name, vehicles: csv.split('\n').length - 2 });
  return name;
}

export function startParcExport(): void {
  const run = () => { exportParc().catch((err) => log.warn('parc export failed', { err: String(err) })); };
  // Catch up after a Monday the server was off, but only once the weekly
  // files have started: the first one comes from a Monday, so the list is
  // taken right at the end of its week.
  setTimeout(() => {
    fs.promises.readdir(parcExportDir()).then((f) => { if (f.some((n) => WEEK_NAME.test(n))) run(); }, () => {});
  }, 120_000).unref();
  cron.schedule('25 0 * * 1', run, { timezone: 'Europe/Bucharest' });
}
