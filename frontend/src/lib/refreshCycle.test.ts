import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRefreshCycle } from './refreshCycle';

describe('refreshCycle', () => {
  let t0: number;
  let shown: Array<[string, number]>;
  let asked: number[];
  let takes: number[];
  let stop: () => void;
  const at = () => Date.now() - t0;
  // Each answer is named after the moment it was asked for.
  const start = () => startRefreshCycle({
    everyMs: 10_000,
    load: () => {
      const n = at();
      asked.push(n);
      return new Promise<string>((r) => { setTimeout(() => r(`asked ${n}`), takes[Math.min(asked.length, takes.length) - 1]); });
    },
    show: (v) => shown.push([v, at()]),
  });
  beforeEach(() => { vi.useFakeTimers(); t0 = Date.now(); shown = []; asked = []; });
  afterEach(() => { stop(); vi.useRealTimers(); });

  it('shows new data every 10 s, though each answer takes 2 s', async () => {
    takes = [2000];
    stop = start();
    await vi.advanceTimersByTimeAsync(43_000);
    expect(shown.map((s) => s[1])).toEqual([2000, 12_000, 22_000, 32_000, 42_000]);
    // Asked shortly before it was needed, so it is fresh when shown.
    for (const [i, a] of asked.slice(1, 5).entries()) expect(shown[i + 1][1] - a).toBeLessThanOrEqual(4000);
  });

  it('shows an answer that comes too late as soon as it lands, then is on time again', async () => {
    takes = [500, 6000, 500];
    stop = start();
    await vi.advanceTimersByTimeAsync(40_000);
    const late = shown[1][1];
    expect(late).toBe(asked[1] + 6000);
    expect(shown[2][1]).toBe(late + 10_000);
  });

  it('asks again instead of showing an answer from before the phone slept', async () => {
    takes = [2000];
    stop = start();
    await vi.advanceTimersByTimeAsync(11_500); // the next answer is in, waiting for 12 000
    vi.setSystemTime(t0 + 300_000); // asleep: the clock went on, timers did not
    await vi.advanceTimersByTimeAsync(4000);
    expect(shown).toHaveLength(2);
    expect(Number(shown[1][0].split(' ')[1])).toBeGreaterThanOrEqual(300_000);
  });

  it('stops asking and shows nothing more once stopped', async () => {
    takes = [2000];
    stop = start();
    await vi.advanceTimersByTimeAsync(9500);
    const n = asked.length;
    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(shown).toHaveLength(1);
    expect(asked).toHaveLength(n);
  });
});
