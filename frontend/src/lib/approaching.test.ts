import { describe, expect, it } from 'vitest';
import { approachingFor } from './approaching';
import type { ArrivalLine, UpcomingEntry } from '../types';

const line = (entries: UpcomingEntry[]): ArrivalLine => ({
  id: '942', name: '627', class: 'bus', color: '#1D71B8', direction: 0, vehicles_upcoming: entries,
} as unknown as ArrivalLine);
const live = (fleet: string, t: number | null, extra: Partial<UpcomingEntry> = {}): UpcomingEntry =>
  ({ fleet, arriving_time: t, is_live: true, lat: 44.4, lon: 26.1, ...extra } as UpcomingEntry);

describe('approachingFor', () => {
  it('draws a bus waiting at the terminus, though it has no time', () => {
    const out = approachingFor([line([live('6241', null, { waiting: true })])], 3);
    expect(out.map((v) => [v.fleet, v.arrival?.waiting])).toEqual([['6241', true]]);
  });

  it('still leaves out a live bus with no time that is not waiting', () => {
    expect(approachingFor([line([live('4663', null)])], 3)).toEqual([]);
  });

  it('does not let a waiting bus use up the per-line count', () => {
    const out = approachingFor([line([live('6241', null, { waiting: true }), live('4951', 300)])], 1);
    expect(out.map((v) => v.fleet)).toEqual(['6241', '4951']);
  });
});
