// A register of every vehicle OpenTB sees on the live APIs, for the
// weekly fleet workbook (services/fleetExport):
//   fleet_seen   one row per fleet number: first/last seen, last line,
//                plate (mo-bi), which API saw it, passenger counts;
//   fleet_week   one row per (ISO week, fleet number): the lines it ran
//                on that week and when it was first/last seen.
// Sightings come from info.stb (every per-line vehicle list OpenTB
// fetches) and mo-bi (busData and dataset, on each refresh and hourly).
// They are gathered in memory and written once a minute.

import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { log } from '../log.js';

type Sighting = {
  at: Date;
  line: string | null;
  // The line came from info.stb, which wins over mo-bi's (they disagree
  // for about a quarter of the vehicles both see, mostly trams).
  lineInfoStb: boolean;
  plate: string | null;
  infoStb: boolean;
  mobi: boolean;
  passengers: boolean;
};

const pending = new Map<string, Sighting>();
let lineNames: Map<number, string> | null = null;
let routeNames: Map<string, string> | null = null;
let lineNamesAt = 0;
// mo-bi's own vehicle id → fleet number and plate, from its dataset
// (busData only carries the internal id).
let mobiFleetById = new Map<string, { fleet: string; plate: string | null }>();
let busDataWaiting: Parameters<typeof noteMobiBusData>[0] | null = null;
// The same internal vehicle id → fleet number, from info.stb's lists. The
// dataset has no fleet number (th_id) for other companies' buses (STV,
// STCM, Regio Serv), but info.stb has, under the same id.
const stbFleetById = new Map<string, string>();

// Other companies' buses that neither API gives a fleet number for are
// kept under their plate: "plate:IF-49-STV".
export const PLATE_KEY = 'plate:';
export function normalPlate(p: string): string {
  return p.trim().toUpperCase().replace(/[\s-]+/g, '-');
}

// Every fleet number's plate on record (fleet_seen, plus what mo-bi sent
// since), for the arrivals cards when mo-bi's dataset has no match now.
const plates = new Map<string, string>();
let platesLoaded = 0;
export const registryPlate = (fleet: string): string | null => plates.get(fleet) ?? null;
// Whether the plates are loaded: until then "no plate" means "not known yet".
export const platesReady = (): boolean => platesLoaded > 0;

// A plate riders agreed on (plateReports), for a fleet number with none on
// record. mo-bi's plate, should it send one later, still wins.
export async function confirmPlate(fleet: string, plate: string): Promise<void> {
  plates.set(fleet, plate);
  const r = await db.execute(sql`UPDATE fleet_seen SET plate = ${plate} WHERE fleet = ${fleet} AND plate IS NULL`);
  if (!r.rowCount) note(fleet, { plate });
}
async function loadPlates(): Promise<void> {
  const rows = await db.execute<{ fleet: string; plate: string }>(sql`
    SELECT fleet, plate FROM fleet_seen WHERE plate IS NOT NULL`);
  for (const r of rows.rows) plates.set(r.fleet, r.plate);
  platesLoaded = Date.now();
}

function note(fleet: string, s: Partial<Sighting>): void {
  if (!/^\d{1,5}$/.test(fleet) && !/^plate:[A-Z0-9-]{4,12}$/.test(fleet)) return;
  if (s.plate) plates.set(fleet, s.plate);
  const prev = pending.get(fleet);
  const keepPrev = !s.infoStb && !!prev?.lineInfoStb;
  pending.set(fleet, {
    at: new Date(),
    line: keepPrev ? prev!.line : s.line ?? prev?.line ?? null,
    lineInfoStb: keepPrev || (!!s.infoStb && s.line != null),
    plate: s.plate ?? prev?.plate ?? null,
    infoStb: !!(s.infoStb || prev?.infoStb),
    mobi: !!(s.mobi || prev?.mobi),
    passengers: !!(s.passengers || prev?.passengers),
  });
}

async function loadLineNames(): Promise<void> {
  if (lineNames && routeNames && Date.now() - lineNamesAt < 3_600_000) return;
  const rows = await db.execute<{ route_id: string; stb: number | null; name: string }>(sql`
    SELECT route_id, info_stb_line_id AS stb, route_short_name AS name FROM routes`);
  lineNames = new Map(rows.rows.filter((r) => r.stb != null).map((r) => [Number(r.stb), r.name]));
  routeNames = new Map(rows.rows.map((r) => [String(r.route_id), r.name]));
  lineNamesAt = Date.now();
}

async function infoStbLineName(lineId: number): Promise<string | null> {
  await loadLineNames();
  return lineNames!.get(lineId) ?? null;
}

// info.stb: a line's vehicle list (stbInfo.fetchVehicles).
export function noteInfoStbVehicles(lineId: number, vehicles: Array<{ fleet: string; id?: number }>): void {
  for (const v of vehicles) {
    const f = v.fleet.trim();
    if (v.id != null && /^\d{1,5}$/.test(f)) stbFleetById.set(String(v.id), f);
  }
  infoStbLineName(lineId)
    .then((line) => { for (const v of vehicles) note(v.fleet.trim(), { line, infoStb: true }); })
    .catch(() => undefined);
}

// mo-bi busData: positions, keyed by mo-bi's internal vehicle id, with the
// trip's GTFS route id. Turned into fleet number and line number through
// the dataset (id → th_id) and the routes table (route id → line number).
type BusDataEntry = { vehicle?: { trip?: { agencyId?: unknown; routeId?: unknown }; vehicle?: { id?: unknown; label?: unknown; licensePlate?: unknown } } };
export function noteMobiBusData(entries: BusDataEntry[]): void {
  if (mobiFleetById.size === 0) { busDataWaiting = entries; return; }
  loadLineNames().then(() => {
    for (const e of entries) {
      const id = e.vehicle?.vehicle?.id ?? e.vehicle?.vehicle?.label;
      const route = e.vehicle?.trip?.routeId;
      const line = route != null ? routeNames!.get(String(route)) ?? null : null;
      const raw = e.vehicle?.vehicle?.licensePlate;
      const plate = typeof raw === 'string' && raw.trim() ? normalPlate(raw) : null;
      const known = id != null ? mobiFleetById.get(String(id)) : undefined;
      const fleet = known?.fleet ?? (id != null ? stbFleetById.get(String(id)) : undefined);
      if (fleet) {
        note(fleet, { line, plate: plate ?? known?.plate ?? null, mobi: true });
        continue;
      }
      // Another company's bus (not agency 1, STB) with no fleet number
      // anywhere yet: kept under its plate.
      const agency = e.vehicle?.trip?.agencyId;
      if (plate && agency != null && String(agency) !== '1') {
        note(PLATE_KEY + plate, { line, plate, mobi: true });
      }
    }
  }).catch(() => undefined);
}

// mo-bi dataset: fleet number (th_id), plate, and whether the passenger
// sensor reports.
export function noteMobiDataset(entries: Array<{ vehicle?: { vehicle?: { id?: unknown; th_id?: unknown; license_plate?: unknown }; passenger_info?: { on_board?: unknown } } }>): void {
  const byId = new Map<string, { fleet: string; plate: string | null }>();
  for (const e of entries) {
    const th = e.vehicle?.vehicle?.th_id;
    if (th == null) continue;
    const plate = e.vehicle?.vehicle?.license_plate;
    const p = typeof plate === 'string' && plate.trim() ? normalPlate(plate) : null;
    if (e.vehicle?.vehicle?.id != null) byId.set(String(e.vehicle.vehicle.id), { fleet: String(th), plate: p });
    note(String(th), { plate: p, mobi: true, passengers: typeof e.vehicle?.passenger_info?.on_board === 'number' });
  }
  if (byId.size) mobiFleetById = byId;
  if (busDataWaiting) { const w = busDataWaiting; busDataWaiting = null; noteMobiBusData(w); }
}

async function flush(): Promise<void> {
  if (pending.size === 0) return;
  const batch = [...pending.entries()];
  pending.clear();
  for (let i = 0; i < batch.length; i += 500) {
    const chunk = batch.slice(i, i + 500);
    const values = sql.join(chunk.map(([fleet, s]) =>
      sql`(${fleet}, ${s.at}, ${s.at}, ${s.line}, ${s.plate}, ${s.infoStb}, ${s.mobi}, ${s.passengers})`), sql`, `);
    await db.execute(sql`
      INSERT INTO fleet_seen (fleet, first_seen, last_seen, last_line, plate, seen_info_stb, seen_mobi, passenger_counts)
      VALUES ${values}
      ON CONFLICT (fleet) DO UPDATE SET
        last_seen = GREATEST(fleet_seen.last_seen, EXCLUDED.last_seen),
        last_line = COALESCE(EXCLUDED.last_line, fleet_seen.last_line),
        plate = COALESCE(EXCLUDED.plate, fleet_seen.plate),
        seen_info_stb = fleet_seen.seen_info_stb OR EXCLUDED.seen_info_stb,
        seen_mobi = fleet_seen.seen_mobi OR EXCLUDED.seen_mobi,
        passenger_counts = fleet_seen.passenger_counts OR EXCLUDED.passenger_counts`);
    const weekValues = sql.join(chunk.map(([fleet, s]) =>
      sql`(to_char(${s.at}::timestamptz AT TIME ZONE 'Europe/Bucharest', 'IYYY-"W"IW'), ${fleet},
           ${s.line ? sql`ARRAY[${s.line}]::text[]` : sql`'{}'::text[]`}, ${s.at}, ${s.at})`), sql`, `);
    await db.execute(sql`
      INSERT INTO fleet_week (week, fleet, lines, first_at, last_at)
      VALUES ${weekValues}
      ON CONFLICT (week, fleet) DO UPDATE SET
        lines = ARRAY(SELECT DISTINCT unnest(fleet_week.lines || EXCLUDED.lines) ORDER BY 1),
        first_at = LEAST(fleet_week.first_at, EXCLUDED.first_at),
        last_at = GREATEST(fleet_week.last_at, EXCLUDED.last_at)`);
  }
}

export function startFleetRegistry(pollMobi: () => Promise<void>): void {
  const load = () => { loadPlates().catch((err) => log.warn('fleet register plates not loaded', { err: String(err) })); };
  load();
  setInterval(load, 3_600_000).unref();
  setInterval(() => { flush().catch((err) => log.warn('fleet register write failed', { err: String(err) })); }, 60_000).unref();
  // mo-bi covers the whole network in one call: check it hourly even when
  // nobody uses the app, so the register misses no working day.
  const poll = () => { pollMobi().catch((err) => log.warn('fleet register mo-bi poll failed', { err: String(err) })); };
  poll();
  setInterval(poll, 3_600_000).unref();
}

export const flushFleetRegistry = flush;
