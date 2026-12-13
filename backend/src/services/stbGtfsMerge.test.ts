import { describe, expect, it } from 'vitest';
import { fillGridGaps, sameTimetableShareOnGridHours } from './stbGtfsMerge.js';

// 627 at Lunca Jaristei (6685), Sunday 2026-12-13: STB's copy has 48
// departures from 05:06 to 23:44; info.stb's grid as OpenTB kept it had
// only 05:06 to 12:44 and 23:44.
const copy = ['05:06', '05:36', '06:06', '06:31', '06:56', '07:26', '07:51', '08:15', '08:39', '09:03',
  '09:28', '09:52', '10:15', '10:39', '11:02', '11:24', '11:44', '12:04', '12:24', '12:44', '13:04',
  '13:23', '13:43', '14:03', '14:23', '14:43', '15:03', '15:24', '15:44', '16:05', '16:25', '16:46',
  '17:07', '17:27', '17:48', '18:10', '18:33', '18:56', '19:20', '19:43', '20:05', '20:27', '20:47',
  '21:06', '21:26', '21:56', '22:45', '23:44'].map((s) => `${s}:00`);
const min = (s: string) => parseInt(s.slice(0, 2), 10) * 60 + parseInt(s.slice(3, 5), 10);
const copyMinutes = copy.map(min);
const grid = copyMinutes.filter((m) => m < 13 * 60 || m >= 23 * 60);

describe('sameTimetableShareOnGridHours', () => {
  it('does not call a cut-off grid a changed timetable', () => {
    expect(sameTimetableShareOnGridHours(grid, copy)).toBe(1);
  });

  it('still notices a timetable that really changed', () => {
    const shifted = grid.map((m) => m + 7);
    expect(sameTimetableShareOnGridHours(shifted, copy)).toBeLessThan(0.9);
  });
});

describe('fillGridGaps', () => {
  const stand = copyMinutes.map((m) => ({ t: 1_000_000 + m * 60, minute: m }));

  it('fills the hours the grid is missing from the copy', () => {
    const filled = fillGridGaps(grid, stand).map((t) => (t - 1_000_000) / 60);
    expect(filled).toEqual(copyMinutes.filter((m) => m >= 13 * 60 && m < 23 * 60));
  });

  it('adds nothing when the grid is whole', () => {
    expect(fillGridGaps(copyMinutes, stand)).toEqual([]);
  });

  it('adds nothing when the copy no longer matches the hours the grid has', () => {
    expect(fillGridGaps(grid.map((m) => m + 7), stand)).toEqual([]);
  });

  it('adds nothing for an empty grid (the plain GTFS fallback handles that)', () => {
    expect(fillGridGaps([], stand)).toEqual([]);
  });
});
