import { describe, expect, it } from 'vitest';
import { snowSeason } from './snowSeason';

describe('snowSeason', () => {
  it('snows until the end of January 2027, Bucharest time', () => {
    expect(snowSeason(new Date('2026-12-20T12:00:00Z'))).toBe(true);
    expect(snowSeason(new Date('2027-01-31T21:59:00Z'))).toBe(true); // 23:59 in Bucharest
    expect(snowSeason(new Date('2027-01-31T22:00:00Z'))).toBe(false); // 1 Feb, 00:00
    expect(snowSeason(new Date('2027-06-01T12:00:00Z'))).toBe(false);
  });
});
