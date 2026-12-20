import { describe, expect, it } from 'vitest';
import { liveLine, seenRunning } from './liveFleet.js';

const T = Date.parse('2026-12-20T10:00:00Z');
const MIN = 60_000;

describe('vehicles running now', () => {
  it('counts only a vehicle seen in a live feed in the last 10 minutes', () => {
    expect(liveLine('9001', T)).toBeUndefined();      // never seen running (only in a fleet list)
    seenRunning('9001', '41', 'info_stb', T);
    expect(liveLine('9001', T + 9 * MIN)).toBe('41');
    expect(liveLine('9001', T + 11 * MIN)).toBeUndefined();
  });
  it('keeps info.stb’s line over mo-bi’s while it is fresh', () => {
    seenRunning('9002', '1', 'info_stb', T);
    seenRunning('9002', '123', 'mobi', T + MIN);
    expect(liveLine('9002', T + MIN)).toBe('1');
    // Once info.stb's sighting is old, mo-bi's newer one counts.
    seenRunning('9002', '123', 'mobi', T + 12 * MIN);
    expect(liveLine('9002', T + 12 * MIN)).toBe('123');
  });
  it('reads fleet numbers the same with or without leading zeros', () => {
    seenRunning('0318', 'N114', 'mobi', T);
    expect(liveLine('318', T)).toBe('N114');
  });
});
