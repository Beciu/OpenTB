import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // The route files load the database module, which wants an address; no test here queries it.
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:1/test';
});
vi.mock('../services/admin.js', () => ({
  isAdmin: async (c: { req: { header: (n: string) => string | undefined } }) => !!c.req.header('x-test-admin'),
}));
vi.mock('../services/devices.js', async (real) => ({
  ...(await real<typeof import('../services/devices.js')>()),
  deviceName: (id: string) => (id.startsWith('m') ? 'Maria' : null),
}));

const { initMotionRatings, motionRatings } = await import('../services/motionRatings.js');
const { MAX_PER_ADDRESS, motionRatingsRouter } = await import('./motionRatings.js');

const app = new Hono();
app.route('/api/v1', motionRatingsRouter);
let address = '';
const rate = (device: string | null, body: unknown) => app.request('/api/v1/motion-ratings', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-OpenTB-Version': '9.9.9', ...(device ? { 'X-OpenTB-Device': device } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}, { incoming: { socket: { remoteAddress: address } } });
const list = async () =>
  (await (await app.request('/api/v1/admin/motion-ratings', { headers: { 'x-test-admin': '1' } })).json()) as ReturnType<typeof motionRatings>;
const id = (c: string) => c.repeat(20);

let dir = '';
let n = 0;
beforeEach(async () => {
  address = `203.0.113.${++n}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opentb-ratings-'));
  await initMotionRatings(dir);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('ratings of the vehicle movement', () => {
  it('counts them, with the average, the newest first', async () => {
    expect((await rate(id('m'), { score: 5 })).status).toBe(201);
    expect((await rate(id('b'), { score: 2 })).status).toBe(201);
    const r = await list();
    expect(r).toMatchObject({ total: 2, average: 3.5, counts: [0, 1, 0, 0, 1] });
    expect(r.items[0]).toMatchObject({ device_id: id('b'), device_name: null, score: 2 });
    expect(r.items[1]).toMatchObject({ device_name: 'Maria', score: 5, app: 'web 9.9.9' });
  });

  it('takes one answer per device: a repeat is fine and changes nothing', async () => {
    await rate(id('m'), { score: 4 });
    expect((await rate(id('m'), { score: 1 })).status).toBe(200);
    expect(await list()).toMatchObject({ total: 1, average: 4 });
  });

  it('refuses anything but a whole number from 1 to 5, and a call without a device', async () => {
    for (const score of [0, 6, 3.5, '4', null]) expect((await rate(id('m'), { score })).status, String(score)).toBe(400);
    expect((await rate(id('m'), 'not json')).status).toBe(400);
    expect((await rate(null, { score: 4 })).status).toBe(400);
    expect((await list()).total).toBe(0);
  });

  it('stops one address from stuffing the ballot', async () => {
    for (let i = 0; i < MAX_PER_ADDRESS; i++) expect((await rate(`x${String(i).padStart(19, '0')}`, { score: 1 })).status).toBe(201);
    expect((await rate(id('z'), { score: 1 })).status).toBe(429);
  });

  it('shows them to admins only', async () => {
    expect((await app.request('/api/v1/admin/motion-ratings')).status).toBe(403);
  });

  it('keeps them over a restart', async () => {
    await rate(id('m'), { score: 3 });
    await initMotionRatings(dir);
    expect(await list()).toMatchObject({ total: 1, average: 3 });
  });

  it('with no answers yet there is no average', async () => {
    expect(await list()).toMatchObject({ total: 0, average: null, counts: [0, 0, 0, 0, 0] });
  });
});
