// Remembers how close each live vehicle has come to a stop, so one that
// has plainly pulled away can be dropped from that stop's arrivals.
//
// The geometric test in distanceAlongShape answers "is it past the
// platform on the route line", which is the right question but a fragile
// one: info.stb's AVL positions lag, a route can touch the same street
// twice, and a shape that is a few metres off the kerb can keep a
// departing vehicle projecting just short of the stop. This tracker adds
// the blunt physical fact instead: it got close, and now it is getting
// further away, so it has gone.

import { log } from '../log.js';

type Key = string;

type Entry = {
  // Closest approach seen so far, in metres.
  minDist: number;
  // Epoch-ms of the moment we first called it departed, else null.
  departedAt: number | null;
  seenAt: number;
};

// How close a vehicle has to come before "it is moving away again" can
// mean anything. A bus that never gets nearer than this was never at
// the stop, so it is still approaching however its distance wobbles.
const ARRIVED_M = 80;
// Moving this much further out than its closest approach = departed.
// Comfortably above AVL jitter (which is a few tens of metres) and
// below a typical inter-stop gap.
const DEPARTED_M = 80;
// A departure counts as "just now" for this long. Used to drop the
// stale "0 min" the upstream keeps serving for a bus that has left.
const JUST_DEPARTED_MS = 60_000;
// Entries older than this are forgotten: the vehicle is on another run.
const STALE_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 20_000;

const state = new Map<Key, Entry>();
let evictCounter = 0;

function makeKey(lineId: number, stopId: string, direction: number, fleet: string): Key {
  return `${lineId}|${stopId}|${direction}|${fleet}`;
}

function maybeSweep(): void {
  if (++evictCounter < 512) return;
  evictCounter = 0;
  const cutoff = Date.now() - STALE_MS;
  for (const [k, v] of state) {
    if (v.seenAt < cutoff) state.delete(k);
  }
  if (state.size > MAX_ENTRIES) {
    const byAge = [...state.entries()].sort((a, b) => a[1].seenAt - b[1].seenAt);
    for (const [k] of byAge.slice(0, state.size - MAX_ENTRIES)) state.delete(k);
  }
}

export type ApproachState = {
  // The vehicle reached this stop and is now leaving it.
  departed: boolean;
  // …and it happened within the last minute, so the upstream's ETA for
  // it is probably still in the list.
  justDeparted: boolean;
};

const APPROACHING: ApproachState = { departed: false, justDeparted: false };

// Feed one poll's straight-line distance from vehicle to stop.
export function note(
  lineId: number,
  stopId: string,
  direction: number,
  fleet: string,
  distM: number,
): ApproachState {
  try {
    if (!Number.isFinite(distM)) return APPROACHING;
    const key = makeKey(lineId, stopId, direction, fleet);
    const now = Date.now();
    const prev = state.get(key);
    const fresh = prev && now - prev.seenAt <= STALE_MS ? prev : null;

    // Coming back in (a loop route, or jitter that overshot) resets the
    // reading: treat this as a fresh approach to the stop.
    if (fresh?.departedAt != null && distM <= fresh.minDist + DEPARTED_M / 2) {
      state.set(key, { minDist: distM, departedAt: null, seenAt: now });
      maybeSweep();
      return APPROACHING;
    }

    const minDist = Math.min(fresh?.minDist ?? Infinity, distM);
    const departed =
      minDist <= ARRIVED_M && distM >= minDist + DEPARTED_M;
    const departedAt = departed ? fresh?.departedAt ?? now : null;
    state.set(key, { minDist, departedAt, seenAt: now });
    maybeSweep();

    if (!departed || departedAt == null) return APPROACHING;
    return { departed: true, justDeparted: now - departedAt <= JUST_DEPARTED_MS };
  } catch (err) {
    log.warn('vehicleApproach.note failed', { err: String(err) });
    return APPROACHING;
  }
}

// Test helper.
export function _reset(): void {
  state.clear();
}
