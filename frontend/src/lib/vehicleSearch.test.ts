import { describe, expect, it } from 'vitest';
import { fleetQuery, matchVehicles, routeForLine, vehicleFromUrl } from './vehicleSearch';
import type { CatalogVehicle } from '../api';
import type { Route } from '../types';

const v = (fleet: string, live = true, line: string | null = '73'): CatalogVehicle =>
  ({ fleet, model: null, class: 'bus', line, live, plate: null });

describe('fleetQuery', () => {
  it('reads a typed vehicle number', () => {
    expect(fleetQuery('5601')).toBe('5601');
    expect(fleetQuery(' #5601 ')).toBe('5601');
    expect(fleetQuery('0042')).toBe('42');
  });
  it('ignores stop names and long numbers', () => {
    expect(fleetQuery('piata unirii')).toBeNull();
    expect(fleetQuery('5601 a')).toBeNull();
    expect(fleetQuery('123456')).toBeNull();
    expect(fleetQuery('')).toBeNull();
  });
});

describe('matchVehicles', () => {
  const all = [v('560'), v('5601', false), v('5602'), v('56'), v('7032'), v('5603'), v('5604'), v('5605'), v('5606')];
  it('puts the exact number first, then running vehicles', () => {
    const r = matchVehicles([v('5601', false), v('5602'), v('56'), v('560'), v('7032')], '560').map((x) => x.fleet);
    expect(r).toEqual(['560', '5602', '5601']);
    expect(r[0]).toBe('560');
    expect(r).not.toContain('56');
    expect(r).not.toContain('7032');
    expect(r.indexOf('5601')).toBe(r.length - 1);
  });
  it('lists at most five', () => {
    expect(matchVehicles(all, '5')).toHaveLength(5);
  });
  it('finds nothing for no number', () => {
    expect(matchVehicles(all, 'abc')).toEqual([]);
  });
});

describe('routeForLine', () => {
  const r = (id: string, name: string): Route => ({ route_id: id, route_short_name: name } as Route);
  it('finds the route by its line number, any case', () => {
    expect(routeForLine([r('1', '73'), r('2', 'N117')], 'n117')?.route_id).toBe('2');
    expect(routeForLine([r('1', '73')], '74')).toBeUndefined();
    expect(routeForLine([r('1', '73')], null)).toBeUndefined();
  });
});

describe('the vehicle the map search asked for', () => {
  const running = [{ fleet: '5601' }, { fleet: '5602' }];
  it('waits for the line and its vehicles', () => {
    expect(vehicleFromUrl('5601', null, null)).toBe('wait');
    expect(vehicleFromUrl('5601', null, true)).toBe('wait');
  });
  it('is picked when it runs on the line', () => {
    expect(vehicleFromUrl('5602', running, true)).toEqual({ fleet: '5602' });
    expect(vehicleFromUrl('5609', running, true)).toBe('missing');
  });
  it('is missing at once on a line with no live vehicles (a group of lines)', () => {
    expect(vehicleFromUrl('5601', null, false)).toBe('missing');
  });
});
