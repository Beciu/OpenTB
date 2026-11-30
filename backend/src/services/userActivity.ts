// When someone last used the app: the time of the last /api call from a
// person (not /health, not /api/v1/_status), and how many are being
// answered now. Background jobs that can wait (the source watch, the line
// sweep) hold off while one is, so their upstream calls never compete
// with a person's.

let lastAt = 0;

export function noteUserRequest(): void {
  lastAt = Date.now();
}

/** Milliseconds since the last /api call from a person; Infinity if none yet. */
export function msSinceUserRequest(): number {
  return lastAt ? Date.now() - lastAt : Infinity;
}

// Requests from people being answered right now: the line sweep
// (services/lineSweep) waits for none before each info.stb call.
let inFlight = 0;

export async function trackUserRequest(next: () => Promise<void>): Promise<void> {
  inFlight++;
  try { await next(); } finally { inFlight--; }
}

export const userRequestsInFlight = (): number => inFlight;
