// Which of a stop's live vehicles the map draws. Kept apart from the
// Leaflet layer so it can be tested without a browser.

import type { ApproachingVehicle } from '../components/ApproachingVehiclesLayer';
import { MODE_COLOR, lineModeColor } from '../components/mapConfig';
import { hasEta } from './arrivals';
import type { ArrivalLine } from '../types';

// The live vehicles of a stop's lines that the map draws: the first
// `perLine` of each line with a position and a time, and every one
// standing at the start of the route (no time, but it is there).
export function approachingFor(lines: ArrivalLine[], perLine: number): ApproachingVehicle[] {
  const out: ApproachingVehicle[] = [];
  for (const line of lines) {
    // direction=0 (tour) is the default for unspecified; drives the
    // marker flip on retour and which polyline half to project on.
    const dir: 0 | 1 = line.direction === 1 ? 1 : 0;
    const lineColor = lineModeColor(line.class, line.color)
      ?? (/^#?[0-9a-f]{6}$/i.test(line.color) ? `#${line.color.replace('#', '')}` : MODE_COLOR.bus);
    let taken = 0;
    for (const e of line.vehicles_upcoming) {
      if (!e.is_live || e.lat == null || e.lon == null || !e.fleet) continue;
      if (!e.waiting) {
        if (!hasEta(e) || taken >= perLine) continue;
        taken++;
      }
      out.push({
        fleet: e.fleet,
        lat: e.lat,
        lon: e.lon,
        route_id: String(line.id),
        route_name: line.name,
        line_color: lineColor,
        class: line.class,
        model: e.model || '',
        // A returning vehicle faces and is drawn along the direction it's in.
        direction: e.returning ? (dir === 1 ? 0 : 1) : dir,
        ...(e.returning ? { returning: true as const } : {}),
        passenger_sensor: e.passenger_sensor,
        on_board: e.on_board,
        plate: e.plate,
        ac: e.ac,
        arrival: { arriving_time: e.arriving_time, arriving_unix: e.arriving_unix ?? null, distance_m: e.distance_m ?? null, eta_source: e.eta_source, returning: e.returning === true, waiting: e.waiting === true, departing_unix: e.departing_unix },
        step_free: e.step_free,
      });
    }
  }
  return out;
}
