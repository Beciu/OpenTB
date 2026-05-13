// Generic per-upstream rate limiter.
//
// Bounds two things:
//
//   - **Concurrency.** At most `workers` calls are in flight at any
//     given moment. Extra callers queue (FIFO) until a worker frees up.
//   - **Pacing.** Each worker waits at least `minIntervalMs` between
//     consecutive call STARTS. Combined with concurrency this gives a
//     hard sustained rate cap of `workers / (minIntervalMs/1000)`
//     calls per second. With `minIntervalMs = 0` the only cap is
//     concurrency.
//
// The pacing is per-worker (not global) so concurrency × interval is
// the right way to think about ceiling — e.g. 2 workers × 500 ms gap
// = 4 calls/sec sustained, while a single instantaneous burst of 2
// concurrent calls is still allowed.
//
// Used to give each foreign upstream room to breathe even when the
// frontend (or a runaway background job) wants to fire calls faster
// than we'd be a good citizen. Each upstream gets its own Throttle —
// info.stb's existing WorkerPool predates this primitive and stays
// where it is (it carries per-slot identity for token rotation, which
// this primitive doesn't); mo-bi and any future upstream use this.

export type ThrottleOpts = {
  // Maximum concurrent calls allowed.
  workers: number;
  // Minimum ms between consecutive call STARTS on the same worker.
  // 0 disables pacing — concurrency is the only cap.
  minIntervalMs: number;
};

export class Throttle {
  private available: number[];
  private waiters: Array<(slotId: number) => void> = [];
  private lastFireAt: number[];

  constructor(private readonly opts: ThrottleOpts) {
    this.available = Array.from({ length: opts.workers }, (_, i) => i);
    this.lastFireAt = new Array(opts.workers).fill(0);
  }

  // Wraps a function so it acquires a worker slot, waits out the
  // per-worker pacing interval, and releases on completion or error.
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const slotId = await this.acquire();
    try {
      return await fn();
    } finally {
      this.release(slotId);
    }
  }

  private async acquire(): Promise<number> {
    const slotId = this.available.length > 0
      ? this.available.pop()!
      : await new Promise<number>((resolve) => this.waiters.push(resolve));
    if (this.opts.minIntervalMs > 0) {
      const wait = (this.lastFireAt[slotId] + this.opts.minIntervalMs) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    this.lastFireAt[slotId] = Date.now();
    return slotId;
  }

  private release(slotId: number): void {
    const next = this.waiters.shift();
    if (next) next(slotId);
    else this.available.push(slotId);
  }

  // Introspection — useful for /_status and tests.
  inflightCount(): number {
    return this.opts.workers - this.available.length;
  }
  queuedCount(): number {
    return this.waiters.length;
  }
}
