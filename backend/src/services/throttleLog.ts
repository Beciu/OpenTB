// A log of every time info.stb throttled this server (a 412: the token's
// budget of calls ran out), for the server's owner: when it happened, how
// many calls the token had made by then, how many calls went out in the
// minute before, and which devices those calls were made for (by device
// id, services/devices; "server" for the server's own background jobs).
//
// A throttle is "rotated" when a fresh token carried on at once (the
// usual case, many times a day) or "paused" when the fresh token was
// refused too and every call waited (stbInfo's cooldown).
//
// Kept in memory for the last KEEP_DAYS and appended, one JSON line per
// throttle, to local-data/info-stb-throttles/<day>.jsonl (one file per
// Bucharest day; old files are left alone). Shown only to devices on the
// server's own network (routes/admin).

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { inRequest, requestDevice } from './devices.js';

const DIR = 'info-stb-throttles';
const KEEP_DAYS = 14;
const MINUTE = 60_000;
export const SERVER = 'server';
export const NO_DEVICE = 'no-device';

export type ThrottleEvent = {
  at: string;                         // ISO time
  kind: 'rotated' | 'paused';
  pause_ms: number;                   // 0 when rotated
  calls_on_token: number;             // calls this token made before the 412
  calls_last_minute: number;          // every info.stb call in the minute before
  devices: Record<string, number>;    // those calls by device id ("server" = background jobs)
  url: string;                        // the endpoint that was refused (path only)
  failed: boolean;                    // a fresh token was refused too: the call failed
};

// Recent calls: when, and for which device.
const calls: Array<{ at: number; device: string }> = [];
// Calls per worker slot since its token last ran out.
const perSlot = new Map<number, number>();
const events: ThrottleEvent[] = [];
let dir = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();

const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

export async function initThrottleLog(): Promise<void> {
  dir = path.join(config.localDataDir, DIR);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const since = Date.now() - KEEP_DAYS * 86_400_000;
    const files = (await fs.promises.readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
    for (const f of files) {
      if (new Date(`${f.slice(0, 10)}T23:59:59Z`).getTime() < since) continue;
      for (const l of (await fs.promises.readFile(path.join(dir, f), 'utf8')).split('\n')) {
        if (!l) continue;
        try { events.push(JSON.parse(l) as ThrottleEvent); } catch { /* a torn line */ }
      }
    }
    writable = true;
    log.info('info.stb throttle log ready', { dir, events: events.length });
  } catch (err) {
    log.warn('info.stb throttle log: no file (kept in memory only)', { dir, err: String(err) });
  }
}

/** One call going out to info.stb on worker slot `slot`. */
export function noteCall(slot: number): void {
  const now = Date.now();
  // An API call without a device id is a program (the LED arrivals board, a
  // script), not the server's own jobs: kept apart so it can be told apart.
  calls.push({ at: now, device: requestDevice() ?? (inRequest() ? NO_DEVICE : SERVER) });
  perSlot.set(slot, (perSlot.get(slot) ?? 0) + 1);
  // Only the last minute is ever looked at.
  let drop = 0;
  while (drop < calls.length && calls[drop].at < now - MINUTE) drop++;
  if (drop > 256) calls.splice(0, drop);
}

/** info.stb refused a call on `slot` with a 412. */
export function noteThrottle(slot: number, url: string, kind: ThrottleEvent['kind'], pauseMs: number, failed = false): void {
  const now = Date.now();
  const devices: Record<string, number> = {};
  let lastMinute = 0;
  for (const c of calls) {
    if (c.at < now - MINUTE) continue;
    lastMinute++;
    devices[c.device] = (devices[c.device] ?? 0) + 1;
  }
  const e: ThrottleEvent = {
    at: new Date(now).toISOString(),
    kind,
    pause_ms: pauseMs,
    calls_on_token: perSlot.get(slot) ?? 0,
    calls_last_minute: lastMinute,
    devices,
    url: url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, ''),
    failed,
  };
  perSlot.set(slot, 0);
  events.push(e);
  const cutoff = new Date(now - KEEP_DAYS * 86_400_000).toISOString();
  let drop = 0;
  while (drop < events.length && events[drop].at < cutoff) drop++;
  if (drop) events.splice(0, drop);
  if (!writable) return;
  const file = path.join(dir, `${dayOf(new Date(now))}.jsonl`);
  queue = queue
    .then(() => fs.promises.appendFile(file, `${JSON.stringify(e)}\n`))
    .catch((err) => log.warn('info.stb throttle log write failed', { err: String(err) }));
}

/** The kept throttles, oldest first. */
export const throttleEvents = (): readonly ThrottleEvent[] => events;
export const KEPT_DAYS = KEEP_DAYS;
