import { describe, expect, it } from 'vitest';
import { ShakeDetector } from './shake';

// Readings 50 ms apart; gravity on z, as a phone held upright gives it on y.
const feed = (d: ShakeDetector, xs: number[], start = 0) =>
  xs.map((x, i) => d.sample({ x, y: 0, z: 9.8 }, start + i * 50)).filter(Boolean);

describe('ShakeDetector', () => {
  it('fires on a quick back-and-forth', () => {
    const d = new ShakeDetector();
    const hits = feed(d, [0, 22, -22, 22, -22, 22, 0]);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.strength).toBeGreaterThan(0);
    expect(Math.abs(hits[0]!.dx)).toBeGreaterThan(0);
  });
  it('ignores one bump, walking and a still phone', () => {
    const d = new ShakeDetector();
    expect(feed(d, [0, 25, 0, 0, 0, 0])).toHaveLength(0);
    expect(feed(d, [0, 4, -4, 4, -4, 4, -4, 4], 1000)).toHaveLength(0);
    expect(feed(d, [0, 0, 0, 0, 0], 2000)).toHaveLength(0);
  });
  it('ignores jolts spread over more than a second', () => {
    const d = new ShakeDetector();
    const hits = [22, -22, 22, -22].map((x, i) => d.sample({ x, y: 0, z: 9.8 }, i * 600));
    expect(hits.filter(Boolean)).toHaveLength(0);
  });
  it('waits before firing again', () => {
    const d = new ShakeDetector();
    const shake = [0, 22, -22, 22, -22, 22, 0];
    expect(feed(d, [...shake, ...shake])).toHaveLength(1);
    expect(feed(d, shake, 3000)).toHaveLength(1);
  });
});
