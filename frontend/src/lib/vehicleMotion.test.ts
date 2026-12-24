import { describe, expect, it } from 'vitest';
import type { LatLon } from '../types';
import { locate, nextMove, pointAt, travel } from './vehicleMotion';

// About 111 m per 0.001° of latitude; a street running north, then east.
const L_SHAPE: LatLon[] = [[44.400, 26.100], [44.410, 26.100], [44.410, 26.114]];
const north = (m: number): LatLon => [44.4 + m / 110_540, 26.1];

describe('travel', () => {
  it('covers exactly the distance in the time, never backwards', () => {
    for (const [metres, v0] of [[120, 0], [120, 12], [5, 14], [0, 8], [400, 3]]) {
      let last = 0;
      for (let t = 0; t <= 11.5; t += 0.1) {
        const { done } = travel(metres, 11.5, t, v0);
        expect(done).toBeGreaterThanOrEqual(last - 1e-9);
        expect(done).toBeLessThanOrEqual(metres + 1e-9);
        last = done;
      }
      expect(travel(metres, 11.5, 11.5, v0)).toEqual({ done: metres, speed: 0 });
    }
  });

  it('goes on at the speed it had, speeds up, and brakes at the end', () => {
    expect(travel(150, 11.5, 0, 9).speed).toBeCloseTo(9);
    const mid = travel(150, 11.5, 6, 0).speed;
    expect(mid).toBeGreaterThan(travel(150, 11.5, 0.5, 0).speed);
    expect(mid).toBeGreaterThan(travel(150, 11.5, 11.2, 0).speed);
  });
});

describe('locate', () => {
  it('finds the place along the route and how far off it is', () => {
    const at = locate(L_SHAPE, [44.405, 26.1002])!;
    expect(at.along).toBeCloseTo(553, -1);
    expect(at.off).toBeCloseTo(16, 0);
    expect(pointAt(L_SHAPE, at.along)[0]).toBeCloseTo(44.405, 5);
  });

  it('on a street the route uses twice, takes the pass the vehicle is on', () => {
    // Up the street and back down it.
    const loop: LatLon[] = [[44.400, 26.100], [44.410, 26.100], [44.410, 26.1001], [44.400, 26.1001]];
    const spot: LatLon = [44.402, 26.10005];
    expect(locate(loop, spot, 100)!.along).toBeLessThan(300);
    expect(locate(loop, spot, 1900)!.along).toBeGreaterThan(1800);
  });
});

describe('nextMove', () => {
  const from = locate(L_SHAPE, north(1000))!;

  it('drives along the route, round the corner', () => {
    const to: LatLon = [44.410, 26.102];
    const m = nextMove({ shape: L_SHAPE, shown: north(1000), along: from.along, fix: to, gapS: 12 });
    expect(m.kind).toBe('drive');
    if (m.kind !== 'drive') return;
    // Half way is on the street, not on the straight line across the block.
    const half = pointAt(L_SHAPE, (m.from + m.to) / 2);
    expect(locate(L_SHAPE, half)!.off).toBeLessThan(1);
    expect(m.seconds).toBeGreaterThan(12);
    expect(m.seconds).toBeLessThan(15);
  });

  it('waits when the new position is a little behind, instead of reversing', () => {
    expect(nextMove({ shape: L_SHAPE, shown: north(1000), along: from.along, fix: north(960), gapS: 10 }).kind).toBe('hold');
  });

  it('slides back when it really is far behind', () => {
    expect(nextMove({ shape: L_SHAPE, shown: north(1000), along: from.along, fix: north(500), gapS: 10 }).kind).toBe('glide');
  });

  it('slides to a vehicle off its route, where it really is', () => {
    const off: LatLon = [44.405, 26.104];
    expect(nextMove({ shape: L_SHAPE, shown: north(400), along: 400, fix: off, gapS: 10 })).toEqual({ kind: 'glide', to: off, along: null });
  });

  it('slides without a route, and when it would have to race', () => {
    expect(nextMove({ shape: null, shown: north(0), along: null, fix: north(100), gapS: 10 }).kind).toBe('glide');
    expect(nextMove({ shape: L_SHAPE, shown: north(0), along: 0, fix: north(900), gapS: 10 }).kind).toBe('glide');
  });

  it('a vehicle shown beside its route moves onto it first', () => {
    const beside: LatLon = [44.405, 26.1002];
    const m = nextMove({ shape: L_SHAPE, shown: beside, along: null, fix: beside, gapS: 3 });
    expect(m.kind).toBe('glide');
    if (m.kind === 'glide') expect(locate(L_SHAPE, m.to)!.off).toBeLessThan(0.5);
  });

  it('after a long pause (the app was away) goes there at once', () => {
    expect(nextMove({ shape: L_SHAPE, shown: north(0), along: 0, fix: north(300), gapS: 90 }).kind).toBe('jump');
  });
});
