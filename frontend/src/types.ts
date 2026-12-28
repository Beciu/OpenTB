// Wire types — kept in sync with the backend's REST surface.
// The shapes here must mirror what /api/* actually returns; if a backend
// response shape changes, this file is the single seam to update.

export type VehicleClass = 'tram' | 'trolleybus' | 'bus' | 'metro' | 'rail' | 'unknown';

// AC verdict for one vehicle. See backend `vehicles.ts` for the
// full decision tree.
//   equipped             → model has AC, no user report; presumed working
//   reported_functional  → user confirmed AC works on this specific vehicle
//   reported_broken      → user reported AC broken on this specific vehicle
//   not_equipped         → model spec: no AC at all
//   unknown              → model unrecognised / out of policy
export type AcStatus =
  | 'equipped'
  | 'reported_functional'
  | 'reported_broken'
  | 'not_equipped'
  | 'unknown';

// Generic equipment presence (no user-report flow). Used by features
// like passenger-count sensor and wheelchair access where the
// surface is just "vehicle has it / doesn't / we don't know."
export type EquipmentStatus = 'equipped' | 'not_equipped' | 'unknown';

// Per-line capability flags. Tells the UI what's even possible for this
// route's class — e.g. metros never have live vehicles, so live_vehicles
// is always false. Independent of whether *this particular* response
// actually carried live data; for that, look at `is_live`.
export type Capabilities = {
  live_vehicles: boolean;
  live_eta: boolean;
  passenger_count: boolean;
  ac_tracking: boolean;
};

/* ---------- Stops ---------- */

export type Stop = {
  stop_id: string;
  stop_name: string;
  stop_desc?: string;
  stop_lat: number;
  stop_lon: number;
  location_type?: string;
  parent_station?: string;
  platform_code?: string | null;
  level_id?: string | null;
  // Vehicle classes the stop is served by. Backend derives this from
  // stop_times → trips → routes; parent stations inherit from their
  // platform children. Used by the map's vehicle-type filter.
  // Optional for endpoints that don't surface it (e.g. inline stops on
  // a route response) — treat absence as "unknown, show always".
  classes?: VehicleClass[];
  // True when every bus calling here is a regional line (the purple 4xx
  // lines); absent otherwise. The map draws those stops purple.
  regional_bus_only?: boolean;
  // Metro lines calling here, sorted ("M1", "M3"); metro stops only.
  metro_lines?: string[];
};

/* ---------- Routes ---------- */

// Combined deviation verdict for a route, derived server-side from the
// geometry comparator (authoritative when available) and the alert
// classifier (fallback when geometry is unknown or stale).
//
//   - `confirmed_deviated` — geometry shows info.stb's polyline diverges
//     from GTFS beyond threshold. High confidence.
//   - `likely_deviated`    — geometry verdict unavailable, but the alert
//     classifier says a deviation alert is active.
//   - `confirmed_normal`   — geometry shows polyline matches GTFS.
//   - `likely_normal`      — geometry unavailable; alerts suggest the
//     line is operating normally (or no alerts at all).
//   - `unknown`            — neither signal can decide.
export type DeviationStatus =
  | 'confirmed_deviated'
  | 'likely_deviated'
  | 'confirmed_normal'
  | 'likely_normal'
  | 'unknown';

export type Route = {
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_color: string;
  route_type: string;
  class: VehicleClass;
  operator: string | null;
  // Additional names STB alerts might use when referring to this route.
  // Empty for non-split routes; populated for split branches (e.g.
  // M5 → Râul Doamnei carries `["M5"]` so its detail page surfaces alerts
  // tagged simply "M5").
  alert_aliases: string[];
  capabilities: Capabilities;
  deviation_status: DeviationStatus;
  // Set on the branches of a split line (M5): riders see them as one
  // line. On the whole line (/routes/M5) it lists the branches.
  group?: RouteGroup | null;
};

export type RouteGroup = {
  id: string;
  name: string;
  // The end every branch shares, and the direction_id running to it.
  hub: string;
  hub_direction: 0 | 1;
  // On a branch: its other end.
  terminus?: string;
  // On the whole line: its branches.
  members?: Array<{ route_id: string; terminus: string }>;
};

/* ---------- AC report lists (AC tab counters) ---------- */

export type AcReportListItem = {
  reported_at: string;
  vehicle: string;
  status: AcReportStatus;
  // The device name it was sent under; null before device names existed.
  device: string | null;
  class: VehicleClass | string;
  model: string | null;
  // Admins only, on the server's list: the report, its device, and that
  // device's reporting block (until null = for good).
  id?: string;
  device_id?: string | null;
  block?: { until: string | null } | null;
};

export type AcReportList ={ total: number; reports: AcReportListItem[] };

/* ---------- Stop arrivals ---------- */

export type UpcomingEntry = {
  // Seconds until arrival. Null when there's no upstream-provided ETA
  // for this entry — happens for every live vehicle past the closest
  // one, since info.stb gives one arriving_time per line, not per
  // vehicle. We do not fabricate ETAs.
  arriving_time: number | null;
  // The same moment as unix seconds (null whenever arriving_time is).
  arriving_unix?: number | null;
  // True ⇔ entry came from live AVL data. False ⇔ from schedule.
  is_live: boolean;
  // Live entries: the vehicle is step-free (low floor or ramp), as
  // info.stb has told it for this fleet number; absent while not known.
  step_free?: boolean;
  // Live entries: registration plate from mo-bi when it matched the
  // vehicle, and how far it still travels to the stop along the route.
  plate?: string;
  distance_m?: number;
  // Live entries: 'info_stb' = info.stb's own ETA for this vehicle;
  // 'estimate' = OpenTB's, for a vehicle info.stb gave no ETA for.
  eta_source?: 'info_stb' | 'estimate';
  // Diagnostic: OpenTB's estimate before this poll's info.stb ETAs.
  eta_model?: number;
  // Live entries carry per-vehicle metadata; schedule entries don't.
  fleet?: string;
  model?: string;
  passenger_sensor?: EquipmentStatus;
  on_board?: number | null;
  ac?: AcStatus;
  // Schedule entries: fleet number of the vehicle waiting at the start of
  // the route to make this trip. When it leaves is not known.
  waiting_fleet?: string;
  // Live entries with no time: the vehicle stands at the start of the
  // route, waiting out its layover. The map draws it where it stands.
  waiting?: true;
  // Waiting entries at the stop the line starts from: the timetable's time
  // for the trip this vehicle makes, and seconds to it (below 0 when late).
  departing_time?: number;
  departing_unix?: number;
  // Live entries: a vehicle finishing the other direction, due here once it
  // turns round (OpenTB's estimate, the soonest it can come).
  returning?: true;
  // Schedule entries: no vehicle on the live lists can make this time.
  unseen?: true;
  // Vehicle position — present only on live entries when the caller
  // passed `with_positions=true` to /arrivals. Used by the map overlay
  // to render approaching vehicles; the side panel ignores them.
  lat?: number;
  lon?: number;
};

export type ArrivalLine = {
  // GTFS route_id. Stays opaque to the UI — only used to navigate to
  // /api/routes/{id}. Lines info.stb publishes that don't map to a
  // known route_id are dropped server-side, so this is always set.
  id: string;
  name: string;
  class: VehicleClass;
  color: string;
  direction: number | null;
  direction_name: string | null;
  has_disability: boolean | null;
  operator: string | null;
  capabilities: Capabilities;
  // The split line this route belongs to (M5), else null.
  group?: RouteGroup | null;
  // Up to ~12 upcoming arrivals — live first (sorted by ETA ascending),
  // then schedule entries for what comes after the latest live one. The
  // UI takes a user-configurable slice (default 4).
  vehicles_upcoming: UpcomingEntry[];
};

export type StopArrivalsSource = 'live' | 'schedule' | 'both';

export type StopArrivalsResponse = {
  stop: Pick<Stop, 'stop_id' | 'stop_name' | 'stop_desc' | 'stop_lat' | 'stop_lon'>;
  source: StopArrivalsSource;
  // The live source (info.stb) gave nothing for this stop; its lines
  // show the backup instead (BackupNotice).
  primary_down?: { source: 'info_stb'; backup: 'timetable' } | null;
  lines: ArrivalLine[];
};

/* ---------- Live vehicles per route ---------- */

export type RouteVehicle = {
  // Stable per-vehicle id. For info.stb-sourced vehicles (mode-A) this
  // is info.stb's opaque internal id; for mo-bi-sourced vehicles
  // (mode-B) it's the fleet number (th_id). Different namespaces, but
  // both are stable across polls — usable as a render key.
  id: number;
  fleet: string;
  lat: number;
  lon: number;
  direction: 0 | 1;
  // Resolved per our DB CSVs ("V3A-93", "M-Benz Citaro EURO 4", "Unknown").
  model: string;
  class: VehicleClass;
  // Whether the vehicle's class carries the mo-bi passenger sensor.
  // Use this to disambiguate `on_board === null`:
  //   equipped + on_board=N    → live reading is N
  //   equipped + on_board=null → sensor present, no current data
  //   not_equipped             → no sensor at all
  //   unknown                  → can't tell (unknown model)
  passenger_sensor: EquipmentStatus;
  on_board: number | null;
  ac: AcStatus;
  plate?: string;
  // Step-free (low floor or ramp), as info.stb has told it for this
  // fleet number; absent while not known. Also on mo-bi's vehicles.
  step_free?: boolean;
};

// `vehicles: null` ⇔ the route's class doesn't support live vehicles
// (metro/rail/unknown). For surface classes the array may be empty
// (nothing in motion right now or upstream miss) but is never null.
// `source` discloses which upstream produced the list:
//   - 'info_stb' — mode-A (info.stb-mapped routes)
//   - 'mobi'     — mode-B fallback (info.stb doesn't carry this route)
//   - null       — same case as vehicles: null
export type RouteVehiclesResponse = {
  route: Route;
  source: 'info_stb' | 'mobi' | null;
  vehicles: RouteVehicle[] | null;
  // `stale`: info.stb isn't answering, the vehicles are the last it sent
  // (as of `live_as_of`, null when a direction has none); `unavailable`:
  // none lately, the empty list doesn't mean none are running; `backup`:
  // info.stb isn't sending them, these are mo-bi's (source 'mobi'), live.
  live?: 'ok' | 'stale' | 'unavailable' | 'backup';
  live_as_of?: string | null;
};

/* ---------- Route shape + stops ---------- */

export type LatLon = [number, number];

export type RouteShapeResponse = {
  tour: LatLon[];
  retour: LatLon[];
  source: 'gtfs' | 'info_stb';
  // True when the backend served stale/empty info.stb polyline data
  // because the upstream is sick. tour/retour may be empty in this
  // case; render the map without a route line. Absent on GTFS-sourced
  // responses (GTFS is in-process and never degrades this way).
  degraded?: boolean;
  deviation_status: DeviationStatus;
};

export type RouteStopsResponse =
  | { source: 'gtfs' | 'info_stb'; stops: Stop[] }                     // ?dir=0|1
  | { source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] };     // no dir

/* ---------- Alerts ---------- */

export type AlertLine = { name: string; color: string };
export type Alert = {
  id: number;
  title?: string;
  message?: string;
  created_at?: number;
  lines?: AlertLine[];
  // OpenTB's reading of the text: a disruption, back to normal, or
  // anything else (route changes for events, new lines).
  deviation_state?: 'likely' | 'unlikely' | 'unknown';
};
// A line's incident: the newest disruption still going on, else the one
// that ended last (backend alertClassifier.lineIncidents).
export type LineIncident = {
  alert_id: number;
  // The "back to normal" alert; null while it is ongoing.
  resolution_id: number | null;
  // Epoch ms it ended (the time that alert names); null while ongoing.
  resolved_at: number | null;
};
export type AlertsResponse = {
  notifications?: Alert[];
  // By line name.
  line_incidents?: Record<string, LineIncident>;
  // When STB last sent any alert, set only once its feed has been empty
  // for hours (it has stopped, rather than nothing being wrong).
  feed_quiet_since?: string | null;
};

/* ---------- AC reports ---------- */

export type AcReportStatus = 'functional' | 'broken';

export type AcReportsResponse = {
  functional: string[];
  broken: string[];
};


/* ---------- Ticket offices ---------- */

// "HH:MM-HH:MM" ("00:00-24:00" = non-stop); null = closed that day.
export type OpeningHours = string | null;

export type TicketOffice = {
  id: string;
  name: string;
  // 'machine' = ticket vending machine ("TVM …"); 'office' = staffed.
  kind: 'office' | 'machine';
  address: string | null;
  lat: number;
  lon: number;
  // Null when the backend got no opening hours for this office.
  hours: { weekday: OpeningHours; saturday: OpeningHours; sunday: OpeningHours } | null;
  has_disability: boolean;
};

export type TicketOfficesResponse = {
  ticket_offices: TicketOffice[];
};

export type WeatherHour = {
  // Local Bucharest time, "YYYY-MM-DDTHH:00".
  time: string;
  temp_c: number;
  // WMO weather interpretation code.
  weather_code: number;
  is_day: boolean;
};

export type WeatherResponse = {
  location: string;
  source: string;
  updated_at: string;
  hours: WeatherHour[];
};
