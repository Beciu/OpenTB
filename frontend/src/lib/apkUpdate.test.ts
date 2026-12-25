import { describe, expect, it } from 'vitest';
import { barShows, LATER_MS, RETRY_MS } from './apkUpdate';

const now = 1_800_000_000_000;

describe('the bar that offers a new APK', () => {
  it('shows when a newer APK is there', () => {
    expect(barShows('0.6.5', null, 0, now)).toBe(true);
  });
  it('shows nothing without one', () => {
    expect(barShows(null, null, 0, now)).toBe(false);
  });
  it('stays away for a day after Later, then comes back', () => {
    const later = JSON.stringify({ version: '0.6.5', at: now });
    expect(barShows('0.6.5', later, 0, now + LATER_MS - 1)).toBe(false);
    expect(barShows('0.6.5', later, 0, now + LATER_MS)).toBe(true);
  });
  it('a version after the one put off is offered at once', () => {
    expect(barShows('0.6.6', JSON.stringify({ version: '0.6.5', at: now }), 0, now + 1)).toBe(true);
  });
  it('makes room for the download, and is back if nothing was installed', () => {
    expect(barShows('0.6.5', null, now, now + RETRY_MS - 1)).toBe(false);
    expect(barShows('0.6.5', null, now, now + RETRY_MS)).toBe(true);
  });
  it('survives a damaged note, and a phone clock that was set back', () => {
    expect(barShows('0.6.5', '{', 0, now)).toBe(true);
    expect(barShows('0.6.5', JSON.stringify({ version: '0.6.5', at: now + 9 * LATER_MS }), 0, now)).toBe(true);
  });
});
