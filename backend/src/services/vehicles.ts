// Vehicle classification + AC tri-state. Lookup precedence:
//   vehicle_models (per fleet#) → vehicle_ranges (per id-range) → unknown.
// AC `'unknown'` short-circuits the UI badge, so unclassifiable vehicles
// and metros (acTracking disabled) both render cleanly without lying.

import { eq, and, lte, gte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  vehicleModels,
  vehicleRanges,
  modelAttributes,
  acReports,
} from '../db/schema.js';
import {
  type VehicleClass,
  getPolicy,
} from './dataPolicy.js';
import { climateMode } from './weather.js';
import { registryPlate } from './fleetRegistry.js';
import { liveLine } from './liveFleet.js';

// Per-vehicle AC verdict. Distinguishes three orthogonal facts that the
// old `available | unavailable | unknown` collapsed into one:
//   1. Does the model carry AC at all? (equipped / not_equipped / unknown)
//   2. Is the AC reported working or broken by a user?
//   3. (Default state when 2 has no signal.)
//
// State semantics:
//   equipped              → model has AC, no user report; presumed working
//   reported_functional   → user(s) confirmed AC works on this specific vehicle
//   reported_broken       → user(s) reported AC broken on this specific vehicle
//   not_equipped          → model spec says no AC at all
//   unknown               → no model data; can't tell what the vehicle has
//
// User reports trump model spec — a "broken" report on an AC-equipped
// vehicle reads as reported_broken, not equipped. A "functional" report
// on an unknown model promotes to reported_functional (the report
// implies the vehicle has AC).
export type AcStatus =
  | 'equipped'
  | 'reported_functional'
  | 'reported_broken'
  | 'not_equipped'
  | 'unknown';

// Generic 3-state for equipment without user reports (passenger sensor,
// wheelchair access, ...). Same shape as the AC base states, minus the
// reported_* variants.
export type EquipmentStatus = 'equipped' | 'not_equipped' | 'unknown';

export type VehicleInfo = {
  /** Model name from CSV ("V3A-93", "M-Benz Citaro EURO 4", …); 'Unknown' when no match. */
  model: string;
  class: VehicleClass;
};

// Every vehicle the register has seen under a fleet number, for finding
// one by number, line, type or model (the plates page, the map's search).
// `live`: a live position feed showed it in the last 10 minutes
// (services/liveFleet), and `line` is the line it runs now; else `line` is
// its last line.
export type CatalogVehicle = { fleet: string; model: string | null; class: VehicleClass; line: string | null; live: boolean; plate: string | null };
let catalog: { at: number; rows: CatalogVehicle[] } | null = null;
export async function vehicleCatalog(): Promise<CatalogVehicle[]> {
  if (catalog && Date.now() - catalog.at < 60_000) return catalog.rows;
  const r = await db.execute<{ fleet: string; model: string | null; tt: string | null; line: string | null }>(sql`
    SELECT f.fleet, COALESCE(m.model, r.model) AS model, COALESCE(m.transport_type, r.transport_type) AS tt,
           f.last_line AS line
    FROM fleet_seen f
    LEFT JOIN vehicle_models m ON m.fleet_no = (f.fleet::int)::text
    LEFT JOIN LATERAL (SELECT model, transport_type FROM vehicle_ranges
                       WHERE f.fleet::int BETWEEN min_fleet AND max_fleet LIMIT 1) r ON true
    WHERE f.fleet ~ '^[0-9]{1,5}$' AND f.fleet::int > 0`);
  const now = Date.now();
  const rows = r.rows.map((x) => {
    const fleet = String(Number(x.fleet));
    const tt = x.tt;
    const runs = liveLine(fleet, now);
    return {
      fleet,
      model: x.model,
      class: tt ? transportToClass(tt) : 'unknown' as VehicleClass,
      line: runs ?? x.line,
      live: runs !== undefined,
      plate: registryPlate(x.fleet) ?? registryPlate(fleet),
    };
  });
  catalog = { at: now, rows };
  return rows;
}

function transportToClass(t: string | null | undefined): VehicleClass {
  switch ((t ?? '').toLowerCase()) {
    case 'tram': return 'tram';
    case 'trolleybus': return 'trolleybus';
    case 'bus': return 'bus';
    case 'metro': return 'metro';
    case 'rail': return 'rail';
    default: return 'unknown';
  }
}

export async function lookupVehicle(fleetNo: number | null | undefined): Promise<VehicleInfo> {
  if (!fleetNo || fleetNo <= 0) return { model: 'Unknown', class: 'unknown' };

  // 1. Exact match in vehicle_models (per fleet#). transport_type is
  //    authoritative for the row — we don't infer from the file source.
  const exact = await db
    .select({ model: vehicleModels.model, transportType: vehicleModels.transportType })
    .from(vehicleModels)
    .where(eq(vehicleModels.fleetNo, String(fleetNo)))
    .limit(1);
  if (exact[0]) {
    return { model: exact[0].model, class: transportToClass(exact[0].transportType) };
  }

  // 2. ID-range match in vehicle_ranges (buses + trolleybuses, batch-level
  //    documentation only).
  const range = await db
    .select({ model: vehicleRanges.model, transportType: vehicleRanges.transportType })
    .from(vehicleRanges)
    .where(and(lte(vehicleRanges.minFleet, fleetNo), gte(vehicleRanges.maxFleet, fleetNo)))
    .limit(1);
  if (range[0]) {
    return { model: range[0].model, class: transportToClass(range[0].transportType) };
  }

  return { model: 'Unknown', class: 'unknown' };
}

// Resolves the AC verdict for one vehicle. Decision tree:
//   policy.acTracking disabled       → 'unknown'    (never tracked, e.g. metro)
//   model unrecognised               → 'unknown'    (no model row)
//   reports say broken               → 'reported_broken'
//   reports say working              → 'reported_functional'
//   (the reports' verdict: services/acVotes, a recent majority)
//   model attr has_ac = true         → 'equipped'
//   model attr has_ac = false        → 'not_equipped'
//   model row exists, no has_ac      → 'unknown'
//
// Reports beat model spec — a user-confirmed state is the most recent
// real-world signal we have for the specific vehicle.
//
// While it's cold (weather.climateMode() is 'heat') the same five states
// describe heating instead, from the heating reports: every vehicle has
// heating ('equipped') unless the reports say otherwise.
export async function resolveAc(
  fleetNo: number | null | undefined,
  info: VehicleInfo,
): Promise<AcStatus> {
  if (climateMode() === 'heat') return resolveHeat(fleetNo);
  if (getPolicy(info.class).acTracking === 'disabled') return 'unknown';
  if (info.model === 'Unknown') return 'unknown';

  if (fleetNo != null) {
    const reports = await db
      .select({ status: acReports.status })
      .from(acReports)
      .where(and(eq(acReports.vehicleId, String(fleetNo)), eq(acReports.kind, 'ac')))
      .limit(1);
    if (reports[0]) {
      return reports[0].status === 'functional' ? 'reported_functional' : 'reported_broken';
    }
  }

  const hasAc = await modelHasAc(info.model);
  if (hasAc !== null) return hasAc ? 'equipped' : 'not_equipped';

  // Model exists in vehicle_models/ranges but isn't in model_attributes —
  // we don't actually know whether it has AC.
  return 'unknown';
}

async function resolveHeat(fleetNo: number | null | undefined): Promise<AcStatus> {
  if (fleetNo != null) {
    const reports = await db
      .select({ status: acReports.status })
      .from(acReports)
      .where(and(eq(acReports.vehicleId, String(fleetNo)), eq(acReports.kind, 'heat')))
      .limit(1);
    if (reports[0]) return reports[0].status === 'functional' ? 'reported_functional' : 'reported_broken';
  }
  return 'equipped';
}

// Whether a model carries AC per modele.csv; null when it isn't listed.
export async function modelHasAc(model: string): Promise<boolean | null> {
  const attr = await db
    .select({ hasAc: modelAttributes.hasAc })
    .from(modelAttributes)
    .where(eq(modelAttributes.model, model))
    .limit(1);
  return attr[0] ? attr[0].hasAc : null;
}

// Resolve the passenger-sensor presence for a vehicle. Class policy is
// the source of truth: buses + trolleybuses ship with the mo-bi sensor
// network; trams/metros don't have it at fleet level. The actual
// count comes separately (number | null); this is just the binary
// "does the vehicle carry the sensor" signal so the frontend can
// distinguish "no data this tick" from "no sensor at all."
export function resolvePassengerSensor(info: VehicleInfo): EquipmentStatus {
  if (info.model === 'Unknown') return 'unknown';
  const policy = getPolicy(info.class);
  return policy.passengerCounts === 'none' ? 'not_equipped' : 'equipped';
}
