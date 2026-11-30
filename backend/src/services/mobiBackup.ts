// mo-bi standing in for info.stb: while info.stb sends no vehicles for a
// line, the line's vehicles come from mo-bi's busData instead, filtered
// so a vehicle shows only on the line it really runs.
//
// Measured on 2026-11-25 (35,469 sightings of 1,326 vehicles, info.stb
// as the truth, scratchpad mobi_pair): both feeds use the same internal
// vehicle id and the same positions (median gap 0 m), but mo-bi's line
// (trip.routeId) is wrong for 27% of the vehicles (buses 33%, trams
// 12%). Two rules put that right:
//   1. The line info.stb last gave the vehicle, when it gave one in the
//      last STICKY_MS: still right 99.9% of the time 20 minutes later.
//      The vehicle shows on that line only, whatever mo-bi says, and only
//      while it is on the line's road (a vehicle off to the depot or on
//      another line's road isn't shown).
//   2. Otherwise mo-bi's line, kept only when the vehicle is on that
//      line's road (within ON_ROUTE_M of its shape): 96.7% right, and
//      no rightly placed vehicle is lost.
// The direction comes from the nearer of the two shapes (right 99.8%).
// Where both directions share the road (about 2 in 3 sightings): from
// the way the vehicle moved along them over the last 40 s or more (right
// 98.4%); else mo-bi's own, only when mo-bi has the vehicle on this line
// (97% right; on a wrong line it is a coin toss).
//
// The line memory comes from every info.stb list OpenTB fetches, and from
// a slow pass over every line every 25 minutes, 45 at night (services/lineSweep):
// riders open only a few lines an hour, too few to know most vehicles.
// The pass also narrows rule 2 (odd cases found in the same data):
//   - a vehicle info.stb hasn't listed on any line for EVER_LISTED_MS is
//     out of passenger service (depot runs, tests: tram 11, 102, 73);
//   - a line where mo-bi's own line is often wrong (452, 468, 246, 457:
//     about 1 in 5) loses rule 2: each pass checks, per line, whether the
//     vehicles mo-bi puts on its road are on info.stb's list.
// The memory is kept in local-data/mobi-backup.json, so a restart during
// an outage doesn't lose it. Its 3 hours count only while info.stb lists
// vehicles: an outage of any length doesn't wear it out.
//
// The backup also stands in when info.stb answers but lists no vehicle on
// a line for EMPTY_FOR_MS (EMPTY_ANSWERS answers in a row). A line with
// no service lists none too, so then only remembered vehicles that are
// moving on the line's road count, and at least two of them.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { distanceAlongShape, haversine, projectOntoSegment, type LatLon } from './geo.js';
import { earlierPosition, fetchBusData, isVehicleFresh, lastBusData } from './mobi.js';
import { fleetOfVehicleId } from './fleetRegistry.js';

// shortcut: measured over 20 minutes only; a longer recording would tell
// how long a vehicle keeps its line (STB vehicles mostly keep one a day).
const STICKY_MS = 3 * 3_600_000;
const ON_ROUTE_M = 30;
// A vehicle on its known line: a little slack for GPS on wide roads.
const ON_KNOWN_ROUTE_M = 100;
// Two shapes closer than this to the vehicle can't tell the direction.
const DIRECTION_MARGIN_M = 15;
// The way it moves: from where it was at least this long before, and only
// when it moved at least MOVED_M (GPS jitter at a stop says nothing).
const HEADING_AFTER_MS = 40_000;
const MOVED_M = 30;

const EVER_LISTED_MS = 7 * 86_400_000;
// mo-bi's own line is trusted on a line only while at least MIN_TRUST of
// the vehicles it puts on the line's road are on info.stb's list there,
// once there are MIN_SAMPLES to tell.
// shortcut: a line with fewer samples is trusted; mo-bi rarely puts
// vehicles on it, so it adds few. Revisit if one shows up wrong.
const MIN_TRUST = 0.9;
const MIN_SAMPLES = 10;
// Counts are halved past this, so old passes fade.
const TRUST_CAP = 200;
const FILE = 'mobi-backup.json';
const EMPTY_FOR_MS = 3 * 60_000;
const EMPTY_ANSWERS = 3;

// Internal vehicle id → the info.stb line it was last listed on.
const lastLine = new Map<string, { lineId: number; at: number }>();
// GTFS route id → vehicles mo-bi put on the line's road that info.stb
// listed there (hits) or not (misses).
const trust = new Map<string, { hits: number; misses: number }>();
// When the last full pass ended: until there is one, "never listed"
// means "not known yet" and doesn't hide a vehicle.
let passedAt = 0;
// When info.stb last listed a vehicle on any line (0: not since start).
let listedAt = 0;
// info.stb line id and direction → since when, and for how many answers,
// it lists none there. Per direction: one direction listing vehicles says
// nothing about the other.
const emptySince = new Map<string, { at: number; n: number; last: number }>();

export function noteInfoStbLine(lineId: number, dir: number, vehicles: Array<{ id: number }>): void {
  const at = Date.now();
  const key = `${lineId}:${dir}`;
  if (vehicles.length) {
    listedAt = at;
    emptySince.delete(key);
  } else {
    const e = emptySince.get(key);
    // A gap longer than EMPTY_FOR_MS since the last empty answer: a new spell.
    if (e && at - e.last <= EMPTY_FOR_MS) { e.n++; e.last = at; } else emptySince.set(key, { at, n: 1, last: at });
  }
  for (const v of vehicles) lastLine.set(String(v.id), { lineId, at });
}

// info.stb answers for the line but has listed no vehicle for a while, in
// every one of the asked directions.
export function infoStbListsNone(lineId: number, dirs: readonly number[]): boolean {
  return dirs.length > 0 && dirs.every((d) => {
    const e = emptySince.get(`${lineId}:${d}`);
    return !!e && e.n >= EMPTY_ANSWERS && Date.now() - e.at >= EMPTY_FOR_MS;
  });
}

function distanceToShape(p: LatLon, shape: LatLon[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < shape.length; i++) {
    const d = haversine(p, projectOntoSegment(p, shape[i], shape[i + 1]));
    if (d < best) best = d;
  }
  return best;
}

// 0 or 1 when moving from `from` to `to` goes forward along one shape and
// back along the other; null when that can't tell.
function directionOfTravel(from: LatLon, to: LatLon, shape: { tour: LatLon[]; retour: LatLon[] }): 0 | 1 | null {
  if (haversine(from, to) < MOVED_M) return null;
  const onTour = distanceAlongShape(from, to, shape.tour, ON_KNOWN_ROUTE_M);
  const onRetour = distanceAlongShape(from, to, shape.retour, ON_KNOWN_ROUTE_M);
  if (typeof onTour === 'number' && onTour > 0 && onRetour === 'past') return 0;
  if (typeof onRetour === 'number' && onRetour > 0 && onTour === 'past') return 1;
  return null;
}

function mobiLineTrusted(routeId: string): boolean {
  const t = trust.get(routeId);
  if (!t || t.hits + t.misses < MIN_SAMPLES) return true;
  return t.hits / (t.hits + t.misses) >= MIN_TRUST;
}

// One line's check in a pass: `listed`, the ids info.stb lists on it in
// both directions now, against the vehicles mo-bi puts on its road.
export async function checkMobiLine(routeId: string, listed: Set<string>, shape: { tour: LatLon[]; retour: LatLon[] }): Promise<void> {
  const raw = lastBusData();
  const now = Date.now();
  let hits = 0, misses = 0;
  for (const e of raw) {
    const v = e.vehicle;
    const id = v?.vehicle?.id;
    if (!v?.position || id == null || String(v.trip?.routeId ?? '') !== routeId) continue;
    if (!isVehicleFresh(e, now, config.vehiclePositionMaxAgeMs)) continue;
    const p: LatLon = [v.position.latitude, v.position.longitude];
    if (Math.min(distanceToShape(p, shape.tour), distanceToShape(p, shape.retour)) > ON_ROUTE_M) continue;
    if (listed.has(String(id))) hits++; else misses++;
  }
  if (!hits && !misses) return;
  const t = trust.get(routeId) ?? { hits: 0, misses: 0 };
  t.hits += hits; t.misses += misses;
  if (t.hits + t.misses > TRUST_CAP) { t.hits /= 2; t.misses /= 2; }
  trust.set(routeId, t);
}

export async function loadBackupMemory(): Promise<void> {
  try {
    const j = JSON.parse(await fs.promises.readFile(path.join(config.localDataDir, FILE), 'utf8')) as {
      passedAt?: number; listedAt?: number; lines?: Record<string, [number, number]>; trust?: Record<string, [number, number]>;
    };
    passedAt = j.passedAt ?? 0;
    listedAt = Math.max(listedAt, j.listedAt ?? 0);
    for (const [id, [lineId, at]] of Object.entries(j.lines ?? {})) if (!lastLine.has(id)) lastLine.set(id, { lineId, at });
    for (const [r, [hits, misses]] of Object.entries(j.trust ?? {})) trust.set(r, { hits, misses });
  } catch { /* none yet */ }
}

export async function saveBackupMemory(passEnded: boolean): Promise<void> {
  const now = Date.now();
  if (passEnded) passedAt = now;
  const lines: Record<string, [number, number]> = {};
  for (const [id, l] of lastLine) {
    if (now - l.at > EVER_LISTED_MS) lastLine.delete(id);
    else lines[id] = [l.lineId, l.at];
  }
  const t: Record<string, [number, number]> = {};
  for (const [r, x] of trust) t[r] = [Math.round(x.hits * 10) / 10, Math.round(x.misses * 10) / 10];
  const file = path.join(config.localDataDir, FILE);
  try {
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify({ passedAt, listedAt, lines, trust: t }));
    await fs.promises.rename(`${file}.tmp`, file);
  } catch (err) {
    log.warn('mo-bi backup memory not saved', { err: String(err) });
  }
}

// For the admins: lines where mo-bi's own line isn't trusted now.
export function untrustedMobiLines(): string[] {
  return [...trust.keys()].filter((r) => !mobiLineTrusted(r));
}

// Night lines: N1, N101… (short name N and a number).
export const isNightLine = (name: string): boolean => /^N\d/i.test(name);

export type BackupVehicle = { id: number; fleet: string; lat: number; lon: number; dir: 0 | 1 };

// The line's vehicles in mo-bi, in the asked directions. Empty when mo-bi
// has none for it (not every line is in mo-bi) or isn't answering.
// `listsNone`: info.stb answers but lists none (see the top of the file).
export async function mobiBackupVehicles(
  route: { routeId: string; infoStbLineId: number; night?: boolean; listsNone?: boolean },
  dirs: Array<0 | 1>,
  shape: { tour: LatLon[]; retour: LatLon[] },
): Promise<BackupVehicle[]> {
  if (shape.tour.length < 2 && shape.retour.length < 2) return [];
  const bothShapes = shape.tour.length >= 2 && shape.retour.length >= 2;
  const raw = await fetchBusData().catch(() => []);
  const now = Date.now();
  // The memory's clock stops while info.stb lists nothing.
  const clock = listedAt ? Math.min(now, listedAt) : now;
  const out: BackupVehicle[] = [];
  const seen = new Set<string>();
  const mobiLineOk = mobiLineTrusted(route.routeId);
  for (const e of raw) {
    const v = e.vehicle;
    const id = v?.vehicle?.id;
    if (!v?.position || id == null || !isVehicleFresh(e, now, config.vehiclePositionMaxAgeMs)) continue;
    if (seen.has(String(id))) continue;
    const known = lastLine.get(String(id));
    const sticky = known && clock - known.at <= STICKY_MS ? known.lineId : null;
    if (sticky != null) {
      if (sticky !== route.infoStbLineId) continue;
    } else {
      // Night lines share roads and mo-bi swaps their buses often (two night
      // tests, 28 Nov 2026: its own line often wrong, the memory 100% right).
      if (route.night || route.listsNone) continue;
      if (!mobiLineOk || String(v.trip?.routeId ?? '') !== route.routeId) continue;
      if (passedAt > 0 && !(known && now - known.at <= EVER_LISTED_MS)) continue;
    }
    const p: LatLon = [v.position.latitude, v.position.longitude];
    const dTour = distanceToShape(p, shape.tour);
    const dRetour = distanceToShape(p, shape.retour);
    if (Math.min(dTour, dRetour) > (sticky != null ? ON_KNOWN_ROUTE_M : ON_ROUTE_M)) continue;
    const own = String(v.trip?.routeId ?? '') === route.routeId ? v.trip?.directionId : null;
    const before = earlierPosition(String(id), HEADING_AFTER_MS);
    if (route.listsNone && !(before && haversine(before, p) >= MOVED_M)) continue;
    // With one direction's shape missing, nearness says nothing: only
    // mo-bi's own direction is left, else the vehicle is not shown.
    const dir: 0 | 1 | null = bothShapes && Math.abs(dTour - dRetour) >= DIRECTION_MARGIN_M
      ? (dTour < dRetour ? 0 : 1)
      : (bothShapes && before ? directionOfTravel(before, p, shape) : null)
        ?? (own === 0 || own === '0' ? 0 : own === 1 || own === '1' ? 1 : null);
    if (dir == null || !dirs.includes(dir)) continue;
    const fleet = v.vehicle?.th_id != null ? String(v.vehicle.th_id) : fleetOfVehicleId(String(id));
    const n = Number(id);
    if (!fleet || !Number.isFinite(n)) continue;
    seen.add(String(id));
    out.push({ id: n, fleet, lat: p[0], lon: p[1], dir });
  }
  return route.listsNone && out.length < 2 ? [] : out;
}
