// When to ask what people think of the new vehicle movement
// (components/MotionRating): once, on devices that used OpenTB before it
// came, after 20 minutes of use with it and while they watch live vehicles
// for 10 seconds in a row. Kept on the device (opentb-motion-rating).
//
//   counting  used before the movement came; the time adds up
//   never     a device new to OpenTB: it never saw the old movement
//   sending   answered, the server hasn't got the answer yet
//   done      answered

export const ASK_AFTER_MS = 20 * 60_000;
export const WATCH_MS = 10_000;
// "Remind me later": this much more use, then watching again.
export const LATER_MS = 10 * 60_000;
// A tick that took longer: the device slept in between.
const MAX_TICK_MS = 5_000;

export type Rating = {
  state: 'counting' | 'never' | 'sending' | 'done';
  usedMs: number;
  // Watching without a break; not kept over a restart.
  watchedMs: number;
  score?: number;
};

const STATES = ['counting', 'never', 'sending', 'done'];

/** From what the device kept; `usedBefore` only matters the first time. */
export function begin(stored: string | null, usedBefore: boolean): Rating {
  try {
    const s = JSON.parse(stored ?? 'null') as Partial<Rating> | null;
    if (s && STATES.includes(s.state as string)) {
      const usedMs = Number(s.usedMs) > 0 ? Number(s.usedMs) : 0;
      return { state: s.state!, usedMs, watchedMs: 0, ...(s.score ? { score: s.score } : {}) };
    }
  } catch { /* not ours: start over */ }
  return { state: usedBefore ? 'counting' : 'never', usedMs: 0, watchedMs: 0 };
}

/** Not now: ask again after LATER_MS more of use. */
export function later(r: Rating) {
  r.usedMs = ASK_AFTER_MS - LATER_MS;
  r.watchedMs = 0;
}

/** `ms` more have passed; true when it's time to ask. */
export function tick(r: Rating, { ms, visible, watching }: { ms: number; visible: boolean; watching: boolean }): boolean {
  if (r.state !== 'counting') return false;
  if (!visible) { r.watchedMs = 0; return false; }
  const step = Math.min(ms, MAX_TICK_MS);
  r.usedMs += step;
  // The 10 seconds start once the 20 minutes are up.
  r.watchedMs = watching && r.usedMs > ASK_AFTER_MS ? r.watchedMs + step : 0;
  return r.watchedMs >= WATCH_MS;
}
