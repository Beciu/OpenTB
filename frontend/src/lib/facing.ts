// Which way a side-view vehicle sprite should face. Sprites are drawn
// heading right; `facesLeft` says when to mirror one.
//
// The answer comes from the route, not from tour/retour (a route's tour
// can run west as easily as east): from the vehicle's spot, look ahead
// along the polyline in its direction of travel and face toward where
// the route goes, east or west. On north–south stretches the sideways
// change is tiny, so the look-ahead widens — 300 m, 1 km, 3 km, then the
// terminus — until the route clearly leans one way. A route running dead
// straight north–south faces right going north and left going south.

import type { LatLon } from '../types';
import { projectOntoPolyline } from './polyline';

const LOOKAHEAD_M = [300, 1000, 3000, Infinity];
// Sideways movement must be at least this, and this share of the
// north–south movement, to count as heading east or west.
const MIN_DX_M = 25;
const MIN_DX_SHARE = 0.35;

export function offsetMetres(a: LatLon, b: LatLon): { dx: number; dy: number } {
  const cos = Math.cos((a[0] * Math.PI) / 180);
  return { dx: (b[1] - a[1]) * 111_320 * cos, dy: (b[0] - a[0]) * 110_540 };
}

// True when a move of (dx, dy) metres clearly heads east or west.
export function leansSideways({ dx, dy }: { dx: number; dy: number }): boolean {
  return Math.abs(dx) >= MIN_DX_M && Math.abs(dx) >= MIN_DX_SHARE * Math.abs(dy);
}

// The point `ahead` metres further along `shape`, starting from fraction
// `t` of segment `seg`. Stops at the end of the shape.
function pointAhead(shape: LatLon[], seg: number, t: number, ahead: number): LatLon {
  const a = shape[seg], b = shape[seg + 1];
  let p: LatLon = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  let left = ahead;
  for (let i = seg + 1; i < shape.length; i++) {
    const { dx, dy } = offsetMetres(p, shape[i]);
    const len = Math.hypot(dx, dy);
    if (len >= left) {
      const k = left / len;
      return [p[0] + (shape[i][0] - p[0]) * k, p[1] + (shape[i][1] - p[1]) * k];
    }
    left -= len;
    p = shape[i];
  }
  return p;
}

// `shape` is the route polyline for the direction the vehicle travels,
// ordered start → end. Null when there is no usable geometry.
export function facesLeft(pos: LatLon, shape: LatLon[] | null | undefined): boolean | null {
  if (!shape || shape.length < 2) return null;
  const proj = projectOntoPolyline(pos, shape);
  if (!proj) return null;
  let toEnd = { dx: 0, dy: 0 };
  for (const ahead of LOOKAHEAD_M) {
    toEnd = offsetMetres(proj.point, pointAhead(shape, proj.segmentIndex, proj.t, ahead));
    if (leansSideways(toEnd)) return toEnd.dx < 0;
  }
  if (Math.abs(toEnd.dx) >= MIN_DX_M) return toEnd.dx < 0;
  return toEnd.dy < 0;
}
