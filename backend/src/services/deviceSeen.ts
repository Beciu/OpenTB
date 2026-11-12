// When each named device (services/devices) was last seen, so that ids
// nobody uses any more can be removed (services/deviceCleanup).
//
// local-data/device-seen.csv, rewritten whole (it is small):
//
//   device_id,first_day,last_day,days_seen,keep
//
// days are Bucharest days; days_seen counts the different days the device
// made a call; keep=1 means the server owner ticked "Keep" for it.
//
// local-data/server-days.txt: one line per day on which at least one
// named device used the server. Inactivity is counted in these days, not
// calendar days: while the server is off, or nobody can reach it, nobody's
// clock runs.
//
// Only named ids are tracked: anyone can put any id in a header, and an
// unnamed id has nothing to clean up anyway.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { canonicalDevice, deviceName, namedDevices } from './devices.js';

const FILE = 'device-seen.csv';
const DAYS_FILE = 'server-days.txt';
const HEADER = 'device_id,first_day,last_day,days_seen,keep\n';
const FLUSH_MS = 5 * 60_000;
// An id whose history from before this tracking is unknown counts as seen
// on more than one day, so it never gets the short one-day limit.
export const UNKNOWN_HISTORY_DAYS = 2;

export type Seen = { first: string; last: string; days: number; keep: boolean };

const seen = new Map<string, Seen>();
const serverDays = new Set<string>();
let file = '';
let daysFile = '';
let writable = false;
let dirty = false;
let queue: Promise<void> = Promise.resolve();

export const dayOf = (d: Date = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

/** Writes `text` to `target` without ever leaving it half written. */
export async function writeWhole(target: string, text: string): Promise<void> {
  const tmp = `${target}.tmp`;
  await fs.promises.writeFile(tmp, text);
  await fs.promises.rename(tmp, target);
}

export async function initDeviceSeen(today = dayOf()): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  daysFile = path.join(config.localDataDir, DAYS_FILE);
  try {
    if (fs.existsSync(file)) {
      for (const l of (await fs.promises.readFile(file, 'utf8')).split(/\r?\n/).slice(1)) {
        const [id, first, last, days, keep] = l.split(',');
        if (id && /^\d{4}-\d{2}-\d{2}$/.test(last ?? '')) {
          seen.set(id, { first, last, days: Math.max(1, Number(days) || 1), keep: keep === '1' });
        }
      }
    }
    if (fs.existsSync(daysFile)) {
      for (const l of (await fs.promises.readFile(daysFile, 'utf8')).split(/\r?\n/)) if (/^\d{4}-\d{2}-\d{2}$/.test(l)) serverDays.add(l);
    }
    writable = true;
  } catch (err) {
    log.warn('device seen file unavailable (kept in memory only, no clean-up)', { file, err: String(err) });
  }
  // Named devices without a row (the first run, or a file lost): seen today,
  // history unknown. Never "not seen for months" just because nobody looked.
  let added = 0;
  for (const d of namedDevices()) {
    if (!seen.has(d.id)) { seen.set(d.id, { first: today, last: today, days: UNKNOWN_HISTORY_DAYS, keep: false }); added++; }
  }
  if (added) dirty = true;
  await flush();
  log.info('device seen ready', { devices: seen.size, added, server_days: serverDays.size });
  setInterval(() => void flush(), FLUSH_MS).unref();
}

/** A call from device `id` (only named devices are kept). */
export function noteSeen(rawId: string | null, today = dayOf()): void {
  if (!rawId) return;
  const id = canonicalDevice(rawId);
  if (deviceName(id) === null) return;
  if (!serverDays.has(today)) {
    serverDays.add(today);
    if (writable) {
      queue = queue.then(() => fs.promises.appendFile(daysFile, `${today}\n`))
        .catch((err) => log.warn('server days write failed', { err: String(err) }));
    }
  }
  const s = seen.get(id);
  if (!s) { seen.set(id, { first: today, last: today, days: 1, keep: false }); dirty = true; return; }
  if (s.last < today) { s.last = today; s.days++; dirty = true; }
}

export async function flush(): Promise<void> {
  if (!writable || !dirty) return;
  dirty = false;
  const text = HEADER + [...seen].map(([id, s]) => `${id},${s.first},${s.last},${s.days},${s.keep ? 1 : 0}`).join('\n') + '\n';
  queue = queue.then(() => writeWhole(file, text))
    .catch((err) => { dirty = true; log.warn('device seen write failed', { err: String(err) }); });
  await queue;
}

export const seenOf = (id: string): Seen | null => seen.get(id) ?? null;
export const allSeen = (): ReadonlyMap<string, Seen> => seen;

/** Server days strictly after `day`: how long a device last seen on `day` has been away. */
export function serverDaysAfter(day: string): number {
  let n = 0;
  for (const d of serverDays) if (d > day) n++;
  return n;
}

export function setKeep(id: string, keep: boolean): boolean {
  const s = seen.get(id);
  if (!s) return false;
  s.keep = keep;
  dirty = true;
  void flush();
  return true;
}

export function forgetSeen(ids: Iterable<string>): void {
  for (const id of ids) if (seen.delete(id)) dirty = true;
}
