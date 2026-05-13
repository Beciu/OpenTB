// Detects when the bus we stapled info.stb's per-line arriving_time
// onto has departed. Triggers on a clean upward jump from a low value
// (prev <= 60 s, new - prev >= 120 s) — info.stb's per-line ETA
// rebases to the next bus when the lead crosses the stop, and the
// quantisation is 60 s so a single tick can't false-fire.

import { log } from '../log.js';

type StateKey = string;

type Entry = {
  prevArrivingTime: number | null;
  prevLeadFleet: string | null;
  lastSeenAt: number;
};

// 5000 entries ≈ 400 KB; protects against unbounded growth.
const MAX_ENTRIES = 5000;
// State older than this is treated as no prior signal.
const STALE_AFTER_MS = 10 * 60 * 1000;
const DEPARTURE_JUMP_S = 120;
const DEPARTURE_FROM_NEAR_S = 60;

const state = new Map<StateKey, Entry>();
let evictCounter = 0;

function makeKey(lineId: number, stopId: string, direction: number): StateKey {
  return `${lineId}|${stopId}|${direction}`;
}

// Amortised LRU + TTL sweep — keeps the hot path branch-free.
function maybeSweep(): void {
  if (++evictCounter < 256) return;
  evictCounter = 0;
  const cutoff = Date.now() - STALE_AFTER_MS;
  for (const [k, v] of state) {
    if (v.lastSeenAt < cutoff) state.delete(k);
  }
  if (state.size > MAX_ENTRIES) {
    const byAge = [...state.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt);
    for (const [k] of byAge.slice(0, state.size - MAX_ENTRIES)) state.delete(k);
  }
}

// Returns the fleet to exclude from this poll, or null when the
// previous lead is still presumed valid (or we have no prior signal).
export function shouldDropPreviousLead(
  lineId: number,
  stopId: string,
  direction: number,
  currentArrivingTime: number | null,
): string | null {
  try {
    if (currentArrivingTime == null) return null;
    const prev = state.get(makeKey(lineId, stopId, direction));
    if (!prev) return null;
    if (Date.now() - prev.lastSeenAt > STALE_AFTER_MS) return null;
    if (prev.prevArrivingTime == null || prev.prevLeadFleet == null) return null;
    if (prev.prevArrivingTime > DEPARTURE_FROM_NEAR_S) return null;
    if (currentArrivingTime - prev.prevArrivingTime < DEPARTURE_JUMP_S) return null;
    return prev.prevLeadFleet;
  } catch (err) {
    log.warn('leadTracker.shouldDropPreviousLead failed', { err: String(err) });
    return null;
  }
}

// Record this poll's staple so the next poll can compare. Caller
// should only invoke this when there's a real lead — skipping the
// call on empty-live polls preserves the prior baseline so a real
// departure-jump immediately after a gap still fires.
export function update(
  lineId: number,
  stopId: string,
  direction: number,
  currentArrivingTime: number | null,
  currentLeadFleet: string | null,
): void {
  try {
    state.set(makeKey(lineId, stopId, direction), {
      prevArrivingTime: currentArrivingTime,
      prevLeadFleet: currentLeadFleet,
      lastSeenAt: Date.now(),
    });
    maybeSweep();
  } catch (err) {
    log.warn('leadTracker.update failed', { err: String(err) });
  }
}

// Test helper.
export function _stateSize(): number {
  return state.size;
}
