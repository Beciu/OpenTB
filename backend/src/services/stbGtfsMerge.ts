// STB's own GTFS, a one-time copy STB's IT gave us on 2026-12-07
// (data/stb-gtfs-2026-12-07.zip, also published in OpenTB-db). It uses
// info.stb's own line and stop ids, and its times, cut to the minute,
// are the timetables info.stb served that day: 44 of 44 random lines
// identical, where TPBI's feed matched none. So for every bus, tram and
// trolleybus line its trips replace TPBI's; the metro, and any line STB's
// copy doesn't have, stay TPBI's (STB's metro runs the same every day).
//
// The copy is never updated. A line whose timetable STB changed since
// (services/stbGtfs, the drift check) is left out here and keeps TPBI's
// trips; the timetable riders see stays info.stb's either way.
//
// Pure: no database, no files, so it can be checked on its own.

export type Csv = Array<Record<string, string>>;

type Stop = { stopId: string; stopName: string; stopDesc: string; stopLat: number | null; stopLon: number | null; locationType: string; parentStation: string; platformCode: string | null; levelId: string | null };
type Route = { routeId: string; routeShortName: string; routeType: string };
type Trip = { tripId: string; routeId: string; serviceId: string; shapeId: string | null; directionId: number | null; headsign: string | null; shortName: string | null };
type StopTime = { tripId: string; stopSequence: number; stopId: string; arrivalTime: string | null; departureTime: string | null; pickupType: number | null; dropOffType: number | null };
type Calendar = { serviceId: string; monday: boolean; tuesday: boolean; wednesday: boolean; thursday: boolean; friday: boolean; saturday: boolean; sunday: boolean; startDate: string | null; endDate: string | null };
type ShapePoint = { shapeId: string; seq: number; lat: number; lon: number };

export type Feed = { stops: Stop[]; routes: Route[]; trips: Trip[]; stopTimes: StopTime[]; calendar: Calendar[]; shapePoints: ShapePoint[] };
export type StbFiles = { routes: Csv; trips: Csv; stopTimes: Csv; calendar: Csv; shapes: Csv; stops: Csv };

// Bus, tram, trolleybus. Not the metro (1).
const SURFACE = new Set(['0', '3', '11']);
// STB's ids get a prefix so they never collide with TPBI's.
const P = 'stb:';

// The feed's route for each STB line: the same id (info.stb's, which TPBI
// also uses for the city lines), else the one route of the same name and
// type (the regional lines, PV1_403 in TPBI, 777 in STB's copy).
export function matchRoutes(feedRoutes: Route[], stbRoutes: Csv): Map<string, string> {
  const byId = new Map(feedRoutes.map((r) => [r.routeId, r]));
  const byName = new Map<string, Route[]>();
  for (const r of feedRoutes) {
    const k = `${r.routeShortName}|${r.routeType}`;
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  const out = new Map<string, string>();
  for (const s of stbRoutes) {
    if (!SURFACE.has(s.route_type)) continue;
    const same = byId.get(s.route_id);
    if (same && same.routeType === s.route_type) { out.set(s.route_id, same.routeId); continue; }
    const named = byName.get(`${s.route_short_name}|${s.route_type}`) ?? [];
    if (named.length === 1) out.set(s.route_id, named[0].routeId);
  }
  return out;
}

// Swaps the feed's trips for STB's on every matched surface line not in
// `skip` (feed route ids). Mutates `feed`. Returns the feed route ids
// that now run on STB's trips.
export function mergeStb(feed: Feed, stb: StbFiles, skip: Set<string>): string[] {
  const lineOf = new Map([...matchRoutes(feed.routes, stb.routes)].filter(([, to]) => !skip.has(to)));
  const taken = new Set(lineOf.values());

  const gone = new Set(feed.trips.filter((t) => taken.has(t.routeId)).map((t) => t.tripId));
  feed.trips = feed.trips.filter((t) => !gone.has(t.tripId));
  feed.stopTimes = feed.stopTimes.filter((s) => !gone.has(s.tripId));

  const trips = new Map<string, Trip>();
  for (const t of stb.trips) {
    const routeId = lineOf.get(t.route_id);
    if (!routeId || !t.trip_id) continue;
    trips.set(t.trip_id, {
      tripId: P + t.trip_id,
      routeId,
      serviceId: P + t.service_id,
      shapeId: t.shape_id ? P + t.shape_id : null,
      directionId: t.direction_id === '' || t.direction_id == null ? null : Number(t.direction_id),
      headsign: null,
      shortName: null,
    });
  }

  const stbStops = new Map(stb.stops.map((s) => [s.stop_id, s]));
  const known = new Set(feed.stops.map((s) => s.stopId));
  const last = new Map<string, { seq: number; stopId: string }>();
  for (const r of stb.stopTimes) {
    const trip = trips.get(r.trip_id);
    if (!trip) continue;
    const seq = parseInt(r.stop_sequence, 10);
    if (!Number.isFinite(seq) || !r.stop_id) continue;
    feed.stopTimes.push({
      tripId: trip.tripId, stopSequence: seq, stopId: r.stop_id,
      arrivalTime: r.arrival_time || null, departureTime: r.departure_time || null,
      pickupType: r.pickup_type ? Number(r.pickup_type) : null,
      dropOffType: r.drop_off_type ? Number(r.drop_off_type) : null,
    });
    const end = last.get(r.trip_id);
    if (!end || seq > end.seq) last.set(r.trip_id, { seq, stopId: r.stop_id });
    // A stop TPBI doesn't have (its regional platforms have other ids).
    const s = stbStops.get(r.stop_id);
    if (s && !known.has(r.stop_id)) {
      known.add(r.stop_id);
      feed.stops.push({
        stopId: r.stop_id, stopName: s.stop_name ?? '', stopDesc: s.stop_desc ?? '',
        stopLat: s.stop_lat ? parseFloat(s.stop_lat) : null, stopLon: s.stop_lon ? parseFloat(s.stop_lon) : null,
        locationType: '', parentStation: '', platformCode: null, levelId: null,
      });
    }
  }
  // STB's trips have no headsign: the name of the last stop, as info.stb shows it.
  for (const [id, t] of trips) {
    const end = last.get(id);
    t.headsign = end ? stbStops.get(end.stopId)?.stop_name ?? null : null;
    feed.trips.push(t);
  }

  const services = new Set([...trips.values()].map((t) => t.serviceId));
  for (const c of stb.calendar) {
    if (!services.has(P + c.service_id)) continue;
    feed.calendar.push({
      serviceId: P + c.service_id,
      monday: c.monday === '1', tuesday: c.tuesday === '1', wednesday: c.wednesday === '1',
      thursday: c.thursday === '1', friday: c.friday === '1', saturday: c.saturday === '1', sunday: c.sunday === '1',
      startDate: c.start_date || null, endDate: c.end_date || null,
    });
  }
  const shapes = new Set([...trips.values()].map((t) => t.shapeId));
  for (const r of stb.shapes) {
    const shapeId = P + r.shape_id;
    if (!shapes.has(shapeId)) continue;
    const p = { shapeId, seq: parseInt(r.shape_pt_sequence, 10), lat: parseFloat(r.shape_pt_lat), lon: parseFloat(r.shape_pt_lon) };
    if (Number.isFinite(p.seq) && Number.isFinite(p.lat) && Number.isFinite(p.lon)) feed.shapePoints.push(p);
  }
  return [...taken];
}

// How much of info.stb's timetable for a day (minutes after midnight,
// from its hour grid) STB's copy still has: the share of departures on
// both sides within a minute of each other. 1 = the same timetable.
// Departures as GTFS times ("25:10:30"), cut to the minute like info.stb.
export function sameTimetableShare(gridMinutes: number[], gtfsTimes: string[]): number {
  const a = [...gridMinutes].map((m) => m % 1440).sort((x, y) => x - y);
  const b = gtfsTimes
    .map((t) => /^(\d+):(\d{2})/.exec(t))
    .filter((m): m is RegExpExecArray => m != null)
    .map((m) => (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) % 1440)
    .sort((x, y) => x - y);
  if (a.length === 0 && b.length === 0) return 1;
  let i = 0, j = 0, same = 0;
  while (i < a.length && j < b.length) {
    if (Math.abs(a[i] - b[j]) <= 1) { same++; i++; j++; }
    else if (a[i] < b[j]) i++;
    else j++;
  }
  return same / Math.max(a.length, b.length);
}

const hourOf = (minute: number) => Math.floor((((minute % 1440) + 1440) % 1440) / 60);

// sameTimetableShare over only the hours info.stb's grid has. Since
// December 2026 info.stb often sends part of a day (05:00 to 12:59 and the
// last departure), which alone is not a changed timetable.
export function sameTimetableShareOnGridHours(gridMinutes: number[], gtfsTimes: string[]): number {
  const hours = new Set(gridMinutes.map(hourOf));
  return sameTimetableShare(gridMinutes, gtfsTimes.filter((t) => {
    const m = /^(\d+):(\d{2})/.exec(t);
    return m != null && hours.has(hourOf(parseInt(m[1], 10) * 60 + parseInt(m[2], 10)));
  }));
}

// The departures to add to a cut-off grid: the stand-in timetable's
// (GTFS, `t` unix seconds, `minute` local minutes after midnight) in the
// hours the grid lacks. Only when both agree on the hours the grid has;
// otherwise the stand-in is out of date and adds nothing.
export function fillGridGaps(gridMinutes: number[], stand: Array<{ t: number; minute: number }>): number[] {
  if (gridMinutes.length === 0) return [];
  const hours = new Set(gridMinutes.map(hourOf));
  const inGridHours = stand.filter((s) => hours.has(hourOf(s.minute)));
  const asTime = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  if (sameTimetableShare(gridMinutes, inGridHours.map((s) => asTime(s.minute))) < 0.9) return [];
  return stand.filter((s) => !hours.has(hourOf(s.minute))).map((s) => s.t).sort((a, b) => a - b);
}
