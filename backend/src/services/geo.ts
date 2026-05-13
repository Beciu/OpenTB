export type LatLon = readonly [number, number];

const R = 6_371_000;

function toRad(deg: number) {
  return (deg * Math.PI) / 180;
}

export function haversine(a: LatLon, b: LatLon): number {
  const [lat1, lon1] = a;
  const [lat2, lon2] = b;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

// Project `pt` onto the segment defined by [a, b] using equirectangular
// coordinates. Returns the projected point in [lat, lon].
export function projectOntoSegment(pt: LatLon, a: LatLon, b: LatLon): LatLon {
  // Use a local equirectangular projection centered on the segment midpoint
  // so the math stays planar; for the lengths we deal with (urban transit)
  // the error is well below 1 m.
  const lat0 = (a[0] + b[0]) / 2;
  const cos0 = Math.cos(toRad(lat0));

  const ax = a[1] * cos0;
  const ay = a[0];
  const bx = b[1] * cos0;
  const by = b[0];
  const px = pt[1] * cos0;
  const py = pt[0];

  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return a;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return [qy, qx / cos0];
}

// Compute distance along a route shape from a vehicle position to a station
// position. Returns null if the vehicle has already passed the station.
export function distanceAlongShape(
  vehicle: LatLon,
  station: LatLon,
  shape: readonly LatLon[],
  matchThresholdM = 500,
): number | 'past' | null {
  if (shape.length < 2) return null;

  // Cumulative segment lengths along the shape.
  const cumulative: number[] = [0];
  for (let i = 1; i < shape.length; i++) {
    cumulative.push(cumulative[i - 1] + haversine(shape[i - 1], shape[i]));
  }

  let vehicleIdx: number | null = null;
  let vehicleProj: LatLon | null = null;
  let minVehicleDist = Infinity;

  let stationIdx: number | null = null;
  let stationProj: LatLon | null = null;
  let minStationDist = Infinity;

  for (let i = 0; i < shape.length - 1; i++) {
    const segStart = shape[i];
    const segEnd = shape[i + 1];

    const vp = projectOntoSegment(vehicle, segStart, segEnd);
    const vd = haversine(vehicle, vp);
    if (vd < matchThresholdM && vd < minVehicleDist) {
      minVehicleDist = vd;
      vehicleProj = vp;
      vehicleIdx = i;
    }

    const sp = projectOntoSegment(station, segStart, segEnd);
    const sd = haversine(station, sp);
    if (sd < minStationDist) {
      minStationDist = sd;
      stationProj = sp;
      stationIdx = i;
    }
  }

  if (vehicleIdx === null || vehicleProj === null) return null;
  if (stationIdx === null || stationProj === null) return null;

  if (vehicleIdx < stationIdx) {
    let d = cumulative[stationIdx] - cumulative[vehicleIdx];
    d += haversine(shape[vehicleIdx], vehicleProj);
    d += haversine(shape[stationIdx], stationProj);
    return d;
  }
  if (vehicleIdx === stationIdx) return 0;
  return 'past';
}
