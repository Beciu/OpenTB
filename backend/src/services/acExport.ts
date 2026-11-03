// Weekly public export of the AC reports made on this server, for
// publishing (scripts/publish-ac-reports.sh pushes them to GitHub).
//
//   local-data/exports/ac-reports/2026-W41.csv
//   id_raport,data_raport,vehicul,stare     (Romanian, like the fleet workbook)
//
// One file per ISO week (Monday–Sunday, Bucharest time), written once the
// week is over. A week's file is created exactly once and never touched
// again: it's opened in exclusive mode, so an existing file can't be
// overwritten, and later reports only ever go into later weeks' files.
// Weeks missed while the server was down are caught up at the next start.
//
// Only what the vote needs to be checked publicly: no device names (those
// stay in the owner's ac-reports-by-device.csv) and no person
// fingerprints.

import fs from 'node:fs';
import path from 'node:path';
import cron from 'node-cron';
import { sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { log } from '../log.js';
import { serverId } from './acVotes.js';

const HEADER = 'id_raport,data_raport,vehicul,stare\n';
const WEEK = `to_char(reported_at AT TIME ZONE 'Europe/Bucharest', 'IYYY-"W"IW')`;
export const exportDir = () => path.join(config.localDataDir, 'exports', 'ac-reports');

// Writes the file of every finished week that doesn't have one yet.
// Returns the weeks written.
export async function exportFinishedWeeks(): Promise<string[]> {
  const dir = exportDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const origin = await serverId();
  const weeks = await db.execute<{ week: string }>(sql`
    SELECT DISTINCT ${sql.raw(WEEK)} AS week FROM ac_report_events
    WHERE origin = ${origin}
      AND ${sql.raw(WEEK)} < to_char(now() AT TIME ZONE 'Europe/Bucharest', 'IYYY-"W"IW')
    ORDER BY week`);
  const written: string[] = [];
  for (const { week } of weeks.rows) {
    const file = path.join(dir, `${week}.csv`);
    if (fs.existsSync(file)) continue;
    const rows = await db.execute<{ id: string; at: Date; v: string; s: string }>(sql`
      SELECT id, reported_at AS at, vehicle_id AS v, status AS s FROM ac_report_events
      WHERE origin = ${origin} AND ${sql.raw(WEEK)} = ${week}
      ORDER BY reported_at, id`);
    const body = HEADER + rows.rows.map((r) => `${r.id},${new Date(r.at).toISOString()},${r.v},${r.s === 'broken' ? 'defect' : 'functional'}\n`).join('');
    // 'wx': fails if the file exists, so a published week is never replaced.
    try {
      await fs.promises.writeFile(file, body, { flag: 'wx' });
      written.push(week);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  if (written.length) log.info('ac reports exported', { weeks: written, dir });
  return written;
}

export function startAcExport(): void {
  const run = () => { exportFinishedWeeks().catch((err) => log.warn('ac report export failed', { err: String(err) })); };
  run();
  // Daily just after midnight: a finished week is exported on Monday.
  cron.schedule('10 0 * * *', run, { timezone: 'Europe/Bucharest' });
}
