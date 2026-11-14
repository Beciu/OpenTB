// Registration plates riders type in for vehicles OpenTB has no plate for
// (the arrivals card asks when such a vehicle is about to reach the stop).
//
//   1. A plate sent waits EDIT_WINDOW_MS, during which the same device can
//      change it (local-data/plate-reports-pending.json, so a restart keeps
//      it).
//   2. Then it goes into local-data/plate-reports.csv for good:
//        reported_at,fleet,plate,device_id
//   3. Once CONFIRMATIONS different devices have sent the same plate for a
//      fleet number with none on record, it goes into the fleet register
//      (fleet_seen, fleetRegistry.confirmPlate): the arrivals cards, the
//      weekly fleet workbook and the daily parc file (parcExport) use it.
// Until then the vehicle has no plate and other riders are still asked.
// Writing the files can fail (a read-only folder) without losing what is
// in memory for this run.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { confirmPlate, normalPlate, registryPlate } from './fleetRegistry.js';

export const PLATE_REPORTS_FILE = 'plate-reports.csv';
const PENDING_FILE = 'plate-reports-pending.json';
const HEADER = 'reported_at,fleet,plate,device_id\n';
export const MAX_PLATES_PER_DAY = 20;
export const EDIT_WINDOW_MS = 10 * 60_000;
export const CONFIRMATIONS = 2;

type Row = { at: string; fleet: string; plate: string; device: string };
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
    if (!fs.existsSync(file)) await fs.promises.writeFile(file, HEADER);
    for (const l of (await fs.promises.readFile(file, 'utf8')).split('\n').slice(1)) {
      const [at, fleet, plate, device] = l.split(',');
      if (at && fleet && plate) rows.push({ at, fleet, plate, device: device ?? '' });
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
export function submitPlate(fleet: string, plate: string, device: string, now = new Date()): PlateResult {
  const known = registryPlate(fleet);
  if (known) return { ok: false, error: 'PLATE_KNOWN', plate: known };
  const mine = pending.find((p) => p.fleet === fleet && p.device === device);
  if (mine) {
    mine.plate = plate;
    savePending();
    return { ok: true, plate, editable_until: new Date(Date.parse(mine.at) + EDIT_WINDOW_MS).toISOString(), changed: true };
  }
  if (rows.some((r) => r.fleet === fleet && r.device === device)) return { ok: false, error: 'ALREADY_SENT' };
  const today = dayOf(now.toISOString());
  const sentToday = [...rows, ...pending].filter((r) => r.device === device && dayOf(r.at) === today).length;
  if (sentToday >= MAX_PLATES_PER_DAY) return { ok: false, error: 'DAILY_LIMIT' };
  pending.push({ at: now.toISOString(), fleet, plate, device });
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
  write(() => fs.promises.appendFile(file, due.map((r) => `${r.at},${r.fleet},${r.plate},${r.device}\n`).join('')));
  savePending();
  const confirmed: string[] = [];
  for (const fleet of new Set(due.map((d) => d.fleet))) {
    if (registryPlate(fleet)) continue;
    const devices = new Map<string, Set<string>>();
    for (const r of rows) if (r.fleet === fleet) devices.set(r.plate, (devices.get(r.plate) ?? new Set<string>()).add(r.device));
    const agreed = [...devices].find(([, d]) => d.size >= CONFIRMATIONS)?.[0];
    if (agreed) {
      await confirmPlate(fleet, agreed);
      confirmed.push(fleet);
      log.info('plate confirmed by riders', { fleet, plate: agreed });
    }
  }
  return confirmed;
}
