// Lightweight in-memory health tracker for the three upstreams we use.
// Each fetcher calls recordSuccess() or recordFailure() after a
// round-trip. Services consult isHealthy() to decide whether to attempt
// new fetches (back off when the upstream is clearly broken) and the
// /api/v1/_status endpoint surfaces the current state for ops + the
// frontend debug overlay.
//
// Health predicate:
//   healthy = consecutiveFailures < MAX_CONSECUTIVE_FAILURES
//           OR lastSuccessAt > now - HEALTHY_WINDOW_MS
//
// Both conditions are forgiving on purpose: a single bad poll shouldn't
// flip the whole service to "unhealthy," but a sustained failure run
// (consecutive misses) eventually does. A recent success resets the
// consecutive counter, so a flapping upstream that occasionally works
// reads as healthy.

import { log } from '../log.js';

export type UpstreamName = 'info_stb' | 'mo_bi' | 'gtfs';

// 3 consecutive failures is the sweet spot: low enough that the gate
// trips fast under a real outage (≤3×upstreamTimeoutMs ≈ 45 s of
// pain before user-driven calls start failing instantly), high enough
// to tolerate the occasional one-off transient blip. A single success
// resets the streak.
const MAX_CONSECUTIVE_FAILURES = 3;
const HEALTHY_WINDOW_MS = 5 * 60_000;

type State = {
  name: UpstreamName;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  consecutiveFailures: number;
  lastError: string | null;
};

const state: Record<UpstreamName, State> = {
  info_stb: makeInitial('info_stb'),
  mo_bi:    makeInitial('mo_bi'),
  gtfs:     makeInitial('gtfs'),
};

function makeInitial(name: UpstreamName): State {
  return {
    name,
    lastSuccessAt: null,
    lastFailureAt: null,
    consecutiveFailures: 0,
    lastError: null,
  };
}

export function recordSuccess(name: UpstreamName): void {
  const s = state[name];
  s.lastSuccessAt = Date.now();
  s.consecutiveFailures = 0;
  s.lastError = null;
}

export function recordFailure(name: UpstreamName, err: unknown): void {
  const s = state[name];
  s.lastFailureAt = Date.now();
  s.consecutiveFailures += 1;
  s.lastError = err instanceof Error ? err.message : String(err);
  // Log a transition at the warning boundary so ops sees something
  // before total failure but not for every single error.
  if (s.consecutiveFailures === MAX_CONSECUTIVE_FAILURES) {
    log.warn('upstream health: marked unhealthy', {
      name,
      consecutiveFailures: s.consecutiveFailures,
      lastError: s.lastError,
    });
  }
}

export function isHealthy(name: UpstreamName): boolean {
  const s = state[name];
  // Pessimistic at boot: if the upstream has failed at least once and
  // we've never seen a success, treat as unhealthy. Otherwise the gate
  // doesn't trip until the threshold count accumulates — which at
  // ~15s per timeout means 45s+ of user-facing waits before the first
  // request fast-fails. This rule only applies until the first ever
  // success; thereafter we use the count + recency rules below.
  if (s.lastSuccessAt == null && s.consecutiveFailures > 0) return false;
  // Under the trip threshold → healthy. Allows a few transient blips
  // to pass without flipping the upstream off for a real user-visible
  // outage like a single 504 on a stop the upstream doesn't track.
  if (s.consecutiveFailures < MAX_CONSECUTIVE_FAILURES) return true;
  // Over the threshold: a recent success within the healthy window
  // forgives the streak (the count would have been reset on success,
  // so we're here only if the streak resumed). Otherwise unhealthy.
  return s.lastSuccessAt != null
    && Date.now() - s.lastSuccessAt < HEALTHY_WINDOW_MS;
}

// Standard error shape for upstream-related failures. `reason` enumerates
// the discrete failure modes that callers may want to branch on:
//
//   - 'unhealthy'     — upstream marked unhealthy by isHealthy(); the gate
//                       short-circuited before any fetch went out.
//   - 'no_auth'       — upstream requires auth and we have no usable
//                       credential right now (token cooldown / refresh
//                       failure). Distinct from 'unhealthy' so callers can
//                       see the precise cause.
//   - 'cooldown'      — upstream-specific 412-style throttle / explicit
//                       cooldown timer is active.
//   - 'http'          — upstream responded with a non-2xx, non-throttle status.
//   - 'network'       — fetch() threw (DNS, TLS, timeout, socket reset).
//   - 'parse'         — response body couldn't be parsed.
//
// Throwing this rather than ad-hoc Error('...unavailable') strings means
// log lines + /_status snapshots stay uniform, and tests can branch on
// `reason` instead of string-matching.
export type UpstreamErrorReason =
  | 'unhealthy'
  | 'no_auth'
  | 'cooldown'
  | 'http'
  | 'network'
  | 'parse';

export class UpstreamError extends Error {
  readonly upstream: UpstreamName;
  readonly reason: UpstreamErrorReason;
  constructor(upstream: UpstreamName, reason: UpstreamErrorReason, detail: string) {
    super(`[${upstream}] ${reason}: ${detail}`);
    this.name = 'UpstreamError';
    this.upstream = upstream;
    this.reason = reason;
  }
}

// Convenience guard: if the upstream is unhealthy, throw the standard
// error and short-circuit the call site. Use at user-driven entry points
// where we'd rather fail fast than burn another 15 s on a timeout.
// Background pollers (auth refresh, alerts poller, route mapping sync)
// should NOT use this — they're the recovery probes that detect when the
// upstream comes back.
export function assertHealthy(name: UpstreamName): void {
  if (!isHealthy(name)) {
    throw new UpstreamError(name, 'unhealthy', 'call skipped');
  }
}

export type HealthSnapshot = {
  name: UpstreamName;
  healthy: boolean;
  last_success_at: number | null;
  last_failure_at: number | null;
  consecutive_failures: number;
  last_error: string | null;
};

export function snapshot(name: UpstreamName): HealthSnapshot {
  const s = state[name];
  return {
    name: s.name,
    healthy: isHealthy(name),
    last_success_at: s.lastSuccessAt,
    last_failure_at: s.lastFailureAt,
    consecutive_failures: s.consecutiveFailures,
    last_error: s.lastError,
  };
}

export function snapshotAll(): Record<UpstreamName, HealthSnapshot> {
  return {
    info_stb: snapshot('info_stb'),
    mo_bi:    snapshot('mo_bi'),
    gtfs:     snapshot('gtfs'),
  };
}
