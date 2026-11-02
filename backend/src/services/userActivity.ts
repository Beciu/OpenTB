// When someone last used the app: the time of the last /api call from a
// person (not /health, not /api/v1/_status). Background jobs that can
// wait (the source watch) hold off while the app is in use, so their
// upstream calls never compete with a person's.

let lastAt = 0;

export function noteUserRequest(): void {
  lastAt = Date.now();
}

/** Milliseconds since the last /api call from a person; Infinity if none yet. */
export function msSinceUserRequest(): number {
  return lastAt ? Date.now() - lastAt : Infinity;
}
