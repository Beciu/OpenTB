// The whole STB fleet in one list, in the columns of the original fleet
// file (data/tramvaie.csv → backend/data/vehicles.csv):
//   local-data/exports/parc/parc_stb_14.11.2026.csv
// Trams come from that file as they are; every bus and trolleybus the live
// APIs have shown (fleet register) follows, with its model from the ranges
// (data/ranges.csv) and its plate: mo-bi's, or one riders confirmed
// (plateReports). Written daily at 00:25, and only when the list changed
// since the last file; a file is never replaced. Plain ASCII, like the
// weekly files. The data repository's workflow copies them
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
import { flushFleetRegistry } from './fleetRegistry.js';

export const parcExportDir = () => path.join(config.localDataDir, 'exports', 'parc');
export const PARC_NAME = /^parc_stb_\d{2}\.\d{2}\.\d{4}\.csv$/;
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

const dateName = (d: Date) => {
  const [y, m, day] = d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' }).split('-');
  return `parc_stb_${day}.${m}.${y}.csv`;
};
const sortKey = (n: string) => n.replace(/^parc_stb_(\d\d)\.(\d\d)\.(\d{4})\.csv$/, '$3$2$1');

// Writes today's file when the list differs from the newest one there.
export async function exportParc(now = new Date()): Promise<string | null> {
  const dir = parcExportDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const name = dateName(now);
  const files = (await fs.promises.readdir(dir)).filter((n) => PARC_NAME.test(n)).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  if (files.includes(name)) return null;
  const csv = await buildParc();
  const last = files.at(-1);
  if (last && (await fs.promises.readFile(path.join(dir, last), 'utf8')) === csv) return null;
  try { await writeOnce(path.join(dir, name), csv); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'EEXIST') return null; throw err; }
  log.info('parc file exported', { file: name, vehicles: csv.split('\n').length - 2 });
  return name;
}

export function startParcExport(): void {
  const run = () => { exportParc().catch((err) => log.warn('parc export failed', { err: String(err) })); };
  setTimeout(run, 120_000).unref();
  cron.schedule('25 0 * * *', run, { timezone: 'Europe/Bucharest' });
}
