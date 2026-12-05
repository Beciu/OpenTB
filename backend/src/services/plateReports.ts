// Registration plates riders type in for vehicles OpenTB has no plate for
// (the arrivals card asks when such a vehicle is about to reach the stop).
//
//   1. A plate sent waits EDIT_WINDOW_MS, during which the same device can
//      change it (local-data/plate-reports-pending.json, so a restart keeps
//      it).
//   2. Then it goes into local-data/plate-reports.csv for good:
//        reported_at,fleet,plate,device_id,place
//      `place` is a keyed hash of the sender's internet address (never the
//      address itself), so two plates can be told apart by where they came
//      from.
//   3. Once CONFIRMATIONS different devices from as many different places
//      have sent the same plate for a fleet number with none on record, it
//      goes into the fleet register (only devices with a name that used the
//      app on SEEN_DAYS different days, the first at least FIRST_SEEN_MS
//      ago, count: a device id is whatever the caller sends, and made-up
//      ones have none of that; two days alone could be faked across one
//      midnight)
//      (fleet_seen, fleetRegistry.confirmPlate): the arrivals cards, the
//      weekly fleet workbook and the weekly parc file (parcExport) use it.
// Until then the vehicle has no plate and other riders are still asked.
// Writing the files can fail (a read-only folder) without losing what is
// in memory for this run.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { confirmPlate, normalPlate, registryPlate } from './fleetRegistry.js';
import { seenOf } from './deviceSeen.js';

export const PLATE_REPORTS_FILE = 'plate-reports.csv';
const PENDING_FILE = 'plate-reports-pending.json';
const OLD_HEADER = 'reported_at,fleet,plate,device_id';
const HEADER = 'reported_at,fleet,plate,device_id,place\n';
const PLACE_KEY_FILE = 'plate-place-key.txt';
export const MAX_PLATES_PER_DAY = 20;
export const EDIT_WINDOW_MS = 10 * 60_000;
export const CONFIRMATIONS = 2;
export const SEEN_DAYS = 2;
export const FIRST_SEEN_MS = 48 * 3_600_000;
const counts = (device: string, now: number) => {
  const s = seenOf(device);
  return !!s && s.days >= SEEN_DAYS && now - Date.parse(`${s.first}T00:00:00+02:00`) >= FIRST_SEEN_MS;
};

// place: hash of the sender's address; '' on rows from before it was kept.
type Row = { at: string; fleet: string; plate: string; device: string; place?: string };
let placeKey = crypto.randomBytes(32);
/** The keyed hash stored for an internet address (IPv6 by its /64 network). */
export function placeOf(address: string): string {
  const a = address.includes(':') ? address.split(':').slice(0, 4).join(':') : address;
  return crypto.createHmac('sha256', placeKey).update(a).digest('hex').slice(0, 16);
}
const rows: Row[] = [];
let pending: Row[] = [];
let file = '';
let pendingFile = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();

// Romanian plates: B-123-ABC, B-12-ABC, CJ-12-ABC, and the old B-123456 /
// tram style B15045. Spaces and dashes in any place are accepted.
export function cleanPlate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const p = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  const m = /^([A-Z]{1,2})(\d{2,3})([A-Z]{3})$/.exec(p);
  if (m) return normalPlate(`${m[1]}-${m[2]}-${m[3]}`);
  return /^[A-Z]{1,2}\d{4,6}$/.test(p) ? p : null;
}

const write = (fn: () => Promise<void>) => {
  if (!writable) return;
  queue = queue.then(fn).catch((err) => log.warn('plate reports not written', { err: String(err) }));
};
const savePending = () => write(async () => {
  await fs.promises.writeFile(`${pendingFile}.tmp`, JSON.stringify(pending));
  await fs.promises.rename(`${pendingFile}.tmp`, pendingFile);
});

export async function initPlateReports(): Promise<void> {
  file = path.join(config.localDataDir, PLATE_REPORTS_FILE);
  pendingFile = path.join(config.localDataDir, PENDING_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    const keyFile = path.join(config.localDataDir, PLACE_KEY_FILE);
    if (fs.existsSync(keyFile)) placeKey = Buffer.from((await fs.promises.readFile(keyFile, 'utf8')).trim(), 'hex');
    else await fs.promises.writeFile(keyFile, placeKey.toString('hex'));
    if (!fs.existsSync(file)) await fs.promises.writeFile(file, HEADER);
    const text = await fs.promises.readFile(file, 'utf8');
    for (const l of text.split('\n').slice(1)) {
      const [at, fleet, plate, device, place] = l.split(',');
      if (at && fleet && plate) rows.push({ at, fleet, plate, device: device ?? '', place: place ?? '' });
    }
    // Files from before `place`: new header, old rows with an empty place.
    if (text.split('\n')[0].trim() === OLD_HEADER) {
      await fs.promises.writeFile(`${file}.tmp`, HEADER + rows.map((r) => `${r.at},${r.fleet},${r.plate},${r.device},\n`).join(''));
      await fs.promises.rename(`${file}.tmp`, file);
    }
    if (fs.existsSync(pendingFile)) pending = JSON.parse(await fs.promises.readFile(pendingFile, 'utf8')) as Row[];
    writable = true;
  } catch (err) {
    log.warn('plate reports: files not usable, kept in memory only', { file, err: String(err) });
  }
  setInterval(() => { commitDue().catch((err) => log.warn('plate reports: commit failed', { err: String(err) })); }, 30_000).unref();
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

export type PlateResult =
  | { ok: true; plate: string; editable_until: string; changed: boolean }
  | { ok: false; error: 'PLATE_KNOWN' | 'ALREADY_SENT' | 'DAILY_LIMIT'; plate?: string };

// Takes a device's plate for a fleet number, or changes the one it sent
// within the last EDIT_WINDOW_MS. No await inside: two calls at once can't
// both pass the cap.
export function submitPlate(fleet: string, plate: string, device: string, place: string, now = new Date()): PlateResult {
  const known = registryPlate(fleet);
  if (known) return { ok: false, error: 'PLATE_KNOWN', plate: known };
  const mine = pending.find((p) => p.fleet === fleet && p.device === device);
  if (mine) {
    mine.plate = plate;
    mine.place = place;
    savePending();
    return { ok: true, plate, editable_until: new Date(Date.parse(mine.at) + EDIT_WINDOW_MS).toISOString(), changed: true };
  }
  if (rows.some((r) => r.fleet === fleet && r.device === device)) return { ok: false, error: 'ALREADY_SENT' };
  const today = dayOf(now.toISOString());
  const sentToday = [...rows, ...pending].filter((r) => r.device === device && dayOf(r.at) === today).length;
  if (sentToday >= MAX_PLATES_PER_DAY) return { ok: false, error: 'DAILY_LIMIT' };
  pending.push({ at: now.toISOString(), fleet, plate, device, place });
  savePending();
  return { ok: true, plate, editable_until: new Date(now.getTime() + EDIT_WINDOW_MS).toISOString(), changed: false };
}

// Pending plates past their edit window go into the file; a fleet number
// whose plate CONFIRMATIONS devices agree on goes into the fleet register.
export async function commitDue(now = Date.now()): Promise<string[]> {
  const due = pending.filter((p) => now - Date.parse(p.at) >= EDIT_WINDOW_MS);
  if (due.length === 0) return [];
  pending = pending.filter((p) => !due.includes(p));
  rows.push(...due);
  write(() => fs.promises.appendFile(file, due.map((r) => `${r.at},${r.fleet},${r.plate},${r.device},${r.place ?? ''}\n`).join('')));
  savePending();
  const confirmed: string[] = [];
  for (const fleet of new Set(due.map((d) => d.fleet))) {
    if (registryPlate(fleet)) continue;
    // Per plate: the devices and the places that sent it (a row from
    // before places were kept counts as a place of its own).
    const by = new Map<string, { devices: Set<string>; places: Set<string> }>();
    for (const r of rows) {
      if (r.fleet !== fleet || !counts(r.device, now)) continue;
      const g = by.get(r.plate) ?? { devices: new Set<string>(), places: new Set<string>() };
      g.devices.add(r.device);
      g.places.add(r.place || `device:${r.device}`);
      by.set(r.plate, g);
    }
    const agreed = [...by].find(([, g]) => g.devices.size >= CONFIRMATIONS && g.places.size >= CONFIRMATIONS)?.[0];
    if (agreed && await confirmPlate(fleet, agreed)) {
      confirmed.push(fleet);
      log.info('plate confirmed by riders', { fleet, plate: agreed });
    }
  }
  return confirmed;
}
