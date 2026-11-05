// The last 24 hours of the live vehicle positions people looked at, so a
// report like "the bus came 5 minutes before the app said" can be replayed
// afterwards. Only lists fetched for someone using the app (a line page, a
// stop's arrivals) are kept, never the server's own background polls, and
// one list per line and direction at most every MIN_GAP_MS.
//
// One JSON line per list in local-data/vehicle-positions/<UTC hour>.jsonl:
// {"t": unix s, "line": info.stb line id, "dir": 0|1, "v": [[fleet, lat, lon], ...]}
// Files older than KEEP_MS are deleted when a new hour's file starts.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { inRequest } from './devices.js';

const DIR = 'vehicle-positions';
const KEEP_MS = 24 * 3_600_000;
const MIN_GAP_MS = 20_000;
const FILE_RE = /^(\d{4}-\d{2}-\d{2}T\d{2})\.jsonl$/;

let dir = '';
let writable = false;
let hour = '';
let queue: Promise<void> = Promise.resolve();
const lastAt = new Map<string, number>();

export async function initPositionLog(): Promise<void> {
  dir = path.join(config.localDataDir, DIR);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    writable = true;
    await prune(Date.now());
  } catch (err) {
    log.warn('vehicle position log: no folder, not kept', { dir, err: String(err) });
  }
}

async function prune(now: number): Promise<void> {
  for (const f of await fs.promises.readdir(dir)) {
    const m = FILE_RE.exec(f);
    // A file holds its hour; it goes once the end of that hour is older than KEEP_MS.
    if (m && new Date(`${m[1]}:00:00Z`).getTime() + 3_600_000 < now - KEEP_MS) {
      await fs.promises.rm(path.join(dir, f), { force: true });
    }
  }
}

export function notePositions(lineId: number, direction: 0 | 1, list: ReadonlyArray<{ fleet: string; lat: number; lon: number }>): void {
  if (!writable || !inRequest()) return;
  const now = Date.now();
  const key = `${lineId}:${direction}`;
  if (now - (lastAt.get(key) ?? 0) < MIN_GAP_MS) return;
  lastAt.set(key, now);
  const h = new Date(now).toISOString().slice(0, 13);
  const rotated = h !== hour;
  hour = h;
  const line = JSON.stringify({
    t: Math.round(now / 1000),
    line: lineId,
    dir: direction,
    v: list.map((v) => [v.fleet, Math.round(v.lat * 1e5) / 1e5, Math.round(v.lon * 1e5) / 1e5]),
  });
  queue = queue
    .then(async () => {
      if (rotated) await prune(now);
      await fs.promises.appendFile(path.join(dir, `${h}.jsonl`), `${line}\n`);
    })
    .catch((err) => log.warn('vehicle position log write failed', { err: String(err) }));
}
