// Which device each AC report made on this server came from. Kept in a
// file of its own (local-data/ac-reports-by-device.csv), deliberately not
// in the database: the database's reports feed the vote and the summary
// shared with other servers, and this stays out of both.
//
//   report_id,reported_at,vehicle,status,device,device_id,kind
//
// `kind` is 'ac' or 'heat' (heating reports); files from before it get
// 'ac' on every line, once, with a copy kept.
// `device` is the name the device goes by ("Andrei's phone"), `device_id`
// the device itself (services/devices): reports count per device id, so
// renaming a device keeps its reports and two devices with one name stay
// two. Reports from before device names are listed once as
// "before-device-tracking"; those from before device ids (0.2.11) have an
// empty device_id and count for no device. A file in the older format
// (no device_id column) is rewritten once, with a copy of it kept.
// Writing here can fail (a read-only folder, say) without ever stopping a
// report from counting: the counters then only cover what's in memory.

import fs from 'node:fs';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { acReportEvents } from '../db/schema.js';
import { log } from '../log.js';
import { serverId, type ReportKind } from './acVotes.js';
import { canonicalDevice, onDeviceAlias } from './devices.js';

export const DEVICE_LOG_FILE = 'ac-reports-by-device.csv';
const HEADER = 'report_id,reported_at,vehicle,status,device,device_id,kind\n';
const NO_KIND_HEADER = 'report_id,reported_at,vehicle,status,device,device_id\n';
const OLD_HEADER = 'report_id,reported_at,vehicle,status,device\n';

// Every report in the file, oldest first, for the lists the AC tab's
// counters open and the daily caps; and the device name of each report.
type Entry = { id: string; at: string; vehicle: string; status: string; device: string; deviceId: string | null; kind: ReportKind };
const entries: Entry[] = [];
const byDevice = new Map<string, Entry[]>();
const nameById = new Map<string, string>();
let file = '';
let writable = false;
// Appends run one after another, so lines never interleave.
let queue: Promise<void> = Promise.resolve();

const line = (e: Entry) => `${e.id},${e.at},${e.vehicle},${e.status},${e.device},${e.deviceId ?? ''},${e.kind}\n`;

function remember(e: Entry): void {
  entries.push(e);
  nameById.set(e.id, e.device);
  if (!e.deviceId) return;
  // Reports sent under an id the device has since handed over count for its new one.
  const id = canonicalDevice(e.deviceId);
  let list = byDevice.get(id);
  if (!list) byDevice.set(id, (list = []));
  list.push(e);
}

onDeviceAlias((oldId, newId) => {
  const moved = byDevice.get(oldId);
  if (!moved) return;
  byDevice.delete(oldId);
  byDevice.set(newId, [...(byDevice.get(newId) ?? []), ...moved].sort((a, b) => a.at.localeCompare(b.at)));
});

export async function initDeviceLog(): Promise<void> {
  file = path.join(config.localDataDir, DEVICE_LOG_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (!fs.existsSync(file)) {
      // First run: list the reports made so far, without a device.
      const rows = await db.select({ id: acReportEvents.id, at: acReportEvents.reportedAt, v: acReportEvents.vehicleId, s: acReportEvents.status, k: acReportEvents.kind })
        .from(acReportEvents).where(eq(acReportEvents.origin, await serverId())).orderBy(asc(acReportEvents.reportedAt));
      await fs.promises.writeFile(file, HEADER + rows.map((r) => line({
        id: r.id, at: r.at.toISOString(), vehicle: r.v, status: r.s, device: 'before-device-tracking', deviceId: null, kind: r.k as ReportKind,
      })).join(''));
    }
    let text = await fs.promises.readFile(file, 'utf8');
    if (text.startsWith(OLD_HEADER)) {
      // The format before device ids: add the empty column, keeping a copy.
      await fs.promises.copyFile(file, `${file.replace(/\.csv$/, '')}.before-device-ids.csv`);
      // The kind column is added just below, as for any file from before heating.
      text = NO_KIND_HEADER + text.slice(OLD_HEADER.length).split('\n').filter(Boolean).map((l) => `${l},\n`).join('');
      await fs.promises.writeFile(`${file}.tmp`, text);
      await fs.promises.rename(`${file}.tmp`, file);
      log.info('ac device log: added the device_id column', { file });
    }
    if (text.startsWith(NO_KIND_HEADER)) {
      // The format before heating reports: every report so far was an AC one.
      // Written, not copied: copyFile is refused on some mounted folders.
      await fs.promises.writeFile(`${file.replace(/\.csv$/, '')}.before-heating.csv`, text);
      text = HEADER + text.slice(NO_KIND_HEADER.length).split('\n').filter(Boolean).map((l) => `${l},ac\n`).join('');
      await fs.promises.writeFile(`${file}.tmp`, text);
      await fs.promises.rename(`${file}.tmp`, file);
      log.info('ac device log: added the kind column', { file });
    }
    for (const l of text.split('\n').slice(1)) {
      const [id, at, vehicle, status, device, deviceId, kind] = l.split(',');
      if (!device) continue;
      remember({ id, at, vehicle, status, device, deviceId: deviceId || null, kind: kind === 'heat' ? 'heat' : 'ac' });
    }
    writable = true;
    log.info('ac device log ready', { file, devices: byDevice.size });
  } catch (err) {
    log.warn('ac device log unavailable (reports still count); on the host run: mkdir -p local-data && chmod a+rwx local-data', { file, err: String(err) });
  }
}

export function logReport(kind: ReportKind, id: string, at: Date, vehicle: string, status: string, device: string, deviceId: string): void {
  const e: Entry = { id, at: at.toISOString(), vehicle, status, device, deviceId, kind };
  remember(e);
  if (!writable) return;
  queue = queue
    .then(() => fs.promises.appendFile(file, line(e)))
    .catch((err) => log.warn('ac device log write failed', { err: String(err) }));
}

const mineOf = (deviceId: string, kind: ReportKind): Entry[] =>
  (byDevice.get(canonicalDevice(deviceId)) ?? []).filter((e) => e.kind === kind);

export const deviceReportCount = (deviceId: string, kind: ReportKind): number => mineOf(deviceId, kind).length;

/** The newest `limit` reports of one kind from a device, and how many in all. */
export function deviceReports(deviceId: string, kind: ReportKind, limit: number): { total: number; reports: Entry[] } {
  const mine = mineOf(deviceId, kind);
  return { total: mine.length, reports: mine.slice(-limit).reverse() };
}

/** The device name a report on this server came from, if known. */
export const deviceOfReport = (id: string): string | null => nameById.get(id) ?? null;

/** The device (id) a report on this server came from, if known. */
export function deviceIdOfReport(id: string): string | null {
  const e = entries.find((x) => x.id === id);
  return e?.deviceId ? canonicalDevice(e.deviceId) : null;
}

/** Takes a deleted report out of the lists, the daily caps and the file. */
export async function forgetReport(id: string): Promise<void> {
  const i = entries.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [e] = entries.splice(i, 1);
  nameById.delete(id);
  if (e.deviceId) {
    const list = byDevice.get(canonicalDevice(e.deviceId));
    const j = list ? list.indexOf(e) : -1;
    if (j >= 0) list!.splice(j, 1);
  }
  if (!writable) return;
  // The text as of now: a report logged later is appended after the
  // rewrite, so it must not be in it as well.
  const text = HEADER + entries.map(line).join('');
  queue = queue
    .then(async () => {
      await fs.promises.writeFile(`${file}.tmp`, text);
      await fs.promises.rename(`${file}.tmp`, file);
    })
    .catch((err) => log.warn('ac device log rewrite failed', { err: String(err) }));
  await queue;
}

// The calendar day in Bucharest, "2026-10-12".
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

/** What a device has reported today (Bucharest time) of one kind: in all, and about one vehicle. */
export function reportsToday(deviceId: string, kind: ReportKind, vehicle: string, now = new Date()): { total: number; vehicle: number; last: string | null } {
  const today = dayOf(now);
  let total = 0, same = 0;
  let last: string | null = null;
  const mine = mineOf(deviceId, kind);
  // Newest last: walk back until yesterday.
  for (let i = mine.length - 1; i >= 0; i--) {
    if (dayOf(new Date(mine[i].at)) !== today) break;
    total++;
    if (mine[i].vehicle === vehicle && same++ === 0) last = mine[i].status;
  }
  return { total, vehicle: same, last };
}
