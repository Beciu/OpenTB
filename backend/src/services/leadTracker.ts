// Detects when the "lead" bus we stapled info.stb's per-line
// arriving_time onto has departed the stop.
//
// info.stb's /lines/stops/{stopId} returns ONE arriving_time per line.
// We pair it with the bus closest to the stop along the route shape.
// When that bus crosses the stop, info.stb rebases arriving_time to
// the next bus — but our pairing doesn't know, so the previous lead
// keeps the now-stale number.
//
// This module tracks the last poll's (arriving_time, leadFleet) per
// (line, stop, direction) and, on the next poll, decides whether the
// previous lead should be excluded from the candidate list. The
// "departed" signal is a clean upward jump from a low value:
//
//   prev arriving_time was at-or-near 0 AND new arriving_time jumped
//   up by more than DEPARTURE_JUMP_MS.
//
// In normal motion the line's arriving_time only decreases (verified
// empirically — info.stb quantises at 60 s and we've never seen an
// organic upward jump within the dwell-then-depart window). So a
// jump from <= 60 s up to a large value is unambiguous.
//
// Reliability properties:
//   - All entry points wrapped in try/catch; on any internal error
//     we report "no signal" so the caller falls back to current
//     behaviour. A bug here cannot break /arrivals.
//   - State has a hard size cap and a freshness TTL. Stale entries
//     never influence current decisions; the map can never grow
//     unbounded.
//   - State updates are idempotent; concurrent /arrivals calls for
//     the same (line, stop, direction) overwrite cleanly.
//   - No upstream calls of any kind. Pure in-memory bookkeeping.

import { log } from '../log.js';

type StateKey = string;

type Entry = {
  // Most recent arriving_time we saw on the /lines/stops/{stopId}
  // response for this line (seconds-until). May be null when info.stb
  // didn't give one (e.g. schedule-only fallback).
  prevArrivingTime: number | null;
  // Fleet number we stapled the above onto last poll. May be null
  // when no vehicle could be ranked (no live candidates at the time).
  prevLeadFleet: string | null;
  // Wall-clock of last write. Used for TTL and LRU.
  lastSeenAt: number;
};

// Soft cap. Each entry is ~80 bytes, so 5000 ≈ 400 KB. Bound is the
// only thing protecting against runaway growth from a misbehaving
// client / bot crawling /arrivals.
const MAX_ENTRIES = 5000;
// Entries older than this are treated as "no prior signal" and may
// be evicted on the next sweep. 10 minutes is well past any realistic
// poll cadence the frontend would maintain on a single stop.
const STALE_AFTER_MS = 10 * 60 * 1000;
// Departure threshold. Tuned to info.stb's 60s quantisation: a real
// "next bus is now this far away" rebase is typically +120s minimum
// (a clustered next bus) and often hundreds of seconds. Any single
// 60s tick stays well below this and won't false-trigger.
const DEPARTURE_JUMP_S = 120;
// The previous lead's arriving_time must have been <= this for a
// jump to count as "departed". Buses don't depart from far out, they
// depart from at-or-near the stop. Filters out spurious upward
// movement higher up in the prediction (which we never see in practice
// anyway).
const DEPARTURE_FROM_NEAR_S = 60;

const state = new Map<StateKey, Entry>();
let evictCounter = 0;

function makeKey(lineId: number, stopId: string, direction: number): StateKey {
  return `${lineId}|${stopId}|${direction}`;
}

// Lightweight LRU + TTL sweep, amortised across writes. Keeps the
// hot path branch-free under normal load.
function maybeSweep(): void {
  if (++evictCounter < 256) return;
  evictCounter = 0;
  const cutoff = Date.now() - STALE_AFTER_MS;
  for (const [k, v] of state) {
    if (v.lastSeenAt < cutoff) state.delete(k);
  }
  // If still over the cap, drop the oldest entries until we're under.
  if (state.size > MAX_ENTRIES) {
    const byAge = [...state.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt);
    for (const [k] of byAge.slice(0, state.size - MAX_ENTRIES)) state.delete(k);
  }
}

// Caller passes the freshly fetched arriving_time and the fleet that
// was stapled last poll (recorded by their last call to `update`).
// Returns the fleet to exclude from this poll's candidate list, or
// null if the previous lead is still presumed valid.
//
// Stale state (> STALE_AFTER_MS old) yields null — we won't act on
// data the user may have stopped looking at long ago.
export function shouldDropPreviousLead(
  lineId: number,
  stopId: string,
  direction: number,
  currentArrivingTime: number | null,
): string | null {
  try {
    if (currentArrivingTime == null) return null;
    const key = makeKey(lineId, stopId, direction);
    const prev = state.get(key);
    if (!prev) return null;
    if (Date.now() - prev.lastSeenAt > STALE_AFTER_MS) return null;
    if (prev.prevArrivingTime == null || prev.prevLeadFleet == null) return null;
    if (prev.prevArrivingTime > DEPARTURE_FROM_NEAR_S) return null;
    const jump = currentArrivingTime - prev.prevArrivingTime;
    if (jump < DEPARTURE_JUMP_S) return null;
    return prev.prevLeadFleet;
  } catch (err) {
    log.warn('leadTracker.shouldDropPreviousLead failed', { err: String(err) });
    return null;
  }
}

// Record the current poll's lead state so the next poll can compare.
// Should be called exactly once per (line, stop, direction) per poll,
// after the staple has been decided.
export function update(
  lineId: number,
  stopId: string,
  direction: number,
  currentArrivingTime: number | null,
  currentLeadFleet: string | null,
): void {
  try {
    const key = makeKey(lineId, stopId, direction);
    state.set(key, {
      prevArrivingTime: currentArrivingTime,
      prevLeadFleet: currentLeadFleet,
      lastSeenAt: Date.now(),
    });
    maybeSweep();
  } catch (err) {
    log.warn('leadTracker.update failed', { err: String(err) });
  }
}

// Test/debug helper. Not used by production code paths.
export function _stateSize(): number {
  return state.size;
}
