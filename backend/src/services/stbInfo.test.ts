import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Real info.stb answers, captured 24 Dec 2026.
// /lines/stop?stop_id=6682 (Romprim): N1 and N10, both from the timetable
// and both direction 0, towards Bd. Banu Manta.
const ROMPRIM = 'CgdSb21wcmltEhlTb3MuIE9sdGVuaXRlaSwgQnVjdXJlc3RpKgdTVEFUSU9OUjsKAk4xEKwGGgNCVVMiByMyRDJFODMqDkJkLiBCYW51IE1hbnRhOAFAAEoCCAFKBQgBENxWSgUIARDkZFI8CgNOMTAQ3wUaA0JVUyIHIzJEMkU4MyoOQmQuIEJhbnUgTWFudGE4AUAASgIIAUoFCAEQ3FZKBQgBEORkWAE=';
// The first tram of /lines/v2/67/vehicles/0 (3844, an Imperio: step-free)
// and its seventh (287, an old high-floor V3A).
const TRAMS = 'CiUIuRURGHeDaK02RkAZ3XniOVsQOkAiBDM4NDQqBFRSQU0wAUAACiMIbRHX9nZLcjRGQBkrMjogCRc6QCIDMjg3KgRUUkFNMABAAA==';

describe('info.stb answers', () => {
  let dir: string;
  let answer: string;
  beforeEach(() => {
    vi.resetModules();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opentb-stbinfo-'));
    vi.stubEnv('LOCAL_DATA_DIR', dir);
    vi.stubEnv('DATABASE_URL', 'postgresql://x:x@127.0.0.1:1/x');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).includes('/user/auth')
      ? new Response(JSON.stringify({ user_info: 'tok' }))
      : new Response(Buffer.from(answer, 'base64'))));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads a line’s direction, not its "from the timetable" flag', async () => {
    answer = ROMPRIM;
    const { fetchStopArrivals } = await import('./stbInfo.js');
    const { lines } = await fetchStopArrivals('6682');
    expect(lines!.map((l) => [l.name, l.direction, l.is_timetable, l.direction_name])).toEqual([
      ['N1', 0, true, 'Bd. Banu Manta'],
      ['N10', 0, true, 'Bd. Banu Manta'],
    ]);
  });

  it('takes wheelchair access from the vehicle itself, over what was remembered', async () => {
    // The old memory format, votes [step-free, high-floor], and both wrong.
    fs.writeFileSync(path.join(dir, 'step-free.json'), JSON.stringify({ 3844: [1, 9], 287: [9, 1], 555: [5, 1], 556: [2, 2] }));
    answer = TRAMS;
    const { stepFreeField } = await import('./stepFree.js');
    expect(stepFreeField('3844')).toEqual({ step_free: false });
    const { fetchVehicles } = await import('./stbInfo.js');
    await fetchVehicles(67, 0);
    expect(stepFreeField('3844')).toEqual({ step_free: true });
    expect(stepFreeField('287')).toEqual({ step_free: false });
    // Not in this answer: what was remembered stands; a tie says nothing.
    expect(stepFreeField('555')).toEqual({ step_free: true });
    expect(stepFreeField('556')).toEqual({});
  });
});
