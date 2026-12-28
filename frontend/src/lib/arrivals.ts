// Which lines and which upcoming entries count as "service at this
// stop right now". Shared by the arrivals panel and the map, so the
// map never draws a vehicle (or its approach path) that the panel
// leaves out — the two used to disagree whenever info.stb returned a
// live vehicle with no ETA, which read as "no active service" beside
// a tram creeping toward the stop.

import type { ArrivalLine, StopArrivalsResponse, UpcomingEntry } from '../types';

// Only entries with an arrival time belong in an arrivals list: a live
// vehicle info.stb gives no ETA for (often one parked at a terminus)
// would otherwise push out a scheduled time that does have one.
export const hasEta = (u: UpcomingEntry) => u.arriving_time != null;

// A vehicle standing at this stop, the start of its line, waiting to leave.
// Further along the line (backend: up to 5 km) the departure's note is enough.
const AT_START_M = 300;
const waitsHere = (u: UpcomingEntry) => u.waiting === true && !hasEta(u) && (u.distance_m ?? 0) <= AT_START_M;

// What a line lists at a stop: the next `limit` times, and every vehicle
// waiting there. A waiting vehicle carries the time it is due to leave and
// stands in for that trip's timetable row, so no trip is listed twice.
export function shownVehicles(L: ArrivalLine, limit: number): UpcomingEntry[] {
  const waiting = L.vehicles_upcoming.filter(waitsHere).map((u) => (u.departing_unix == null ? u
    : { ...u, arriving_time: Math.max(0, u.departing_time ?? 0), arriving_unix: u.departing_unix }));
  const leaving = new Set(waiting.filter(hasEta).map((u) => u.fleet));
  const others = L.vehicles_upcoming.filter((u) => hasEta(u) && !(u.waiting_fleet && leaving.has(u.waiting_fleet)));
  // One with no known departure leaves after the ones that have it.
  const latest = Math.max(0, ...waiting.map((u) => u.arriving_time ?? 0));
  let times = 0;
  return [...waiting, ...others]
    .sort((a, b) => (a.arriving_time ?? latest) - (b.arriving_time ?? latest))
    .filter((u) => (hasEta(u) && times++ < limit) || u.waiting);
}

export const lineKey = (L: ArrivalLine) => `${L.id}|${L.direction}`;

// A line earns a card once it has something upcoming. Night lines used
// to carry an extra two-hour rule of their own; the look-ahead window in
// Settings now governs how far ahead anything may surface, night lines
// included, so there is nothing special-cased here.
export function showLine(L: ArrivalLine): boolean {
  return L.vehicles_upcoming.some((u) => hasEta(u) || u.departing_unix != null);
}

// The lines the stop panel shows, in the backend's order.
export function visibleLines(data: StopArrivalsResponse | null): ArrivalLine[] {
  if (!data) return [];
  return data.lines.filter(showLine);
}
