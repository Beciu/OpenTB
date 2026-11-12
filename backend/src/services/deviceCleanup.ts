// Removes the device ids nobody uses any more (a browser's id dies with its
// storage: another address, a cleared site, a private window), so the
// admin's device list holds the devices that are still out there.
//
// An id goes when, counted in server days (services/deviceSeen: days on
// which someone used the server, so a server that was off doesn't age
// anyone), it hasn't been seen for
//   - ONE_DAY_LIMIT days if it was only ever seen on one day (throwaway ids),
//   - LIMIT days otherwise,
// unless the owner ticked "Keep" for it, an admin person uses it, or it has
// a notification sign-up (someone who only gets notifications never calls).
// A device that was removed but is still there comes back by itself: the
// app sends its name every time it starts, under the same id.
//
// What goes: its name, its "last seen" row, the handovers from or to it,
// and messages still waiting for it. What stays: its AC reports and
// feedback (history; they count again if the id comes back).
// Every removal is written to local-data/device-cleanup.jsonl (id, name,
// last seen) and devices.csv keeps a .bak of the version before.
//
// A run that would remove more than MAX_SHARE of the devices (a clock
// gone wrong, a restored backup) removes nothing and waits for the owner
// to confirm it in Settings → Message a device.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { adminDeviceIds } from './admins.js';
import { dropMessagesTo } from './deviceMessages.js';
import { allSeen, dayOf, flush, forgetSeen, serverDaysAfter, type Seen } from './deviceSeen.js';
import { canonicalDevice, deviceName, forgetDevices, namedDevices } from './devices.js';
import { subscribedDevices } from './pushNotify.js';

export const LIMIT = 90;
export const ONE_DAY_LIMIT = 30;
const MAX_SHARE = 0.2;
const MIN_BLOCK = 5;          // a few removals are never "too many"
const EVERY_MS = 6 * 3_600_000;
const LOG_FILE = 'device-cleanup.jsonl';

export type Removal = { id: string; name: string | null; last: string; days: number; away: number };
export type Plan = { remove: Removal[]; blocked: boolean };

/** What a run would remove (no side effects). */
export function planCleanup(
  named: ReadonlyArray<{ id: string; name: string }>,
  seen: ReadonlyMap<string, Seen>,
  protect: ReadonlySet<string>,
  today: string,
  daysAfter: (day: string) => number,
): Plan {
  const remove: Removal[] = [];
  for (const d of named) {
    const s = seen.get(d.id);
    if (!s || s.keep || protect.has(d.id)) continue;
    // A day in the future is a clock that was wrong: count it as today.
    const last = s.last > today ? today : s.last;
    const away = daysAfter(last);
    if (away >= (s.days <= 1 ? ONE_DAY_LIMIT : LIMIT)) remove.push({ id: d.id, name: d.name, last, days: s.days, away });
  }
  const blocked = remove.length > Math.max(MIN_BLOCK, Math.ceil(named.length * MAX_SHARE));
  return { remove, blocked };
}

let blockedRun: { at: string; count: number } | null = null;
let running = false;

export const cleanupState = () => ({ blocked: blockedRun, limit: LIMIT, one_day_limit: ONE_DAY_LIMIT });

/** Removals in the last `days` calendar days, from the log file. */
export async function recentRemovals(days = 30): Promise<number> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  try {
    const text = await fs.promises.readFile(path.join(config.localDataDir, LOG_FILE), 'utf8');
    return text.split('\n').filter((l) => l && (JSON.parse(l) as { at: string }).at >= since).length;
  } catch { return 0; }
}

/** One clean-up run; `confirmed`: the owner said yes to a big one. */
export async function runCleanup(confirmed = false): Promise<{ removed: number; blocked: boolean }> {
  if (running) return { removed: 0, blocked: false };
  running = true;
  try {
    const protect = new Set([...adminDeviceIds().map(canonicalDevice), ...(await subscribedDevices())]);
    const plan = planCleanup(namedDevices(), allSeen(), protect, dayOf(), serverDaysAfter);
    if (plan.blocked && !confirmed) {
      blockedRun = { at: new Date().toISOString(), count: plan.remove.length };
      log.warn('device clean-up held back: too many at once, waiting for the owner', { would_remove: plan.remove.length, devices: namedDevices().length });
      return { removed: 0, blocked: true };
    }
    blockedRun = null;
    if (!plan.remove.length) return { removed: 0, blocked: false };
    const ids = new Set(plan.remove.map((r) => r.id));
    const at = new Date().toISOString();
    // The log first: if anything after it fails, what was meant to go is on record.
    await fs.promises.appendFile(path.join(config.localDataDir, LOG_FILE),
      plan.remove.map((r) => JSON.stringify({ at, ...r, name: r.name ?? deviceName(r.id) })).join('\n') + '\n');
    const messages = await dropMessagesTo(ids);
    await forgetDevices(ids);
    forgetSeen(ids);
    await flush();
    log.info('device clean-up', { removed: ids.size, messages_dropped: messages });
    return { removed: ids.size, blocked: false };
  } catch (err) {
    log.warn('device clean-up failed', { err: String(err) });
    return { removed: 0, blocked: false };
  } finally {
    running = false;
  }
}

export function startDeviceCleanup(): void {
  // Not at boot: let the first calls of the day come in first.
  setTimeout(() => void runCleanup(), 10 * 60_000).unref();
  setInterval(() => void runCleanup(), EVERY_MS).unref();
}
