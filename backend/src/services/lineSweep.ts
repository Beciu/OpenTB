// A slow pass over every line's info.stb vehicle list, every 25 minutes
// by day and every 45 at night (NIGHT_FROM_H to NIGHT_TO_H, Bucharest time),
// for the mo-bi backup's memory of which line each vehicle runs
// (services/mobiBackup): riders open only a few lines an hour. About 400
// requests a pass, one every STEP_MS; each waits until no request from a
// person is being answered, at most 10 minutes (theirs come first and feed
// the memory anyway).
// Stopped while info.stb is down.

import { isNotNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes } from '../db/schema.js';
import { log } from '../log.js';
import { classifyRouteType, getPolicy } from './dataPolicy.js';
import { checkMobiLine, loadBackupMemory, saveBackupMemory } from './mobiBackup.js';
import { getOrFetchPolyline } from './polylineSync.js';
import { fetchVehicles } from './stbInfo.js';
import * as upstreamHealth from './upstreamHealth.js';
import { userRequestsInFlight } from './userActivity.js';

const DAY_EVERY_MS = 25 * 60_000;
const NIGHT_EVERY_MS = 45 * 60_000;
const FIRST_PASS_AFTER_MS = 2 * 60_000;
const STEP_MS = 3_000;
const BUSY_WAIT_MS = 5_000;
// shortcut: goes ahead after this much waiting anyway; at STB's volume the
// flag may rarely be 0, so rework the waiting rule then.
const MAX_WAIT_MS = 10 * 60_000;
const NIGHT_FROM_H = 23;
const NIGHT_TO_H = 5;
const hourNow = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hour: '2-digit', hour12: false }).format(new Date())) % 24;
const isNight = () => { const h = hourNow(); return h >= NIGHT_FROM_H || h < NIGHT_TO_H; };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms).unref());

async function pass(): Promise<void> {
  const rows = await db.select({ routeId: routes.routeId, routeType: routes.routeType, lineId: routes.infoStbLineId })
    .from(routes).where(isNotNull(routes.infoStbLineId));
  let lines = 0;
  for (const r of rows) {
    if (r.lineId == null || getPolicy(classifyRouteType(r.routeType)).liveVehicles === 'none') continue;
    const listed = new Set<string>();
    let whole = true;
    for (const dir of [0, 1] as const) {
      if (!upstreamHealth.isHealthy('info_stb')) {
        log.info('line sweep stopped: info.stb down', { lines });
        await saveBackupMemory(false);
        return;
      }
      await sleep(STEP_MS);
      const waitFrom = Date.now();
      while (userRequestsInFlight() > 0 && Date.now() - waitFrom < MAX_WAIT_MS) await sleep(BUSY_WAIT_MS);
      const list = await fetchVehicles(r.lineId, dir).catch(() => null);
      if (!list) { whole = false; continue; }
      for (const v of list) listed.add(String(v.id));
    }
    lines++;
    if (!whole) continue;
    const shape = await getOrFetchPolyline(r.routeId, r.lineId).catch(() => null);
    if (shape) await checkMobiLine(r.routeId, listed, shape);
  }
  await saveBackupMemory(true);
  log.info('line sweep done', { lines });
}

export async function startLineSweep(): Promise<void> {
  await loadBackupMemory();
  const loop = async () => {
    const started = Date.now();
    await pass().catch((err) => log.warn('line sweep failed', { err: String(err) }));
    const every = isNight() ? NIGHT_EVERY_MS : DAY_EVERY_MS;
    setTimeout(() => { void loop(); }, Math.max(60_000, started + every - Date.now())).unref();
  };
  setTimeout(() => { void loop(); }, FIRST_PASS_AFTER_MS).unref();
}
