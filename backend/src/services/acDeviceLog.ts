// Which device each AC report made on this server came from. Kept in a
// file of its own (local-data/ac-reports-by-device.csv), deliberately not
// in the database: the database's reports feed the vote and the summary
// shared with other servers, and this stays out of both.
//
//   report_id,reported_at,vehicle,status,device
//
// `device` is the device's name typed in the AC tab ("Andrei's phone"),
// required to report; the same name counts together. Reports from before this
// existed are listed once as "before-device-tracking".
// Writing here can fail (a read-only folder, say) without ever stopping a
// report from counting: the counters then only cover what's in memory.

import fs from 'node:fs';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { acReportEvents } from '../db/schema.js';
import { log } from '../log.js';
import { serverId } from './acVotes.js';

export const DEVICE_LOG_FILE = 'ac-reports-by-device.csv';
const HEADER = 'report_id,reported_at,vehicle,status,device\n';
// Letters (any language), digits, spaces and . _ ' - ; no commas or quotes,
// so the file stays plain CSV.
const NAME_RE = /^[\p{L}\p{N} ._'-]{1,40}$/u;

const counts = new Map<string, number>();
// Every report in the file, oldest first, for the lists the AC tab's
// counters open; and the device of each report, by id.
type Entry = { id: string; at: string; vehicle: string; status: string; device: string };
const entries: Entry[] = [];
const deviceById = new Map<string, string>();
let file = '';
let writable = false;
// Appends run one after another, so lines never interleave.
let queue: Promise<void> = Promise.resolve();

export function cleanDeviceName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return NAME_RE.test(name) ? name : 'unnamed';
}
// Counted case-insensitively: "Andrei's phone" and "andrei's PHONE" are one.
const keyOf = (name: string) => name.toLowerCase();

const line = (id: string, at: Date, vehicle: string, status: string, device: string) =>
  `${id},${at.toISOString()},${vehicle},${status},${device}\n`;

export async function initDeviceLog(): Promise<void> {
  file = path.join(config.localDataDir, DEVICE_LOG_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (!fs.existsSync(file)) {
      // First run: list the reports made so far, without a device.
      const rows = await db.select({ id: acReportEvents.id, at: acReportEvents.reportedAt, v: acReportEvents.vehicleId, s: acReportEvents.status })
        .from(acReportEvents).where(eq(acReportEvents.origin, await serverId())).orderBy(asc(acReportEvents.reportedAt));
      await fs.promises.writeFile(file, HEADER + rows.map((r) => line(r.id, r.at, r.v, r.s, 'before-device-tracking')).join(''));
    }
    const text = await fs.promises.readFile(file, 'utf8');
    for (const l of text.split('\n').slice(1)) {
      const [id, at, vehicle, status, device] = l.split(',');
      if (!device) continue;
      counts.set(keyOf(device), (counts.get(keyOf(device)) ?? 0) + 1);
      entries.push({ id, at, vehicle, status, device });
      deviceById.set(id, device);
    }
    writable = true;
    log.info('ac device log ready', { file, devices: counts.size });
  } catch (err) {
    log.warn('ac device log unavailable (reports still count); on the host run: mkdir -p local-data && chmod a+rwx local-data', { file, err: String(err) });
  }
}

export function logReport(id: string, at: Date, vehicle: string, status: string, device: string): void {
  counts.set(keyOf(device), (counts.get(keyOf(device)) ?? 0) + 1);
  entries.push({ id, at: at.toISOString(), vehicle, status, device });
  deviceById.set(id, device);
  if (!writable) return;
  queue = queue
    .then(() => fs.promises.appendFile(file, line(id, at, vehicle, status, device)))
    .catch((err) => log.warn('ac device log write failed', { err: String(err) }));
}

export const deviceReportCount = (device: string): number => counts.get(keyOf(device)) ?? 0;

/** The newest `limit` reports sent under a device name, and how many in all. */
export function deviceReports(device: string, limit: number): { total: number; reports: Entry[] } {
  const mine = entries.filter((e) => keyOf(e.device) === keyOf(device));
  return { total: mine.length, reports: mine.slice(-limit).reverse() };
}

/** The device a report on this server came from, if known. */
export const deviceOfReport = (id: string): string | null => deviceById.get(id) ?? null;
