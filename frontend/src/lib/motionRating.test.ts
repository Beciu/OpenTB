import { describe, expect, it } from 'vitest';
import { ASK_AFTER_MS, LATER_MS, WATCH_MS, begin, later, tick, type Rating } from './motionRating';

const S = 1000;
// Runs the clock a second at a time; true once the question is due.
function run(r: Rating, seconds: number, watching: boolean, visible = true) {
  let due = false;
  for (let i = 0; i < seconds; i++) due = tick(r, { ms: S, visible, watching }) || due;
  return due;
}

describe('the question about the new movement', () => {
  it('is only for devices that used the app before', () => {
    expect(begin(null, false).state).toBe('never');
    expect(begin(null, true)).toEqual({ state: 'counting', usedMs: 0, watchedMs: 0 });
  });

  it('a new device stays new on its later starts', () => {
    const stored = JSON.stringify(begin(null, false));
    expect(begin(stored, true).state).toBe('never');
  });

  it('keeps the time already counted, and survives a broken copy', () => {
    expect(begin('{"state":"counting","usedMs":60000}', true)).toEqual({ state: 'counting', usedMs: 60_000, watchedMs: 0 });
    expect(begin('nonsense', true).state).toBe('counting');
  });

  it('waits for 20 minutes of use and 10 seconds of watching in a row', () => {
    const r = begin(null, true);
    expect(run(r, ASK_AFTER_MS / S - 1, true)).toBe(false);
    expect(run(r, 1, false)).toBe(false);       // 20 minutes, but looked away
    expect(run(r, WATCH_MS / S - 1, true)).toBe(false);
    expect(run(r, 1, false)).toBe(false);       // looked away again: from the start
    expect(run(r, WATCH_MS / S, true)).toBe(true);
  });

  it('counts nothing while the app is in the background', () => {
    const r = begin(null, true);
    run(r, 5000, true, false);
    expect(r.usedMs).toBe(0);
  });

  it('a sleep between two ticks counts as one short tick', () => {
    const r = begin(null, true);
    tick(r, { ms: 3_600_000, visible: true, watching: true });
    expect(r.usedMs).toBeLessThanOrEqual(5 * S);
  });

  it('"later" asks again after 10 more minutes of use, as often as it is chosen', () => {
    const r = begin(`{"state":"counting","usedMs":${ASK_AFTER_MS + 300 * S}}`, true);
    for (let i = 0; i < 2; i++) {
      expect(run(r, WATCH_MS / S, true)).toBe(true);
      later(r);
      expect(run(r, LATER_MS / S, true)).toBe(false);
    }
    expect(LATER_MS).toBe(10 * 60 * S);
  });

  it('never asks again once answered', () => {
    const r = begin('{"state":"done","usedMs":0}', true);
    expect(run(r, 2000, true)).toBe(false);
  });
});
