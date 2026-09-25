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

export const lineKey = (L: ArrivalLine) => `${L.id}|${L.direction}`;

// A line earns a card once it has something upcoming. Night lines used
// to carry an extra two-hour rule of their own; the look-ahead window in
// Settings now governs how far ahead anything may surface, night lines
// included, so there is nothing special-cased here.
export function showLine(L: ArrivalLine): boolean {
  return L.vehicles_upcoming.some(hasEta);
}

// The lines the stop panel shows, in the backend's order.
export function visibleLines(data: StopArrivalsResponse | null): ArrivalLine[] {
  if (!data) return [];
  return data.lines.filter(showLine);
}
