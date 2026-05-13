// Polyline geometry — projection of a point onto a polyline, and
// slicing a polyline between two such projections. Used by the
// catalog map to draw the "approach corridor" from each tracked
// vehicle back to the stop the user clicked.
//
// All math is in equirectangular projection (lat scaled by cos(lat0))
// rather than great-circle. Within Bucharest's bbox (~30 km tall) the
// distortion is well under a metre, far below the spacing between
// adjacent polyline vertices, so the resulting projections are
// indistinguishable from ones computed with full haversine — but a
// few orders of magnitude cheaper.

import type { LatLon } from '../types';

export type PolylineProjection = {
  // Index of the polyline segment that owns the projected foot
  // (the segment between polyline[segmentIndex] and polyline[segmentIndex+1]).
  segmentIndex: number;
  // 0..1 position along that segment.
  t: number;
  // Cumulative arc length from polyline[0] to the projected foot,
  // in the same equirectangular units used internally. Comparable
  // across projections on the SAME polyline; not a distance in metres.
  arcLength: number;
  // The projected point's coordinates, ready to drop into a Polyline.
  point: LatLon;
};

// Project `point` onto `polyline` and return the nearest foot. Returns
// null if the polyline is degenerate (<2 vertices). For each segment
// we compute the perpendicular foot, clamp to the segment endpoints,
// and pick the foot with the minimum squared distance to `point`.
export function projectOntoPolyline(point: LatLon, polyline: LatLon[]): PolylineProjection | null {
  if (polyline.length < 2) return null;
  // Reference latitude for the equirectangular scale factor. Picking
  // the polyline's first vertex is fine — Bucharest's lat range is
  // narrow enough that cos varies by <0.1% across the city.
  const latScale = Math.cos((polyline[0][0] * Math.PI) / 180);
  const toXY = (p: LatLon): [number, number] => [p[1] * latScale, p[0]];

  const [px, py] = toXY(point);

  let best = {
    segmentIndex: 0,
    t: 0,
    distSq: Infinity,
    footX: 0,
    footY: 0,
  };
  // Per-segment arc length cache so we don't recompute when summing
  // up to the chosen segment.
  const segLen: number[] = new Array(polyline.length - 1);

  for (let i = 0; i < polyline.length - 1; i++) {
    const [ax, ay] = toXY(polyline[i]);
    const [bx, by] = toXY(polyline[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    segLen[i] = Math.sqrt(lenSq);
    if (lenSq === 0) continue;
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const footX = ax + t * dx;
    const footY = ay + t * dy;
    const ddx = px - footX;
    const ddy = py - footY;
    const dsq = ddx * ddx + ddy * ddy;
    if (dsq < best.distSq) {
      best = { segmentIndex: i, t, distSq: dsq, footX, footY };
    }
  }

  let arcLength = 0;
  for (let i = 0; i < best.segmentIndex; i++) arcLength += segLen[i];
  arcLength += best.t * segLen[best.segmentIndex];

  // Convert the foot back to lat/lon. footY is already a latitude (we
  // only scaled longitude to make distances locally Euclidean).
  const point2: LatLon = [best.footY, best.footX / latScale];
  return { segmentIndex: best.segmentIndex, t: best.t, arcLength, point: point2 };
}

// Return the polyline segment between two projections on the same
// polyline, oriented from `from` → `to`. If `from.arcLength` is
// greater than `to.arcLength` the slice is reversed so the returned
// array always reads `from` first.
//
// The result includes the projected feet at both ends plus every
// intermediate polyline vertex strictly between them — i.e. a
// drawable LatLon[] suitable for an L.polyline.
export function slicePolyline(
  polyline: LatLon[],
  from: PolylineProjection,
  to: PolylineProjection,
): LatLon[] {
  if (polyline.length < 2) return [];
  // Normalise so `lo` comes before `hi` along the polyline. We'll
  // reverse at the end if the caller wanted them swapped.
  const swap = from.arcLength > to.arcLength;
  const lo = swap ? to : from;
  const hi = swap ? from : to;

  const out: LatLon[] = [lo.point];
  // Vertices strictly between lo's foot and hi's foot. lo sits on
  // segment loIdx (between vertex loIdx and loIdx+1); the first
  // intermediate vertex is loIdx+1 unless that's also where hi lies.
  for (let i = lo.segmentIndex + 1; i <= hi.segmentIndex; i++) {
    out.push(polyline[i]);
  }
  out.push(hi.point);

  return swap ? out.reverse() : out;
}
