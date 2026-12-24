import { describe, expect, it } from 'vitest';
import type { Context } from 'hono';
import { clientContext } from '../middleware/rateLimit.js';
import { inLineTurn } from './lineTurns.js';

// Runs fn as an API call from this address.
const as = async <T>(ip: string, fn: () => Promise<T>): Promise<T> => {
  let out!: T;
  const c = { env: { incoming: { socket: { remoteAddress: ip } } }, req: { header: () => undefined } } as unknown as Context;
  await clientContext(c, async () => { out = await fn(); });
  return out;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('inLineTurn', () => {
  it("works on at most 4 of one caller's lines at once, over all its stops", async () => {
    let now = 0, most = 0;
    const line = (i: number) => inLineTurn(async () => {
      most = Math.max(most, ++now);
      await wait(10);
      now--;
      if (i === 3) throw new Error('one line fails');
      return i;
    }).catch(() => -1);
    // Two stops open, each as its own request.
    const stops = await Promise.all([0, 10].map((from) => as('8.8.8.8', () => Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => line(from + i))))));
    expect(most).toBe(4);
    expect(stops).toEqual([[0, 1, 2, -1, 4, 5, 6], [10, 11, 12, 13, 14, 15, 16]]);
  });

  it("does not hold one caller up behind another", async () => {
    let release!: () => void;
    const stuck = new Promise<void>((r) => { release = r; });
    const slow = as('8.8.8.8', () => Promise.all([1, 2, 3, 4, 5].map(() => inLineTurn(() => stuck))));
    expect(await Promise.race([as('9.9.9.9', () => inLineTurn(async () => 'answered')), wait(300)])).toBe('answered');
    release();
    await slow;
  });
});
