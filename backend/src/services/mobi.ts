import { config } from '../config.js';
import * as upstreamHealth from './upstreamHealth.js';
import { haversine } from './geo.js';
import { Throttle } from './throttle.js';
import { asServerJob, requestClient } from '../middleware/rateLimit.js';

// Rider calls (API requests) waiting for mo-bi: at most MAX_RIDER_QUEUE
// queued in all and MAX_PER_RIDER per address; more are refused at once
// (the schedule stands in). One metro station asks up to ~13 platforms.
const MAX_RIDER_QUEUE = 60;
const MAX_PER_RIDER = 16;
const riderCalls = new Map<string, number>();
import { log } from '../log.js';
import { noteMobiBusData, noteMobiDataset } from './fleetRegistry.js';

// Single shared throttle for every mo-bi call (busData, dataset,
// nextArrivals). Concurrency + per-worker pacing keep us a good
// citizen even when many tabs/users hit the backend at once.
const mobiThrottle = new Throttle({
  workers: config.mobiWorkers,
  minIntervalMs: config.mobiWorkerIntervalMs,
});

// Shapes returned by mo-bi.ro that we actually depend on. Anything outside
// these fields we keep loose because the upstream is not under our control.
export type MobiBusVehicle = {
  vehicle?: {
    timestamp?: number;
    trip?: {
      routeId?: string | number;
      directionId?: number | string;
    };
    vehicle?: {
      th_id?: number;
      id?: string;
      licensePlate?: string;
    };
    position?: {
      latitude: number;
      longitude: number;
    };
  };
};

export type MobiDatasetEntry = {
  vehicle?: {
    vehicle?: {
      th_id?: number;
      id?: string;
      license_plate?: string;
    };
    passenger_info?: {
      on_board?: number | null;
    };
  };
};

export type MobiArrivalLine = {
  id: number | string;
  name: string;
  direction: number | string;
  arrivingTime?: number | string;
};

export type MobiNextArrivals = {
  name?: string;
  address?: string;
  lines?: MobiArrivalLine[];
};

type GetJsonOpts = {
  // Cap the fetch at this many ms; aborts via AbortSignal.timeout so the
  // call returns even if mo-bi's gateway sits on the connection.
  timeoutMs?: number;
  // When false, neither successes nor failures touch the upstreamHealth
  // tracker. Used for per-station endpoints like /nextArrivals that
  // routinely 504 for stops mo-bi doesn't carry — those are data-level
  // misses, not infrastructure outages, and shouldn't trip the gate.
  recordHealth?: boolean;
};

async function getJSON<T>(
  url: string,
  signal?: AbortSignal,
  opts: GetJsonOpts = {},
): Promise<T> {
  const recordHealth = opts.recordHealth ?? true;
  // A rider's call (an API request) may wait only while the queue is short
  // and the rider has few calls in it; the server's own loads always queue.
  const who = requestClient();
  if (who !== undefined) {
    const mine = riderCalls.get(who) ?? 0;
    if (mobiThrottle.queuedCount() >= MAX_RIDER_QUEUE || mine >= MAX_PER_RIDER) throw new Error('mo-bi queue busy');
    riderCalls.set(who, mine + 1);
    try {
      return await mobiThrottle.run(() => call());
    } finally {
      const n = (riderCalls.get(who) ?? 1) - 1;
      if (n > 0) riderCalls.set(who, n); else riderCalls.delete(who);
    }
  }
  return mobiThrottle.run(() => call());
  async function call(): Promise<T> {
    const timeoutSignal = opts.timeoutMs != null
      ? AbortSignal.timeout(opts.timeoutMs)
      : undefined;
    const finalSignal =
      signal && timeoutSignal ? AbortSignal.any([signal, timeoutSignal])
      : (signal ?? timeoutSignal);
    try {
      const res = await fetch(url, { signal: finalSignal });
      if (!res.ok) {
        const err = new Error(`upstream ${url} returned ${res.status}`);
        if (recordHealth) upstreamHealth.recordFailure('mo_bi', err);
        throw err;
      }
      const v = await (res.json() as Promise<T>);
      if (recordHealth) upstreamHealth.recordSuccess('mo_bi');
      return v;
    } catch (err) {
      if (err instanceof Error && err.message.includes('returned ')) throw err;
      if (recordHealth) upstreamHealth.recordFailure('mo_bi', err);
      throw err;
    }
  }
}

// Short-lived in-memory caches for the heavy upstream payloads. mo-bi.ro
// updates positions every ~10 s, so a 3 s TTL serves at most one polling
// generation behind. Concurrent callers share the in-flight promise so we
// don't fan out N parallel fetches when /api?stationID and /api/routeShape
// land at the same time.
type Cache<T> = { value: T; expiresAt: number; inflight: Promise<T> | null; settled: boolean };

// Both bulk payloads only enrich what info.stb already told us (on-board
// counts, liveries). When mo-bi is down its gateway sits on the
// connection for ~10 s before returning 522, and with a 3 s cache TTL
// that meant every single arrivals request paid the full stall: a busy
// stop refreshed every ~30 s instead of every 10 s, and the panel showed
// vehicles that had already left. So: cap the call, and on failure serve
// the last good payload and stand off instead of retrying immediately.
const MOBI_BULK_TIMEOUT_MS = 3_000;
const MOBI_FAILURE_BACKOFF_MS = 30_000;
const BUS_DATA_TTL_MS = config.cacheTtls.mobiBusDataMs;
const DATASET_TTL_MS = config.cacheTtls.mobiDatasetMs;
const busDataCache: Cache<MobiBusVehicle[]> = { value: [], expiresAt: 0, inflight: null, settled: false };
const datasetCache: Cache<MobiDatasetEntry[]> = { value: [], expiresAt: 0, inflight: null, settled: false };

// `wait`: wait for the refresh instead (sourceWatch compares the
// positions with info.stb's, which a minute-old payload would skew).
function cached<T>(c: Cache<T>, ttlMs: number, load: () => Promise<T>, wait = false): Promise<T> {
  const now = Date.now();
  if (c.expiresAt > now) return Promise.resolve(c.value);
  if (c.inflight) return c.settled && !wait ? Promise.resolve(c.value) : c.inflight;
  // A shared load, so no rider's queue cap may refuse it.
  c.inflight = asServerJob(load)
    .then((v) => {
      c.value = v;
      c.expiresAt = Date.now() + ttlMs;
      return v;
    })
    .catch((err) => {
      // Never let an optional enrichment fail (or delay) the caller.
      // The stand-off keeps the next 30 s of requests from queueing
      // behind the same dead upstream.
      c.expiresAt = Date.now() + MOBI_FAILURE_BACKOFF_MS;
      log.warn('mo-bi bulk fetch failed, serving last known data', {
        err: String(err),
        haveCached: Array.isArray(c.value) ? c.value.length : 0,
        backoffMs: MOBI_FAILURE_BACKOFF_MS,
      });
      return c.value;
    })
    .finally(() => {
      c.inflight = null;
      c.settled = true;
    });
  // Only the very first load is waited for. After that the last payload
  // is served at once and the refresh runs behind it: otherwise every
  // expiry made all concurrent arrivals requests (metro stops too) wait
  // on mo-bi, which while it is down meant the full 3 s cap every 30 s.
  return c.settled && !wait ? Promise.resolve(c.value) : c.inflight;
}

// Each vehicle's positions over the last hour, by mo-bi's internal
// id: which way it is going, for the backup (services/mobiBackup)
// where both directions share a road, and its stay at a terminus (stayAt). sourceWatch downloads busData every
// minute, riders' line pages more often.
const TRAIL_MS = 60 * 60_000;
const EARLIER_MS = 5 * 60_000;
const trails = new Map<string, Array<{ at: number; p: readonly [number, number] }>>();
export function noteTrails(list: MobiBusVehicle[]): void {
  const cut = Date.now() - TRAIL_MS;
  for (const e of list) {
    const id = e.vehicle?.vehicle?.id, pos = e.vehicle?.position, ts = e.vehicle?.timestamp;
    if (id == null || !pos || !ts) continue;
    const t = trails.get(String(id)) ?? [];
    if (!t.length || t[t.length - 1].at < ts * 1000) t.push({ at: ts * 1000, p: [pos.latitude, pos.longitude] });
    while (t.length && t[0].at < cut) t.shift();
    trails.set(String(id), t);
  }
  for (const [id, t] of trails) if (!t.length || t[t.length - 1].at < cut) trails.delete(id);
}
// The newest position at least `agoMs` before the vehicle's latest one.
export function earlierPosition(id: string, agoMs: number): readonly [number, number] | null {
  const t = trails.get(id);
  if (!t?.length) return null;
  const before = t[t.length - 1].at - agoMs;
  for (let i = t.length - 1; i >= 0; i--) if (t[i].at <= before) return t[i].at >= Date.now() - EARLIER_MS ? t[i].p : null;
  return null;
}
// A vehicle's stay at a terminus (within HERE_M of `place`), by its trail:
// which of the vehicles waiting there came first, and which trips are made
// (stopUpcoming). Times in ms. `here`: since when it is there, 0 = longer than
// the trail goes back, null = it is not. `gone`: its first stay that ended
// lately; a line may pass its first stop again right after leaving it.
const HERE_M = 250;
const GONE_MS = 15 * 60_000;
export type Stay = { here: number | null; gone: { came: number; left: number } | null };
export function stayAt(id: string, place: readonly [number, number]): Stay | null {
  const t = trails.get(id);
  if (!t?.length) return null;
  let came: number | null = null;
  let gone: Stay['gone'] = null;
  for (const [i, x] of t.entries()) {
    if (haversine(x.p, place) <= HERE_M) came ??= i === 0 ? 0 : x.at;
    else if (came != null) {
      const left = t[i - 1].at;
      if (left >= Date.now() - GONE_MS) gone ??= { came, left };
      came = null;
    }
  }
  return { here: came, gone };
}

// Each fresh download is also noted in the fleet register (weekly fleet
// workbook): fleet numbers, lines, plates, passenger sensors.
export function fetchBusData(signal?: AbortSignal, wait = false): Promise<MobiBusVehicle[]> {
  return cached(busDataCache, BUS_DATA_TTL_MS, () =>
    getJSON<MobiBusVehicle[]>(config.mobi.busData, signal, { timeoutMs: MOBI_BULK_TIMEOUT_MS })
      .then((v) => { noteMobiBusData(v); noteTrails(v); return v; }),
  wait);
}

// The last busData download, without starting one (the line sweep: the
// source watch and riders keep it fresh; isVehicleFresh drops old ones).
export const lastBusData = (): MobiBusVehicle[] => busDataCache.value;

export function fetchDataset(signal?: AbortSignal): Promise<MobiDatasetEntry[]> {
  return cached(datasetCache, DATASET_TTL_MS, () =>
    getJSON<MobiDatasetEntry[]>(config.mobi.dataset, signal, { timeoutMs: MOBI_BULK_TIMEOUT_MS })
      .then((v) => { noteMobiDataset(v); return v; }),
  );
}

// Per-station, request-scoped — no cache.
//
// mo-bi's gateway returns 504 for stops outside their catalog AFTER
// holding the connection for ~30 s. That latency makes /arrivals
// catastrophically slow for any GTFS stop_id mo-bi doesn't recognise
// (e.g. PV1_*). We cap the call at 5 s — well above the healthy-path
// response time (~100 ms) and well below the unknown-stop timeout.
//
// `recordHealth: false` because a 504 here means "stop not in catalog,"
// not "mo-bi infrastructure down." We don't want unknown-stop misses
// to trip the upstream-health gate on mo-bi.
const MOBI_NEXT_ARRIVALS_TIMEOUT_MS = 5_000;
export function fetchNextArrivals(stationId: string | number, signal?: AbortSignal): Promise<MobiNextArrivals> {
  return getJSON<MobiNextArrivals>(
    `${config.mobi.nextArrivals}${encodeURIComponent(String(stationId))}`,
    signal,
    { recordHealth: false, timeoutMs: MOBI_NEXT_ARRIVALS_TIMEOUT_MS },
  );
}

export function isVehicleFresh(v: MobiBusVehicle, nowMs: number, maxAgeMs: number): boolean {
  const ts = v.vehicle?.timestamp;
  if (!ts) return false;
  return nowMs - ts * 1000 <= maxAgeMs;
}

export function indexDatasetByPlate(dataset: MobiDatasetEntry[]): Map<string, MobiDatasetEntry> {
  const m = new Map<string, MobiDatasetEntry>();
  for (const entry of dataset) {
    const plate = entry.vehicle?.vehicle?.license_plate;
    if (plate) m.set(plate, entry);
  }
  return m;
}

// Index by th_id (fleet number). info.stb.ro returns vehicles by fleet # in
// the `label` field; this lets us join {info.stb.ro fleet → mo-bi entry}
// without going through plate. Strings as keys because info.stb.ro's label
// is a string and mo-bi's th_id is sometimes numeric, sometimes string —
// Map<string,_> is the lowest-friction shape.
export function indexDatasetByThId(dataset: MobiDatasetEntry[]): Map<string, MobiDatasetEntry> {
  const m = new Map<string, MobiDatasetEntry>();
  for (const entry of dataset) {
    const th = entry.vehicle?.vehicle?.th_id;
    if (th != null) m.set(String(th), entry);
  }
  return m;
}

// What the arrivals/routeShape paths actually need from the dataset entry.
// Pulling the field out keeps the join site readable.
export function getOnBoard(entry: MobiDatasetEntry | null | undefined): number | null {
  const v = entry?.vehicle?.passenger_info?.on_board;
  return typeof v === 'number' ? v : null;
}

// Registration plate as mo-bi has it ("B-754-PMB", "B15525"), or null.
export function getPlate(entry: MobiDatasetEntry | null | undefined): string | null {
  const p = entry?.vehicle?.vehicle?.license_plate;
  return typeof p === 'string' && p.trim() ? p.trim() : null;
}
