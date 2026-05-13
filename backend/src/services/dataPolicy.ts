// Per-class data-source policy. Single config table consulted everywhere
// instead of `if (class === 'metro')` branches scattered across services.
// Capability flags emitted on the wire are derived from this.

export type VehicleClass = 'tram' | 'trolleybus' | 'bus' | 'metro' | 'rail' | 'unknown';

export type LiveSource = 'info_stb' | 'none';
export type ArrivalsSource = 'info_stb' | 'gtfs';
export type EnrichmentSource = 'mobi' | 'none';

export type DataPolicy = {
  liveVehicles: LiveSource;
  stopArrivals: ArrivalsSource;
  passengerCounts: EnrichmentSource;
  acTracking: 'enabled' | 'disabled';
};

const POLICY: Record<VehicleClass, DataPolicy> = {
  tram:        { liveVehicles: 'info_stb', stopArrivals: 'info_stb', passengerCounts: 'mobi', acTracking: 'enabled' },
  trolleybus:  { liveVehicles: 'info_stb', stopArrivals: 'info_stb', passengerCounts: 'mobi', acTracking: 'enabled' },
  bus:         { liveVehicles: 'info_stb', stopArrivals: 'info_stb', passengerCounts: 'mobi', acTracking: 'enabled' },
  // Metros / rail: GTFS-only. TPBI's GTFS publishes full stop_times,
  // routes, shapes, and the canonical stop catalog for the subway and
  // suburban-rail networks, so info.stb adds no useful signal here —
  // its data was sparser, occasionally missing platforms, and used a
  // disjoint id namespace that we had to bridge with `istb_<n>` keys.
  // Treating these classes uniformly with the GTFS pipeline removes
  // that bridge entirely: shapes from `shape_points`, stops from
  // `stops`, arrivals from `stop_times` via gtfsArrivals. No live
  // vehicle stream is available from any source.
  metro:       { liveVehicles: 'none',     stopArrivals: 'gtfs',     passengerCounts: 'none', acTracking: 'disabled' },
  rail:        { liveVehicles: 'none',     stopArrivals: 'gtfs',     passengerCounts: 'none', acTracking: 'disabled' },
  unknown:     { liveVehicles: 'none',     stopArrivals: 'gtfs',     passengerCounts: 'none', acTracking: 'disabled' },
};

export function getPolicy(cls: VehicleClass): DataPolicy {
  return POLICY[cls];
}

// GTFS route_type → our internal class. Reference:
//   0  = tram, light rail
//   1  = subway / metro
//   2  = rail
//   3  = bus
//   11 = trolleybus (extended GTFS)
//   800 = trolleybus (some agencies use this alt code)
export function classifyRouteType(routeType: string | number | null | undefined): VehicleClass {
  const n = typeof routeType === 'number' ? routeType : parseInt(String(routeType ?? ''), 10);
  switch (n) {
    case 0: return 'tram';
    case 1: return 'metro';
    case 2: return 'rail';
    case 3: return 'bus';
    case 11:
    case 800: return 'trolleybus';
    default: return 'unknown';
  }
}

// info.stb.ro labels trolleybuses as `CABLE_CAR` (yes really). Map their
// transport_type strings into our canonical class names.
export function classifyInfoStbType(t: string | null | undefined): VehicleClass {
  switch ((t ?? '').toUpperCase()) {
    case 'TRAM':      return 'tram';
    case 'BUS':       return 'bus';
    case 'CABLE_CAR': return 'trolleybus';
    case 'SUBWAY':    return 'metro';
    case 'RAIL':      return 'rail';
    default:          return 'unknown';
  }
}

// Capabilities advertised on the wire. Derived purely from the
// class-level policy now that mo-bi serves as a transparent fallback
// for mode-B routes on both live vehicles and live ETAs. From the
// frontend's perspective the capability is the same whether the
// underlying source is info.stb (mode-A) or mo-bi (mode-B): show the
// layer either way and handle empty arrays gracefully.
export type Capabilities = {
  live_vehicles: boolean;
  live_eta: boolean;
  passenger_count: boolean;
  ac_tracking: boolean;
};

export function capabilitiesFor(cls: VehicleClass): Capabilities {
  const p = POLICY[cls];
  return {
    live_vehicles: p.liveVehicles === 'info_stb',
    live_eta: p.stopArrivals === 'info_stb',
    passenger_count: p.passengerCounts === 'mobi',
    ac_tracking: p.acTracking === 'enabled',
  };
}
