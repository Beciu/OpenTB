import { describe, expect, it, vi } from 'vitest';

// info.stb accepting no connection (21 Dec 2026, 16:05-16:30: TLS took 10-30 s
// or never finished): a line's vehicles must still come back in time for the
// app (30 s), from the mo-bi backup.
const ROUTE = { routeId: '68', routeShortName: '1', routeLongName: '', routeType: '0', routeColor: 'BE1622', infoStbLineId: 68, alertDeviationState: 'unknown', isDeviated: null };
const SHAPE = { tour: [[44.40, 26.10], [44.41, 26.11]], retour: [[44.41, 26.11], [44.40, 26.10]], degraded: false };

// Every query answers with the route (drizzle's chain, then await).
const chain: unknown = new Proxy(function () {}, {
  get: (_t, p) => (p === 'then' ? (res: (v: unknown) => void) => res([ROUTE]) : chain),
  apply: () => chain,
});
vi.mock('../db/client.js', () => ({ db: chain }));
vi.mock('../services/gtfs.js', () => ({
  ensureGtfs: async () => undefined, getDirectionShapesForRoute: async () => ({}), getShape: async () => null,
  getStopsByShapeId: async () => [], getStop: async () => null, getChildPlatformStopIds: async () => [],
}));
vi.mock('../services/istbTimetableSync.js', () => ({ getTimetable: async () => null, localMidnightUnixForYmd: () => 0, todayLocalYmd: () => '2026-12-21' }));
vi.mock('../services/stopCatalog.js', () => ({ gtfsStandIns: async () => [] }));
vi.mock('../services/stbGtfsMerge.js', () => ({ fillGridGaps: (x: unknown) => x }));
vi.mock('../services/gtfsArrivals.js', () => ({ getGtfsScheduleTimes: async () => [] }));
// info.stb never answers.
vi.mock('../services/stbInfo.js', () => ({ fetchVehicles: () => new Promise(() => {}), lastGoodVehicles: () => null }));
vi.mock('../services/polylineSync.js', () => ({ getOrFetchPolyline: async () => SHAPE, getOrFetchStops: async () => ({ tour: [], retour: [] }) }));
// The health gate hasn't tripped yet: the worst case, every call waits.
vi.mock('../services/upstreamHealth.js', () => ({ isHealthy: () => true }));
vi.mock('../services/mobi.js', () => ({
  fetchDataset: async () => [], fetchBusData: async () => [], indexDatasetByThId: () => new Map(),
  getOnBoard: () => null, getPlate: () => undefined, isVehicleFresh: () => true,
}));
vi.mock('../services/vehicles.js', () => ({
  lookupVehicle: async () => ({ model: null, class: 'unknown' }), resolveAc: async () => null, resolvePassengerSensor: () => null,
}));
vi.mock('../services/fleetRegistry.js', () => ({ registryPlate: () => undefined }));
vi.mock('../services/stepFree.js', () => ({ stepFreeField: () => ({}) }));
vi.mock('../services/mobiBackup.js', () => ({
  infoStbListsNone: () => false, isNightLine: () => false,
  mobiBackupVehicles: async () => [{ id: 1, fleet: '401', lat: 44.405, lon: 26.105, dir: 0 }, { id: 2, fleet: '417', lat: 44.406, lon: 26.106, dir: 1 }],
}));

describe('GET /routes/:id/vehicles while info.stb accepts no connection', () => {
  it('answers in time with the mo-bi backup', async () => {
    process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x';
    const { routesRouter } = await import('./routes.js');
    const t0 = Date.now();
    const res = await routesRouter.request('/routes/68/vehicles');
    const ms = Date.now() - t0;
    expect(res.status).toBe(200);
    const body = (await res.json()) as { live: string; source: string; vehicles: Array<{ fleet: string; direction: number }> };
    expect(body.live).toBe('backup');
    expect(body.source).toBe('mobi');
    expect(body.vehicles.map((v) => [v.fleet, v.direction])).toEqual([['401', 0], ['417', 1]]);
    // Well inside the app's 30 s request timeout.
    expect(ms).toBeLessThan(10_000);
  }, 20_000);
});
