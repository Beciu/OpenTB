import { beforeEach, describe, expect, it, vi } from 'vitest';

// The first opening of a stop each day waited for today's timetable of every
// line there, one after another (Piata Unirii 1, 24 Dec 2026: 6 s). A stop
// page now takes the timetable kept from the last day of the same kind and
// has today's fetched once no rider is being answered.
const fake = vi.hoisted(() => ({
  rows: [] as Array<{ payload: unknown; cachedAtDate: string }>,
  fetched: [] as string[],
  fetchHangs: false,
  riders: 0,
}));
const chain: unknown = new Proxy(function () {}, {
  get: (_t, p) => (p === 'then' ? (res: (v: unknown) => void) => res(fake.rows) : chain),
  apply: () => chain,
});
vi.mock('../db/client.js', () => ({ db: { select: () => chain, execute: async () => ({ rows: [] }) } }));
vi.mock('./stbInfo.js', () => ({
  fetchWithBackoff: (url: string) => {
    fake.fetched.push(new URL(url).searchParams.get('stop_id')!);
    return fake.fetchHangs ? new Promise(() => {}) : Promise.resolve(new Response(new Uint8Array()));
  },
}));
vi.mock('./stbGtfs.js', () => ({ checkStbTimetable: async () => undefined }));
vi.mock('./upstreamHealth.js', () => ({ assertHealthy: () => undefined }));
vi.mock('./userActivity.js', () => ({ userRequestsInFlight: () => fake.riders }));

const { getTimetable, todayLocalYmd, localMidnightUnixForYmd } = await import('./istbTimetableSync.js');

const GRID = { hours: [{ hour: '8', minutes: ['05', '20'] }] };
const daysAgo = (n: number) => new Date((localMidnightUnixForYmd(todayLocalYmd()) + 12 * 3600 - n * 86_400) * 1000)
  .toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' }).replaceAll('-', '');
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => 'answered'), new Promise((r) => setTimeout(() => r('waiting'), 300))]);
let stop = 0;

describe('getTimetable with staleOk', () => {
  beforeEach(() => { fake.rows = []; fake.fetched = []; fake.fetchHangs = false; fake.riders = 0; stop++; });

  it('answers with the kept timetable while info.stb has not answered', async () => {
    fake.rows = [{ payload: GRID, cachedAtDate: daysAgo(1) }];
    fake.fetchHangs = true;
    fake.riders = 1;
    const r = await getTimetable(1, `s${stop}`, 0, { staleOk: true });
    // Anchored to today by its callers, hence degraded.
    expect(r).toEqual({ payload: GRID, cachedAtDate: daysAgo(1), degraded: true });
    // Never ahead of the rider's own calls.
    await new Promise((res) => setTimeout(res, 250));
    expect(fake.fetched).toEqual([]);
  });

  it("fetches today's once, after the rider is answered", async () => {
    fake.rows = [{ payload: GRID, cachedAtDate: daysAgo(1) }];
    fake.riders = 1;
    await Promise.all([1, 2, 3].map(() => getTimetable(1, `s${stop}`, 0, { staleOk: true })));
    fake.riders = 0;
    const ours = () => fake.fetched.filter((s) => s === `s${stop}`).length;
    await vi.waitFor(() => expect(ours()).toBe(1), { timeout: 3000 });
    await new Promise((res) => setTimeout(res, 300));
    expect(ours()).toBe(1);
  });

  it('waits for info.stb when nothing recent is kept, or without staleOk', async () => {
    fake.fetchHangs = true;
    expect(await settled(getTimetable(1, `a${stop}`, 0, { staleOk: true }))).toBe('waiting');
    fake.rows = [{ payload: GRID, cachedAtDate: daysAgo(40) }];
    expect(await settled(getTimetable(1, `b${stop}`, 0, { staleOk: true }))).toBe('waiting');
    fake.rows = [{ payload: GRID, cachedAtDate: daysAgo(1) }];
    expect(await settled(getTimetable(1, `c${stop}`, 0))).toBe('waiting');
  });
});
