import { beforeEach, describe, expect, it, vi } from 'vitest';

// A line that runs east from its first stop (START) and back. Positions
// sit on the shape; a degree of longitude here is about 79 km.
const START: [number, number] = [44.4069, 26.1966];
const EAST: [number, number] = [44.4069, 26.2466];
const SHAPES: Record<number, Array<[number, number]>> = { 0: [START, EAST], 1: [EAST, START] };

const fake = vi.hoisted(() => ({
  lists: { 0: [], 1: [] } as Record<number, Array<{ id: number; lat: number; lon: number; fleet: string; type: string }>>,
}));

vi.mock('../db/client.js', () => ({ db: { execute: async () => ({ rows: [{ route_id: '942', operator: 'stbsa' }] }) } }));
vi.mock('./stbInfo.js', () => ({ fetchVehicles: async (_line: number, dir: 0 | 1) => fake.lists[dir] }));
vi.mock('./polylineSync.js', () => ({ getCachedPolyline: async (_r: string, dir: 0 | 1) => SHAPES[dir] }));
vi.mock('./gtfs.js', () => ({ getDirectionShapesForRoute: async () => ({}), getShape: async () => null }));
vi.mock('./istbTimetableSync.js', () => ({ getTimetable: async () => null, timetableTimesInWindow: () => [] }));
vi.mock('./gtfsArrivals.js', () => ({ getGtfsScheduleTimes: async () => [] }));
vi.mock('./stopCatalog.js', () => ({ gtfsStandIns: async () => [] }));
vi.mock('./upstreamHealth.js', () => ({ isHealthy: () => true }));
vi.mock('./vehicles.js', () => ({
  lookupVehicle: async () => ({ model: 'M-Benz Citaro', class: 'bus' }),
  resolveAc: async () => 'equipped',
  resolvePassengerSensor: () => 'equipped',
}));
vi.mock('./mobi.js', () => ({ getOnBoard: () => null, getPlate: () => undefined }));
vi.mock('./fleetRegistry.js', () => ({ registryPlate: () => undefined }));
vi.mock('./etaEstimate.js', async (orig) => ({ ...(await orig<typeof import('./etaEstimate.js')>()), getRunProfile: async () => null }));

const { computeUpcomingForLine, waitingAtStart } = await import('./stopUpcoming.js');

const ctx = (direction: 0 | 1) => ({
  infoStbId: 942, cls: 'bus' as const, direction, upstreamLiveEtas: [], stepFreeBySec: new Map(),
});
const opts = { wantsLive: true, wantsSchedule: false, wantsPositions: true, horizonSeconds: 3600 };
const bus = (fleet: string, at: [number, number]) => ({ id: Number(fleet), lat: at[0], lon: at[1], fleet, type: 'BUS' });

describe('a bus standing at the first stop of the route', () => {
  beforeEach(() => { fake.lists = { 0: [], 1: [] }; });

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

describe('a bus coming in to the last stop of its direction', () => {
  beforeEach(() => { fake.lists = { 0: [], 1: [] }; });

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
  beforeEach(() => { fake.lists = { 0: [], 1: [] }; });

  // info.stb lists 627 at M Nicolae Teclu only as arriving, so the stop
  // showed its departures from the timetable alone, and bus 4663, standing
  // 26 m away from 14:01 to past 14:07 (2026-12-20), was nowhere.
  it('still shows the vehicle waiting there, and marks the next timetable row', async () => {
    fake.lists[1] = [bus('4663', [44.4069, 26.1962])];
    const rows = [{ arriving_time: 800, arriving_unix: 0, is_live: false }];
    const out = await waitingAtStart(rows, START, { infoStbId: 942, cls: 'bus', direction: 0 }, '942', { wantsPositions: true });
    expect(out[0]).toMatchObject({ fleet: '4663', is_live: true, waiting: true, arriving_time: null, lat: 44.4069 });
    expect(out[1]).toMatchObject({ is_live: false, waiting_fleet: '4663' });
  });
});
