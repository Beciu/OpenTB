import { describe, expect, it } from 'vitest';
import { showLine, shownVehicles } from './arrivals';
import type { ArrivalLine, UpcomingEntry } from '../types';

const line = (...vehicles_upcoming: Array<Partial<UpcomingEntry>>) => ({ vehicles_upcoming } as unknown as ArrivalLine);
const waits = (fleet: string, distance_m = 0) => ({ is_live: true, waiting: true as const, fleet, arriving_time: null, distance_m });
const at = (arriving_time: number, more = {}) => ({ is_live: false, arriving_time, ...more });

describe('what a line lists at a stop', () => {
  // 627 at M Nicolae Teclu, 2026-12-27: 4969 (due out, its departure just
  // gone from the timetable) and 4854 both stood there; one was mentioned.
  it('lists every vehicle waiting at this stop, besides the usual number of times', () => {
    const L = line(waits('4969'), waits('4854'), at(1200, { waiting_fleet: '4969' }), at(2500), at(3800));
    expect(shownVehicles(L, 2).map((u) => u.fleet ?? u.arriving_time)).toEqual(['4969', '4854', 1200, 2500]);
  });

  // The bus's card carries its departure, so that trip has no row of its own.
  it('gives a waiting vehicle its departure and lists that trip once', () => {
    const due = (fleet: string, departing_time: number) => ({ ...waits(fleet), departing_time, departing_unix: 5000 + departing_time });
    const L = line(due('4969', -40), due('4854', 1200), waits('6681'),
      at(1200, { waiting_fleet: '4854' }), at(2500), at(3800));
    const out = shownVehicles(L, 3);
    expect(out.map((u) => u.fleet ?? u.arriving_time)).toEqual(['4969', '4854', '6681', 2500]);
    expect(out[0]).toMatchObject({ arriving_time: 0, arriving_unix: 4960 });
    expect(showLine(line(due('4969', -40)))).toBe(true);
  });

  it('leaves out one waiting at the start of the line when the stop is further on, and a live one with no time', () => {
    const L = line(waits('4854', 1500), { is_live: true, fleet: '6681', arriving_time: null }, at(1200));
    expect(shownVehicles(L, 3).map((u) => u.fleet ?? u.arriving_time)).toEqual([1200]);
  });
});
