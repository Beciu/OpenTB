import { pgEnum, pgTable, text, integer, smallint, boolean, real, doublePrecision, bigint, timestamp, jsonb, index, primaryKey, uuid, bigserial } from 'drizzle-orm/pg-core';

// Tri-state classifier output: deviation `likely` / `unlikely` /
// `unknown`. Promoted to a Postgres enum so the DB itself rejects
// typos and the column is stored as a 4-byte oid instead of variable-
// length text. Adding a value here requires a migration; that's the
// intended trade-off — the value space is meant to be stable.
export const deviationStateEnum = pgEnum('deviation_state', [
  'likely',
  'unlikely',
  'unknown',
]);

/* ------------------------------ GTFS tables ------------------------------ */

// Top-level transit stops (and stations / entrances). location_type and
// parent_station mirror the GTFS columns verbatim so we don't lose info on
// import; the API filters when serving the frontend.
export const stops = pgTable(
  'stops',
  {
    stopId: text('stop_id').primaryKey(),
    stopName: text('stop_name').notNull().default(''),
    stopDesc: text('stop_desc').notNull().default(''),
    stopLat: doublePrecision('stop_lat'),
    stopLon: doublePrecision('stop_lon'),
    locationType: text('location_type').notNull().default(''),
    parentStation: text('parent_station').notNull().default(''),
    platformCode: text('platform_code'),
    levelId: text('level_id'),
  },
  (t) => [index('idx_stops_parent').on(t.parentStation)],
);

// `infoStbLineId` is the canonical mode discriminator. Non-null ⇒
// mode-A (info.stb is the upstream for this route's live + schedule
// data). Null ⇒ mode-B (no info.stb mapping; route is served from
// GTFS for static data, mo-bi for live vehicles where present).
//
// info.stb does split a small number of routes (notably metro M5)
// across multiple internal line ids. We model that as separate route
// rows at the route_id level (e.g. M5_RD and M5_VI) so each route_id
// maps to a single info.stb line id — simpler than carrying an array
// here, and matches the operational reality that the two M5 branches
// have different terminals + headsigns.
//
// `operator` is the upstream avl-logo slug (`stbsa` / `stvsa` / `stcm` /
// `metrorex` / `regioserv`) so the frontend can badge by operator and so
// downstream policy decisions can route by it without re-fetching /lines.
export const routes = pgTable('routes', {
  routeId: text('route_id').primaryKey(),
  routeShortName: text('route_short_name').notNull().default(''),
  routeLongName: text('route_long_name').notNull().default(''),
  routeColor: text('route_color').notNull().default(''),
  routeType: text('route_type').notNull().default(''),
  infoStbLineId: integer('info_stb_line_id'),
  operator: text('operator'),
  // Geometry comparator verdict. Set by the polyline comparator when an
  // info.stb polyline arrives whose hash differs from the last stored
  // one. `true` = polyline diverges from GTFS beyond threshold; `false`
  // = matches; `null` = comparator hasn't established a verdict yet
  // (cold start) OR the polyline is stale (see INFO_STB_POLYLINE_STALE_AFTER_MS).
  // Geometry is authoritative when non-null; otherwise the API falls
  // back to the alert-classifier state.
  isDeviated: boolean('is_deviated'),
  // Aggregated alert-classifier verdict for this route. Rewritten by
  // the alerts poller after every successful upstream pull (including
  // the empty-upstream short-circuit, so alerts age out cleanly when
  // the 90 s active window expires). Computed from each alert's own
  // `deviation_state` via `buildStateByLine` + alias-aware lookup, so
  // by the time it's read here the per-route collapse already happened.
  // Default `'unlikely'` matches the "no alerts = no deviation" rule.
  alertDeviationState: deviationStateEnum('alert_deviation_state').notNull().default('unlikely'),
});

// Cached info.stb per-direction polylines, pulled continuously by the
// background comparator. The comparator hash-compares each new pull
// against the previously stored polyline and only recomputes the
// route's `is_deviated` when the hash changes — most pulls are no-ops.
export const routePolyline = pgTable(
  'route_polyline',
  {
    routeId: text('route_id').notNull().references(() => routes.routeId, { onDelete: 'cascade' }),
    direction: smallint('direction').notNull(),
    polyline: jsonb('polyline').notNull(),
    polylineHash: text('polyline_hash').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.direction] })],
);

// Cached info.stb per-direction ordered stop lists. Shares an upstream
// call with routePolyline (`/lines/{lineId}/direction/{dir}` returns
// both), so the polyline comparator persists this in the same pass.
// Hash lets the writer skip no-op updates and lets future logic detect
// stop-list changes for deviation handling.
export const routeStops = pgTable(
  'route_stops',
  {
    routeId: text('route_id').notNull().references(() => routes.routeId, { onDelete: 'cascade' }),
    direction: smallint('direction').notNull(),
    stops: jsonb('stops').notNull(),
    stopsHash: text('stops_hash').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.direction] })],
);

// Per-(line, stop, direction) hour-grid timetable cached from info.stb's
// /lines/stop?stop_id=&selected_line_id=&direction= endpoint. info.stb's
// response is implicitly "today's operational schedule" (it takes no
// date) — we anchor freshness on `cached_at_date` (YYYYMMDD in
// Europe/Bucharest) and keep the last one of each day type.
//
// Read path (route handler): SELECT row, check cached_at_date == today.
// If fresh: serve. If stale or missing: trigger single-flight refresh,
// await it, return fresh row. See services/istbTimetableSync.ts.
//
// Write path: atomic UPSERT on the composite PK. Concurrent writers
// from the lazy-fill path and the background sync loop serialize at
// the row level; the inflight Promise map prevents duplicate fetches.
export const infoStbTimetableCache = pgTable(
  'info_stb_timetable_cache',
  {
    // info.stb internal line id (route.info_stb_line_id resolves to this)
    infoStbLineId: integer('info_stb_line_id').notNull(),
    // info.stb internal stop id (the `<n>` portion of an istb_<n> id).
    // Kept as text to admit the rare non-numeric form (none seen in
    // practice, but the endpoint accepts strings).
    infoStbStopId: text('info_stb_stop_id').notNull(),
    direction: smallint('direction').notNull(),
    // Local service day this row represents, encoded YYYYMMDD in
    // Europe/Bucharest. Treated as opaque text — no calendar arithmetic
    // is done against this column in SQL.
    cachedAtDate: text('cached_at_date').notNull(),
    // The kind of day it is the timetable of: 'weekday', 'saturday' or
    // 'sunday' (Sundays and public holidays, services/dayType). One row
    // per kind, each replaced on the next day of its kind.
    dayType: text('day_type').notNull(),
    // Decoded hour grid: { hours: [{ hour: 5, minutes: ['34','44'] }, ...] }
    payload: jsonb('payload').notNull(),
    refreshedAt: timestamp('refreshed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.infoStbLineId, t.infoStbStopId, t.direction, t.dayType] })],
);

// Polyline points for each shape. Composite PK so we never need to
// generate a synthetic id; queries always order by `seq`.
export const shapePoints = pgTable(
  'shape_points',
  {
    shapeId: text('shape_id').notNull(),
    seq: integer('seq').notNull(),
    lat: doublePrecision('lat').notNull(),
    lon: doublePrecision('lon').notNull(),
  },
  (t) => [primaryKey({ columns: [t.shapeId, t.seq] })],
);

export const trips = pgTable(
  'trips',
  {
    tripId: text('trip_id').primaryKey(),
    routeId: text('route_id').notNull(),
    serviceId: text('service_id').notNull(),
    shapeId: text('shape_id'),
    directionId: smallint('direction_id'),
    headsign: text('headsign'),
    shortName: text('short_name'),
  },
  (t) => [
    index('idx_trips_route').on(t.routeId),
    index('idx_trips_service').on(t.serviceId),
    index('idx_trips_shape').on(t.shapeId),
  ],
);

// Schedule rows. Times are stored as text in GTFS HH:MM:SS format because
// GTFS allows >24:00:00 for next-day services; lex sort matches chronological
// sort. ~1.34 M rows for Bucharest's feed.
export const stopTimes = pgTable(
  'stop_times',
  {
    tripId: text('trip_id').notNull(),
    stopSequence: integer('stop_sequence').notNull(),
    stopId: text('stop_id').notNull(),
    arrivalTime: text('arrival_time'),
    departureTime: text('departure_time'),
    pickupType: smallint('pickup_type'),
    dropOffType: smallint('drop_off_type'),
  },
  (t) => [
    primaryKey({ columns: [t.tripId, t.stopSequence] }),
    index('idx_stop_times_stop').on(t.stopId),
  ],
);

// Service-day calendar (which weekdays a service runs).
export const calendar = pgTable('calendar', {
  serviceId: text('service_id').primaryKey(),
  monday: boolean('monday').notNull().default(false),
  tuesday: boolean('tuesday').notNull().default(false),
  wednesday: boolean('wednesday').notNull().default(false),
  thursday: boolean('thursday').notNull().default(false),
  friday: boolean('friday').notNull().default(false),
  saturday: boolean('saturday').notNull().default(false),
  sunday: boolean('sunday').notNull().default(false),
  startDate: text('start_date'),
  endDate: text('end_date'),
});

// Service exceptions (holidays etc.). exceptionType: 1 = added, 2 = removed.
export const calendarDates = pgTable(
  'calendar_dates',
  {
    serviceId: text('service_id').notNull(),
    date: text('date').notNull(),
    exceptionType: smallint('exception_type').notNull(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.date] })],
);

// Derived from trips at GTFS load: maps a route to its tour/retour shape
// ids. Solves the "PV1_*" / regional route problem where shape_ids don't
// follow the legacy NexTB `${routeId}0/1` convention.
export const routeShapeDirections = pgTable(
  'route_shape_directions',
  {
    routeId: text('route_id').notNull(),
    directionId: smallint('direction_id').notNull(),
    shapeId: text('shape_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.routeId, t.directionId] })],
);

/* ------------------------------ Fleet tables ------------------------------ */

// Per-fleet-# vehicle table, seeded from data/vehicles.csv. Currently
// holds 506 trams (translated from the curated tramvaie.csv) but the
// schema accepts any class via transport_type, so
// future per-id buses or trolleybuses (e.g. a forum-curated bus list)
// can land here too. lookupVehicle() reads transport_type from the row
// and falls through to vehicle_ranges only when no exact match exists.
export const vehicleModels = pgTable('vehicle_models', {
  fleetNo: text('fleet_no').primaryKey(),
  transportType: text('transport_type').notNull().default('tram'),
  model: text('model').notNull(),
  subModel: text('sub_model'),
  // Model before a rebuild (e.g. V3A-93 for a tram rebuilt to V3A-93 PPC).
  originalModel: text('original_model'),
  registration: text('registration'),
  yearBuilt: integer('year_built'),
  depot: text('depot'),
  // Rebuilds, repaints, depot transfers.
  history: text('history'),
  notes: text('notes'),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
});

// ID-range fleet table for buses + trolleybuses, seeded from data/parc.csv.
// Trams use vehicle_models (per-vehicle); these vehicles only have batch-
// level provenance so we model them as ranges. lookupVehicle() falls back
// here when no exact fleet_no match is found in vehicle_models.
export const vehicleRanges = pgTable(
  'vehicle_ranges',
  {
    minFleet: integer('min_fleet').notNull(),
    maxFleet: integer('max_fleet').notNull(),
    model: text('model').notNull(),
    transportType: text('transport_type').notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.minFleet, t.maxFleet] })],
);

// Per-model attributes seeded from data/modele.csv. Joined by `model` from
// either vehicle_models or vehicle_ranges. has_ac=false replaces the old
// hardcoded NO_AC_TYPES set; new attributes can be added here without
// changing the schema.
export const modelAttributes = pgTable('model_attributes', {
  model: text('model').primaryKey(),
  hasAc: boolean('has_ac').notNull().default(true),
  notes: text('notes'),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
});

// Tracks the hash of every external input that we hash-gate on. Each row
// gets its own column so individual seeds can short-circuit independently.
// The GTFS zip hash lives here too so the container doesn't need a disk
// volume — we download to memory, hash, and skip parse+DB-write when it
// matches what we last applied. Single-row table (id = 1).
export const seedMeta = pgTable('seed_meta', {
  id: integer('id').primaryKey(),
  vehicleModelsCsvSha256: text('vehicle_models_csv_sha256'),
  vehicleRangesCsvSha256: text('vehicle_ranges_csv_sha256'),
  modelAttributesCsvSha256: text('model_attributes_csv_sha256'),
  gtfsZipSha256: text('gtfs_zip_sha256'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* --------------------------- Operator-managed --------------------------- */

// Current AC (or heating) verdict per vehicle, worked out from
// ac_report_events by services/acVotes (a recent, time-weighted majority).
// One row per vehicle and kind with a verdict; reported_at is the newest
// report behind it. kind: 'ac' or 'heat' (migration 0012).
export const acReports = pgTable(
  'ac_reports',
  {
    vehicleId: text('vehicle_id').notNull(),
    kind: text('kind').notNull().default('ac'),
    status: text('status').notNull(), // 'functional' | 'broken'
    reportedAt: timestamp('reported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.vehicleId, t.kind] })],
);

// Every community AC report, kept individually so the verdict can be a
// majority instead of "latest wins". `id` and `origin` (the server_id of
// the OpenTB server the report was made on) make reports safe to share
// between servers later; `reporter` is a salted hash of the reporter's
// IP, local only, so one person counts once per vehicle.
export const acReportEvents = pgTable(
  'ac_report_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    vehicleId: text('vehicle_id').notNull(),
    kind: text('kind').notNull().default('ac'), // 'ac' | 'heat'
    status: text('status').notNull(), // 'functional' | 'broken'
    reportedAt: timestamp('reported_at', { withTimezone: true }).notNull().defaultNow(),
    origin: text('origin').notNull(),
    reporter: text('reporter'),
  },
  (t) => [
    index('ac_report_events_vehicle_idx').on(t.vehicleId, t.reportedAt),
    index('ac_report_events_reported_idx').on(t.reportedAt),
  ],
);

// The latest AC summary from each OpenTB server seen over Nostr
// (services/acSync): `pubkey` is that server's Nostr key, `created_at` the
// summary's own time (unix s), `totals` its per-vehicle votes as
// { fleet: [score, people, newest unix s] }, `first_seen_at` when this
// server first heard from it (services/syncPolicy's waiting period).
// One per server and kind ('ac' or 'heat').
export const acRemoteSummaries = pgTable('ac_remote_summaries', {
  pubkey: text('pubkey').notNull(),
  kind: text('kind').notNull().default('ac'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  totals: jsonb('totals').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.pubkey, t.kind] })]);

// Small per-server values made once by migration 0004: server_id (this
// server's identity in shared AC reports) and reporter_salt.
export const serverMeta = pgTable('server_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/* ------------------------------- STB alerts ------------------------------- */

// Persisted STB notifications. The poller upserts every 60 s and bumps
// `lastSeenAt` so we can tell active alerts from stale ones at query time.
export const alerts = pgTable(
  'alerts',
  {
    id: integer('id').primaryKey(),
    title: text('title'),
    message: text('message'),
    lines: jsonb('lines'),
    createdAt: bigint('created_at', { mode: 'number' }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    // Output of alertClassifier.classifyAlert(title, message) cached at
    // upsert time. Re-set on every poll so reclassifications take effect
    // when the classifier's rules change.
    deviationState: deviationStateEnum('deviation_state').notNull().default('unknown'),
    // When the push notifier (services/pushNotify) handled this alert:
    // set once, so each alert is announced at most once.
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (t) => [index('idx_alerts_last_seen').on(t.lastSeenAt)],
);

/* ---------------------------- Push subscriptions -------------------------- */

// One row per browser that turned on favourite-stop notifications. No
// account, no location: the push address the browser's push service
// gave it, the keys to encrypt for it, and which stops it follows with
// what (prefs, see services/pushNotify). Removed when the browser turns
// notifications off or the push service reports it gone.
// Notifications waiting for an Android app to collect them (its endpoint
// is "opentb-app:<uuid>": it has no browser push service to deliver to).
export const pushInbox = pgTable('push_inbox', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  endpoint: text('endpoint').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  prefs: jsonb('prefs').notNull(),
  lang: text('lang').notNull().default('ro'),
  // The device it is on (migration 0011); null until it is saved again.
  deviceId: text('device_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Every stop of info.stb's lines, from its per-line stop lists: the map's
// bus, tram and trolleybus stops (services/stopCatalog). Rebuilt after
// every sweep.
export const infoStbStops = pgTable('info_stb_stops', {
  stopId: text('stop_id').primaryKey(),
  stopName: text('stop_name').notNull(),
  stopDesc: text('stop_desc').notNull(),
  stopLat: doublePrecision('stop_lat').notNull(),
  stopLon: doublePrecision('stop_lon').notNull(),
});

// GTFS stop ids the map no longer shows → the info.stb stop at the same
// place, for what was saved under the old id.
export const stopMoves = pgTable('stop_moves', {
  gtfsStopId: text('gtfs_stop_id').primaryKey(),
  infoStbStopId: text('info_stb_stop_id').notNull(),
  distanceM: real('distance_m').notNull(),
});
