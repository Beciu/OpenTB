// Guessing which vehicle a rider is on, to fill in the AC tab's vehicle
// number (pages/FaultyPage).
//
// The usual story: open the app at the stop, watch the tram come, close
// the app as it pulls in, board, and 1-5 minutes later open the AC tab.
// So while a stop is open, on the map or on a line's page, the app keeps
// a small snapshot of the live vehicles coming to it (saveLastWatch, every
// arrivals refresh), on this device only. A line's page also remembers
// the line, and, when the phone's position is known, which of its
// vehicles was right next to the rider (saveLastLine). The AC tab then
// guesses in two steps:
//   1. At once, from the snapshots alone: the newer of the vehicle that
//      was due first at the stop (if due within WATCH_DUE_S of the last
//      refresh and it should have arrived by now) and the line's vehicle
//      that was next to the rider.
//   2. Then, if location access is already granted, from where the rider
//      is: the current positions of those lines' vehicles are fetched and
//      the one within NEAR_M wins. The position is compared on the
//      device; it is never sent anywhere.
// The rider still checks the number and taps the button; nothing is
// reported on their behalf.

import { fetchRouteVehicles } from '../api';
import type { VehicleClass } from '../types';

const KEY = 'opentb-last-watch';
const LINE_KEY = 'opentb-last-line';
// A snapshot older than this says nothing about the vehicle you are on.
const WATCH_MAX_AGE_MS = 20 * 60 * 1000;
// Only vehicles this close to the stop at the last refresh are boarding
// candidates.
const WATCH_DUE_S = 180;
// A vehicle due this long after the last refresh can't have arrived yet.
const ARRIVAL_SLACK_S = 60;
// How close a live vehicle must be to the rider to count as theirs
// (GPS and AVL positions both drift).
const NEAR_M = 250;
// Lines whose vehicles are checked against the rider's position.
const MAX_LINES = 3;

export type WatchedVehicle = {
  fleet: string;
  routeId: string;
  routeName: string;
  cls: VehicleClass;
  // Seconds to the stop at the snapshot.
  eta: number;
};

export type LastWatch = {
  at: number;
  stopId: string;
  vehicles: WatchedVehicle[];
};

// The line last open in the Lines tab.
export type LastLine = {
  at: number;
  routeId: string;
  routeName: string;
  cls: VehicleClass;
  // Its vehicle within NEAR_M of the rider at that moment, if any.
  near: string | null;
};

export type VehicleGuess = {
  fleet: string;
  routeName: string;
  cls: VehicleClass;
  // 'watch': from the stop you were watching; 'line': next to you on the
  // line you were following; 'near': right next to you now.
  how: 'watch' | 'line' | 'near';
};

export function saveLastWatch(w: LastWatch): void {
  try {
    if (w.vehicles.length > 0) localStorage.setItem(KEY, JSON.stringify(w));
  } catch { /* storage unavailable: no guess later, nothing else breaks */ }
}

// Called at every vehicle refresh of a line's page. `pos` is the phone's
// position when the page knows it; it stays on the device.
export function saveLastLine(
  line: Omit<LastLine, 'at' | 'near'>,
  vehicles: Array<{ fleet: string; lat: number; lon: number }>,
  pos: { lat: number; lon: number } | null,
): void {
  let near: string | null = null;
  if (pos) {
    let best = NEAR_M;
    for (const v of vehicles) {
      if (!v.fleet) continue;
      const d = metres(pos.lat, pos.lon, v.lat, v.lon);
      if (d <= best) { best = d; near = v.fleet; }
    }
  }
  try {
    localStorage.setItem(LINE_KEY, JSON.stringify({ ...line, at: Date.now(), near } satisfies LastLine));
  } catch { /* storage unavailable: no guess later */ }
}

function loadLastLine(now: number): LastLine | null {
  try {
    const l = JSON.parse(localStorage.getItem(LINE_KEY) ?? 'null') as LastLine | null;
    if (!l || typeof l.routeId !== 'string' || now - l.at > WATCH_MAX_AGE_MS) return null;
    return l;
  } catch {
    return null;
  }
}

function loadLastWatch(now: number): LastWatch | null {
  try {
    const w = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LastWatch | null;
    if (!w || !Array.isArray(w.vehicles) || now - w.at > WATCH_MAX_AGE_MS) return null;
    return w;
  } catch {
    return null;
  }
}

// Step 1: from the snapshots alone, no network. The newer one wins.
export function guessFromWatch(now = Date.now()): VehicleGuess | null {
  const w = loadLastWatch(now);
  const elapsed = w ? (now - w.at) / 1000 : 0;
  const due = w?.vehicles
    .filter((v) => v.eta <= WATCH_DUE_S && v.eta <= elapsed + ARRIVAL_SLACK_S)
    .sort((a, b) => a.eta - b.eta)[0];
  const l = loadLastLine(now);
  const lineGuess: VehicleGuess | null = l?.near
    ? { fleet: l.near, routeName: l.routeName, cls: l.cls, how: 'line' }
    : null;
  const watchGuess: VehicleGuess | null = due
    ? { fleet: due.fleet, routeName: due.routeName, cls: due.cls, how: 'watch' }
    : null;
  if (lineGuess && watchGuess) return l!.at >= w!.at ? lineGuess : watchGuess;
  return lineGuess ?? watchGuess;
}

function metres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const x = (bLon - aLon) * r * Math.cos(((aLat + bLat) / 2) * r);
  const y = (bLat - aLat) * r;
  return Math.hypot(x, y) * 6_371_000;
}

async function positionIfAllowed(): Promise<GeolocationPosition | null> {
  if (!('geolocation' in navigator)) return null;
  try {
    // Never prompt from the AC tab: only use a permission already given.
    const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (p && p.state !== 'granted') return null;
  } catch { /* no Permissions API: fall through, the browser decides */ }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), {
      enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000,
    });
  });
}

// Step 2: the watched lines' vehicle right next to the rider, if any.
// The line followed in the Lines tab comes first, then the watched stop's.
export async function guessNearby(now = Date.now()): Promise<VehicleGuess | null> {
  const w = loadLastWatch(now);
  const l = loadLastLine(now);
  if (!w && !l) return null;
  const pos = await positionIfAllowed();
  if (!pos) return null;
  const { latitude, longitude } = pos.coords;
  const watched: Array<Pick<WatchedVehicle, 'routeId' | 'routeName' | 'cls'>> =
    [...(w?.vehicles ?? [])].sort((a, b) => a.eta - b.eta);
  if (l) watched.unshift(l);
  const seen = new Set<string>();
  const lines = watched.filter((v) => !seen.has(v.routeId) && seen.add(v.routeId)).slice(0, MAX_LINES);
  const fleets = await Promise.all(lines.map(async (line) => {
    try {
      const res = await fetchRouteVehicles(line.routeId);
      // Positions minutes old (info.stb down) can't tell which one you're on.
      if (res.live === 'stale') return [];
      return (res.vehicles ?? []).map((v) => ({ v, line }));
    } catch {
      return [];
    }
  }));
  let best: { fleet: string; line: (typeof lines)[number]; d: number } | null = null;
  for (const { v, line } of fleets.flat()) {
    if (!v.fleet) continue;
    const d = metres(latitude, longitude, v.lat, v.lon);
    if (!best || d < best.d) best = { fleet: v.fleet, line, d };
  }
  if (!best || best.d > NEAR_M) return null;
  return { fleet: best.fleet, routeName: best.line.routeName, cls: best.line.cls, how: 'near' };
}
