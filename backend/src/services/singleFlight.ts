// Generic single-flight + failure-backoff primitive for cache-refresh
// patterns. Used by polyline + istb timetable services to coordinate
// concurrent stale-cache fetches without dogpiling info.stb.
//
// Two state maps:
//   1. inflight: { key -> Promise }
//      All callers for the same key await the same promise. Cleared in
//      the `finally` block of the underlying work.
//   2. lastFailure: { key -> ms_epoch }
//      When the underlying work throws, we record the timestamp. Future
//      calls within BACKOFF_MS skip the new attempt entirely.
//
// Both maps are bounded by the number of distinct keys ever-seen, which
// for our use cases is at most a few thousand (routes × directions, or
// (line, stop, dir) tuples). Map.delete in the finally keeps the
// inflight map small; lastFailure entries auto-expire on the next
// successful call (or on app restart).
//
// Not cross-process. Single-instance only — same caveat as the rest of
// our cache layer.

export type SingleFlightOpts = {
  // Time after a failure during which retries are skipped (and the
  // caller is told "skipped"). Default: 60s.
  failureBackoffMs?: number;
};

const DEFAULT_FAILURE_BACKOFF_MS = 60_000;

/**
 * Runs `work()` exactly once per `key` while it's in flight. Concurrent
 * callers for the same key await the same promise. If `work` throws,
 * subsequent calls within `failureBackoffMs` short-circuit and return
 * `{ skipped: true }` without re-invoking `work`.
 *
 * Returns:
 *   { skipped: false; result: T } — the work ran (either freshly or
 *      a concurrent call shared the promise)
 *   { skipped: true; reason: 'in_backoff'; lastFailureAt: number } — a
 *      recent failure is still in its cooldown window
 *
 * Note that `skipped` is only ever set when the key is in backoff at
 * the START of the call. Once a call enters the work() phase (no recent
 * failure), it always returns its result (or throws).
 */
export function makeSingleFlight<T>(opts: SingleFlightOpts = {}) {
  const failureBackoffMs = opts.failureBackoffMs ?? DEFAULT_FAILURE_BACKOFF_MS;
  const inflight = new Map<string, Promise<T>>();
  const lastFailure = new Map<string, number>();

  async function run(
    key: string,
    work: () => Promise<T>,
  ): Promise<
    | { skipped: false; result: T }
    | { skipped: true; reason: 'in_backoff'; lastFailureAt: number }
  > {
    const lastFailMs = lastFailure.get(key);
    if (lastFailMs != null && Date.now() - lastFailMs < failureBackoffMs) {
      return { skipped: true, reason: 'in_backoff', lastFailureAt: lastFailMs };
    }
    const existing = inflight.get(key);
    if (existing) {
      const result = await existing;
      return { skipped: false, result };
    }
    const promise = (async () => {
      try {
        const r = await work();
        // Clear any prior failure record on success.
        lastFailure.delete(key);
        return r;
      } catch (err) {
        lastFailure.set(key, Date.now());
        throw err;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, promise);
    const result = await promise;
    return { skipped: false, result };
  }

  // Inspection helpers — useful for tests + admin endpoints.
  function inflightCount(): number { return inflight.size; }
  function backoffCount(): number { return lastFailure.size; }
  function isInBackoff(key: string): boolean {
    const last = lastFailure.get(key);
    return last != null && Date.now() - last < failureBackoffMs;
  }

  return { run, inflightCount, backoffCount, isInBackoff };
}
