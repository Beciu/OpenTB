import { beforeEach, describe, expect, it, vi } from 'vitest';

// A line that runs east from its first stop (START) and back. Positions
// sit on the shape; a degree of longitude here is about 79 km.
const START: [number, number] = [44.4069, 26.1966];
const EAST: [number, number] = [44.4069, 26.2466];
const SHAPES: Record<number, Array<[number, number]>> = { 0: [START, EAST], 1: [EAST, START] };

const fake = vi.hoisted(() => ({
  lists: { 0: [], 1: [] } as Record<number, Array<{ id: number; lat: number; lon: number; fleet: string; type: string }>>,
  here: {} as Record<string, number>,                 // mo-bi: at the terminus since, by vehicle id
  gone: {} as Record<string, { came: number; left: number }>, // mo-bi: its stay there that ended
  grid: {} as Record<number, unknown[]>,              // info.stb's timetable, by direction
  gtfs: [] as number[],
}));

vi.mock('../db/client.js', () => ({ db: { execute: async () => ({ rows: [{ route_id: '942', operator: 'stbsa' }] }) } }));
vi.mock('./stbInfo.js', () => ({ fetchVehicles: async (_line: number, dir: 0 | 1) => fake.lists[dir] }));
vi.mock('./polylineSync.js', () => ({ getCachedPolyline: async (_r: string, dir: 0 | 1) => SHAPES[dir] }));
vi.mock('./gtfs.js', () => ({ getDirectionShapesForRoute: async () => ({}), getShape: async () => null }));
vi.mock('./istbTimetableSync.js', () => ({ getTimetable: async (_l: number, _s: string, dir: number) => (fake.grid[dir] ? { payload: { hours: fake.grid[dir] } } : null), timetableTimesInWindow: () => [] }));
vi.mock('./gtfsArrivals.js', () => ({ getGtfsScheduleTimes: async () => fake.gtfs }));
vi.mock('./stopCatalog.js', () => ({ gtfsStandIns: async (id: string) => [id] }));
vi.mock('./upstreamHealth.js', () => ({ isHealthy: () => true }));
vi.mock('./vehicles.js', () => ({
  lookupVehicle: async () => ({ model: 'M-Benz Citaro', class: 'bus' }),
  resolveAc: async () => 'equipped',
  resolvePassengerSensor: () => 'equipped',
}));
vi.mock('./mobi.js', () => ({ getOnBoard: () => null, getPlate: () => undefined, stayAt: (id: string) => (id in fake.here || id in fake.gone ? { here: fake.here[id] ?? null, gone: fake.gone[id] ?? null } : null) }));
vi.mock('./fleetRegistry.js', () => ({ registryPlate: () => undefined }));
vi.mock('./etaEstimate.js', async (orig) => ({ ...(await orig<typeof import('./etaEstimate.js')>()), getRunProfile: async () => null }));

const { comingInAtEnd, computeUpcomingForLine, timesAtEnd, waitingAtStart } = await import('./stopUpcoming.js');

const ctx = (direction: 0 | 1) => ({
  infoStbId: 942, cls: 'bus' as const, direction, upstreamLiveEtas: [],
});
const opts = { wantsLive: true, wantsSchedule: false, wantsPositions: true, horizonSeconds: 3600 };
const bus = (fleet: string, at: [number, number]) => ({ id: Number(fleet), lat: at[0], lon: at[1], fleet, type: 'BUS' });

describe('a bus standing at the first stop of the route', () => {
  beforeEach(() => { Object.assign(fake, { lists: { 0: [], 1: [] }, here: {}, gone: {}, grid: {}, gtfs: [] }); });

  // 627 at M Nicolae Teclu, 2026-12-20: bus 6241 stood at the terminus for
  // minutes and the stop's map showed no bus at all, because a vehicle
  // with no time was never drawn.
  it('is sent as waiting, with its position, while still listed in the other direction', async () => {
    fake.lists[1] = [bus('6241', [44.40694, 26.19625])];
    const out = await computeUpcomingForLine(START, '12476', ctx(0), opts);
    expect(out).toContainEqual(expect.objectContaining({
      fleet: '6241', is_live: true, waiting: true, arriving_time: null, lat: 44.40694, lon: 26.19625,
    }));
  });

  it('is sent as waiting once listed in this direction', async () => {
    fake.lists[0] = [bus('6241', START)];
    const out = await computeUpcomingForLine(START, '12476', ctx(0), opts);
    expect(out.filter((u) => u.fleet === '6241')).toEqual([expect.objectContaining({ waiting: true, arriving_time: null })]);
  });

  it('is not waiting once it has driven off', async () => {
    fake.lists[0] = [bus('6241', [44.4069, 26.2166])];
    const out = await computeUpcomingForLine(START, '12476', ctx(0), opts);
    expect(out.some((u) => u.waiting)).toBe(false);
  });
});

describe('a bus whose line turns back past its first stop', () => {
  // 627 leaves M Nicolae Teclu eastwards, turns and drives back past it:
  // 4969 left at 19:14 on 2026-12-27 and read "waiting" again at 19:18.
  it('is not waiting when it comes by again, but is after its next run', async () => {
    const waits = async () => (await computeUpcomingForLine(START, '12476', ctx(0), opts)).some((u) => u.fleet === '4969' && u.waiting);
    fake.lists = { 0: [bus('4969', START)], 1: [] };
    expect(await waits()).toBe(true);
    fake.lists = { 0: [bus('4969', [44.4069, 26.2016])], 1: [] };
    expect(await waits()).toBe(false);
    fake.lists = { 0: [bus('4969', [44.4072, 26.1977])], 1: [] };
    expect(await waits()).toBe(false);
    fake.lists = { 0: [], 1: [bus('4969', START)] };
    expect(await waits()).toBe(true);
  });
});

describe('a bus coming in to the last stop of its direction', () => {
  beforeEach(() => { Object.assign(fake, { lists: { 0: [], 1: [] }, here: {}, gone: {}, grid: {}, gtfs: [] }); });

  // info.stb gives no times for the stop where a direction ends: 627 bus
  // 4663 drove its last 1.5 km into M Nicolae Teclu with none (2026-12-20),
  // so neither the stop's list nor its map showed it.
  it('gets an estimated time', async () => {
    fake.lists[1] = [bus('4663', [44.4069, 26.2166])];
    const out = await computeUpcomingForLine(START, '12476', ctx(1), opts);
    const u = out.find((e) => e.fleet === '4663');
    expect(u).toMatchObject({ is_live: true, eta_source: 'estimate' });
    expect(u?.arriving_time).toBeGreaterThan(0);
  });

  it('gets none at a stop midway, where info.stb gave no times at all', async () => {
    fake.lists[1] = [bus('4663', [44.4069, 26.2366])];
    const out = await computeUpcomingForLine([44.4069, 26.2166], '6684', ctx(1), opts);
    expect(out.find((e) => e.fleet === '4663')?.arriving_time).toBeNull();
  });
});

describe('a line info.stb does not list at the stop where it starts', () => {
  beforeEach(() => { Object.assign(fake, { lists: { 0: [], 1: [] }, here: {}, gone: {}, grid: {}, gtfs: [] }); });

  // info.stb lists 627 at M Nicolae Teclu only as arriving, so the stop
  // showed its departures from the timetable alone, and bus 4663, standing
  // 26 m away from 14:01 to past 14:07 (2026-12-20), was nowhere.
  it('still shows the vehicle waiting there, and marks the next timetable row', async () => {
    fake.lists[1] = [bus('4663', [44.4069, 26.1962])];
    const rows = [{ arriving_time: 800, arriving_unix: Math.floor(Date.now() / 1000) + 800, is_live: false }];
    const out = await waitingAtStart(rows, START, { infoStbId: 942, cls: 'bus', direction: 0 }, '942', { wantsPositions: true });
    expect(out[0]).toMatchObject({ fleet: '4663', is_live: true, waiting: true, arriving_time: null, lat: 44.4069 });
    expect(out[1]).toMatchObject({ is_live: false, waiting_fleet: '4663' });
  });

  // 2026-12-27: info.stb lists 627 there only as leaving, so buses coming
  // in, 6681 from 3.5 km out, had no time and were on neither list nor map.
  it('gives a vehicle coming in to its last stop an estimated time, ahead of the timetable', async () => {
    fake.lists[1] = [bus('6681', [44.4069, 26.2366]), bus('4854', [44.4069, 26.1968])];
    const rows = [60, 4000].map((arriving_time) => ({ arriving_time, arriving_unix: 0, is_live: false }));
    const out = await comingInAtEnd(rows, START, '12476', { infoStbId: 942, cls: 'bus', direction: 1 }, '942', opts);
    // 4854 already stands there: it is listed as waiting to leave.
    expect(out.map((u) => u.fleet ?? u.arriving_time)).toEqual(['6681', 4000]);
    expect(out[0]).toMatchObject({ is_live: true, eta_source: 'estimate', lat: 44.4069 });
  });

  it('adds nothing where the direction starts, or midway', async () => {
    fake.lists[0] = [bus('6681', [44.4069, 26.2])];
    fake.lists[1] = [bus('4663', [44.4069, 26.2366])];
    const rows = [{ arriving_time: 800, arriving_unix: 0, is_live: false }];
    expect(await comingInAtEnd(rows, START, '12476', { infoStbId: 942, cls: 'bus', direction: 0 }, '942', opts)).toEqual(rows);
    expect(await comingInAtEnd(rows, [44.4069, 26.2166], '6684', { infoStbId: 942, cls: 'bus', direction: 1 }, '942', opts)).toEqual(rows);
  });
});

// 627 at M Nicolae Teclu, 2026-12-27. Over 30 hours of recorded positions
// (627 and N111) the vehicle that came first always left first, 0.5 to 3
// minutes after the timetable said.
describe('which departure a waiting vehicle makes', () => {
  beforeEach(() => { Object.assign(fake, { lists: { 0: [], 1: [] }, here: {}, gone: {}, grid: {}, gtfs: [] }); });
  const T = Math.floor(Date.now() / 1000);
  const row = (min: number) => ({ arriving_time: min * 60, arriving_unix: T + min * 60, is_live: false });
  const at = (rows: ReturnType<typeof row>[], past: number[] = [], stop = START) =>
    waitingAtStart(rows, stop, { infoStbId: 627, cls: 'bus', direction: 0 }, '942', {}, past.map((m) => T + m * 60));
  const leaves = (out: Awaited<ReturnType<typeof at>>) =>
    Object.fromEntries(out.filter((u) => u.waiting).map((u) => [u.fleet, u.departing_unix == null ? null : Math.round((u.departing_unix - T) / 60)]));

  it('is the next one for the vehicle that came first, though nobody was watching', async () => {
    fake.lists[1] = [bus('6681', START), bus('4854', [44.4069, 26.1968])];
    fake.here = { 6681: Date.now() - 60_000, 4854: Date.now() - 900_000 };
    const out = await at([row(8), row(30), row(52)]);
    expect(leaves(out)).toEqual({ 4854: 8, 6681: 30 });
    expect(out.filter((u) => !u.is_live).map((u) => u.waiting_fleet)).toEqual(['4854', '6681', undefined]);
  });

  it('is still the one just past while no vehicle has left for it', async () => {
    fake.lists[1] = [bus('5001', START)];
    expect(leaves(await at([row(20)], [-24, -2]))).toEqual({ 5001: -2 });
    // One has: it is a few hundred metres out.
    fake.lists[0] = [bus('5002', [44.4069, 26.2036])];
    expect(leaves(await at([row(20)], [-24, -2]))).toEqual({ 5001: 20 });
  });

  it('is not a trip nobody made: gone by 4 minutes, or older than the last one to leave', async () => {
    fake.lists[1] = [bus('5011', START)];
    expect(leaves(await at([row(20)], [-24, -5]))).toEqual({ 5011: 20 });
    // 5012 left a minute ago for the trip due now; the one due 2 minutes ago had no vehicle.
    fake.lists[0] = [bus('5012', [44.4069, 26.2366])];
    fake.gone = { 5012: { came: (T - 600) * 1000, left: (T - 60) * 1000 } };
    expect(leaves(await at([row(0.5), row(9)], [-2]))).toEqual({ 5011: 9 });
    // One driving by that did not start here takes no trip.
    Object.assign(fake, { gone: {}, here: { 5012: null } });
    expect(leaves(await at([row(9)], [-2]))).toEqual({ 5011: -2 });
  });

  it('is not known when the next one is too far off, or at a stop down the line', async () => {
    fake.lists[1] = [bus('5003', START)];
    expect(leaves(await at([row(70)]))).toEqual({ 5003: null });
    expect(leaves(await at([row(20)], [], [44.4069, 26.2166]))).toEqual({ 5003: null });
  });

  // 478 at Bd. Preciziei, 2026-12-28: a third of the waiting vehicles in
  // the city vanished from the list as they rolled up to the stop.
  it('still shows a vehicle that turned round and rolls up the queue', async () => {
    fake.lists[1] = [bus('5004', [44.4069, 26.1986])];
    expect(leaves(await at([row(12)]))).toEqual({ 5004: 12 });
    fake.lists = { 0: [bus('5004', START)], 1: [] };
    expect(leaves(await at([row(11)]))).toEqual({ 5004: 11 });
  });

  it('goes to a later comer once two others left before the first one', async () => {
    fake.lists[1] = [bus('5035', START), bus('5036', START)];
    fake.here = { 5035: (T - 3000) * 1000, 5036: (T - 300) * 1000 };
    fake.gone = { 5037: { came: (T - 2000) * 1000, left: (T - 700) * 1000 } };
    fake.lists[0] = [bus('5037', EAST)];
    expect(leaves(await at([row(5), row(15)]))).toEqual({ 5035: 5, 5036: 15 });
    fake.gone[5038] = { came: (T - 1500) * 1000, left: (T - 400) * 1000 };
    fake.lists[0] = [bus('5037', EAST), bus('5038', EAST)];
    expect(leaves(await at([row(5), row(15)]))).toEqual({ 5036: 5, 5035: 15 });
  });

  it('is not given to one that left and drives by again', async () => {
    fake.lists[0] = [bus('5005', [44.4072, 26.1977])];
    fake.gone = { 5005: { came: (T - 900) * 1000, left: (T - 240) * 1000 } };
    expect(leaves(await at([row(20)]))).toEqual({});
  });

  // 627, 2026-12-28: bus 782 left at 14:01, came back at 14:06 and stood
  // there until 14:11, hidden the whole time.
  it('is given to one that left, came back and stands there again', async () => {
    fake.lists[0] = [bus('5041', START)];
    fake.gone = { 5041: { came: (T - 900) * 1000, left: (T - 480) * 1000 } };
    fake.here = { 5041: (T - 60) * 1000 };
    expect(leaves(await at([row(4), row(20)]))).toEqual({});
    fake.here = { 5041: (T - 180) * 1000 };
    // The trip due when it left is made.
    expect(leaves(await at([row(4), row(20)], [-7]))).toEqual({ 5041: 4 });
  });
});

describe('the timetable at the last stop of a direction', () => {
  beforeEach(() => { Object.assign(fake, { lists: { 0: [], 1: [] }, here: {}, gone: {}, grid: {}, gtfs: [] }); });
  const T = Math.floor(Date.now() / 1000);
  const row = (min: number) => ({ arriving_time: min * 60, arriving_unix: T + min * 60, is_live: false });
  const at = (rows: ReturnType<typeof row>[], past: number[] = []) =>
    comingInAtEnd(rows, START, '12476', { infoStbId: 628, cls: 'bus', direction: 1 }, '942', opts, past.map((m) => T + m * 60));

  // info.stb answers with the departures again: 20:40 and 21:00 where the
  // buses are due in at 20:42 and 21:04.
  it('is GTFS’s when info.stb repeats the departures', async () => {
    fake.grid = { 0: [{ hour: 20, minutes: [40] }], 1: [{ hour: 20, minutes: [40] }] };
    fake.gtfs = [42];
    const times = (stop: [number, number]) => timesAtEnd([40], stop, '12476', 628, 1, '942', 0, 100);
    expect(await times(START)).toEqual([42]);
    expect(await times(EAST)).toEqual([40]); // the direction starts here
    fake.grid[1] = [{ hour: 20, minutes: [41] }];
    expect(await times(START)).toEqual([40]);
  });

  it('leaves out the trip of a vehicle that is in early', async () => {
    fake.lists[1] = [bus('6681', START)];
    fake.here = { 6681: Date.now() - 60_000 };
    expect((await at([row(8), row(30)], [-14])).map((u) => u.arriving_time)).toEqual([30 * 60]);
    // In late, for the one before: the next is still to come.
    expect((await at([row(8), row(30)], [-3])).map((u) => u.arriving_time)).toEqual([8 * 60, 30 * 60]);
  });
});
