// Guessing which vehicle a rider is on, to fill in the AC tab's vehicle
// number (pages/FaultyPage).
//
// The usual story: open the app at the stop, watch the tram come, close
// the app as it pulls in, board, and 1-5 minutes later open the AC tab.
// So while a stop is open the map keeps a small snapshot of the live
// vehicles coming to it (saveLastWatch, every arrivals refresh), on this
// device only. The AC tab then guesses in two steps:
//   1. At once, from the snapshot alone: the vehicle that was due first,
//      if it was due within WATCH_DUE_S of the last refresh and should
//      have arrived by now.
//   2. Then, if location access is already granted, from where the rider
//      is: the current positions of those lines' vehicles are fetched and
//      the one within NEAR_M wins. The position is compared on the
//      device; it is never sent anywhere.
// The rider still checks the number and taps the button; nothing is
// reported on their behalf.

import { fetchRouteVehicles } from '../api';
import type { VehicleClass } from '../types';

const KEY = 'opentb-last-watch';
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

export type VehicleGuess = {
  fleet: string;
  routeName: string;
  cls: VehicleClass;
  // 'watch': from the stop you were watching; 'near': right next to you.
  how: 'watch' | 'near';
};

export function saveLastWatch(w: LastWatch): void {
  try {
    if (w.vehicles.length > 0) localStorage.setItem(KEY, JSON.stringify(w));
  } catch { /* storage unavailable: no guess later, nothing else breaks */ }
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

// Step 1: from the snapshot alone, no network.
export function guessFromWatch(now = Date.now()): VehicleGuess | null {
  const w = loadLastWatch(now);
  if (!w) return null;
  const elapsed = (now - w.at) / 1000;
  const due = w.vehicles
    .filter((v) => v.eta <= WATCH_DUE_S && v.eta <= elapsed + ARRIVAL_SLACK_S)
    .sort((a, b) => a.eta - b.eta)[0];
  return due ? { fleet: due.fleet, routeName: due.routeName, cls: due.cls, how: 'watch' } : null;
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
export async function guessNearby(now = Date.now()): Promise<VehicleGuess | null> {
  const w = loadLastWatch(now);
  if (!w) return null;
  const pos = await positionIfAllowed();
  if (!pos) return null;
  const { latitude, longitude } = pos.coords;
  const lines = [...new Map(
    [...w.vehicles].sort((a, b) => a.eta - b.eta).map((v) => [v.routeId, v] as const),
  ).values()].slice(0, MAX_LINES);
  const fleets = await Promise.all(lines.map(async (line) => {
    try {
      const res = await fetchRouteVehicles(line.routeId);
      return (res.vehicles ?? []).map((v) => ({ v, line }));
    } catch {
      return [];
    }
  }));
  let best: { fleet: string; line: WatchedVehicle; d: number } | null = null;
  for (const { v, line } of fleets.flat()) {
    if (!v.fleet) continue;
    const d = metres(latitude, longitude, v.lat, v.lon);
    if (!best || d < best.d) best = { fleet: v.fleet, line, d };
  }
  if (!best || best.d > NEAR_M) return null;
  return { fleet: best.fleet, routeName: best.line.routeName, cls: best.line.cls, how: 'near' };
}
