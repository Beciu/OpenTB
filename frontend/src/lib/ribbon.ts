// Approach paths that run along the same street are laid side by side,
// like lines on a transit map: each keeps its colour as one stripe of a
// shared ribbon, instead of the last one drawn hiding the others. Paths
// of the same colour (two bus lines) share a stripe.
//
// Works in local metres. Each path is resampled every STEP_M; a point is
// shared with another path when that path passes within SHARE_M of it
// along the same street (heading within MAX_ANGLE, either way). Shared
// points are pulled onto the line of the lowest-index path there, so the
// stripes sit on one centreline rather than on each GTFS shape's slightly
// different geometry, and get a slot among the distinct colours there, in
// `order`. Slots and the pull ease in and out over a few points, so the
// stripes part and rejoin smoothly. The map turns slots into pixel
// offsets at every zoom (StopApproachPolylines).

import type { LatLon } from '../types';

export type RibbonInput = { path: LatLon[]; color: string; order: number };

export type RibbonLaid = {
  color: string;
  points: LatLon[];
  // Per point: unit sideways direction [east, north] and how many stripe
  // widths to shift along it (0 where the path runs alone).
  normals: [number, number][];
  slots: number[];
};

const STEP_M = 8;
const SHARE_M = 14;
const MAX_ANGLE_DEG = 40;
const EASE_POINTS = 3;
const CELL_M = 40;

type XY = [number, number];

export function layRibbons(inputs: RibbonInput[]): RibbonLaid[] {
  const usable = inputs.filter((p) => p.path.length >= 2);
  if (usable.length === 0) return [];

  let latSum = 0, n = 0;
  for (const p of usable) for (const q of p.path) { latSum += q[0]; n++; }
  const kx = 111_320 * Math.cos(((latSum / n) * Math.PI) / 180);
  const ky = 110_540;
  const toXY = (p: LatLon): XY => [p[1] * kx, p[0] * ky];
  const toLatLon = (p: XY): LatLon => [p[1] / ky, p[0] / kx];

  const paths = usable.map((p) => resample(p.path.map(toXY)));
  const tangents = paths.map(tangentsOf);

  // Every segment of every path, bucketed by the grid cells it can reach.
  const grid = new Map<number, number[]>();
  const key = (cx: number, cy: number) => cx * 1_000_003 + cy;
  paths.forEach((pts, j) => {
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      const x0 = Math.floor((Math.min(ax, bx) - SHARE_M) / CELL_M), x1 = Math.floor((Math.max(ax, bx) + SHARE_M) / CELL_M);
      const y0 = Math.floor((Math.min(ay, by) - SHARE_M) / CELL_M), y1 = Math.floor((Math.max(ay, by) + SHARE_M) / CELL_M);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          let list = grid.get(key(cx, cy));
          if (!list) grid.set(key(cx, cy), (list = []));
          list.push(j, k);
        }
      }
    }
  });

  const orderOf = new Map<string, number>();
  for (const p of usable) orderOf.set(p.color, Math.min(orderOf.get(p.color) ?? Infinity, p.order));
  const minCos = Math.cos((MAX_ANGLE_DEG * Math.PI) / 180);

  return paths.map((pts, i) => {
    const own = usable[i].color;
    const pull: number[] = [];
    const slot: number[] = [];
    const feet: XY[] = [];
    const normal: XY[] = [];
    for (let m = 0; m < pts.length; m++) {
      const p = pts[m];
      const t = tangents[i][m];
      const ownN: XY = [-t[1], t[0]];
      // Nearest foot on each other path along the same street.
      const near = new Map<number, { foot: XY; d: number; n: XY }>();
      const list = grid.get(key(Math.floor(p[0] / CELL_M), Math.floor(p[1] / CELL_M))) ?? [];
      for (let e = 0; e < list.length; e += 2) {
        const j = list[e], k = list[e + 1];
        if (j === i) continue;
        const a = paths[j][k], b = paths[j][k + 1];
        const tj = tangents[j][k];
        if (Math.abs(t[0] * tj[0] + t[1] * tj[1]) < minCos) continue;
        const foot = closestOnSegment(p, a, b);
        const d = Math.hypot(foot[0] - p[0], foot[1] - p[1]);
        if (d > SHARE_M) continue;
        const prev = near.get(j);
        if (!prev || d < prev.d) near.set(j, { foot, d, n: [-tj[1], tj[0]] });
      }
      const colors = [own];
      for (const j of near.keys()) if (!colors.includes(usable[j].color)) colors.push(usable[j].color);
      if (colors.length === 1) {
        pull.push(0); slot.push(0); feet.push(p); normal.push(ownN);
        continue;
      }
      colors.sort((a, b) => (orderOf.get(a) ?? 0) - (orderOf.get(b) ?? 0) || (a < b ? -1 : a > b ? 1 : 0));
      const ref = Math.min(i, ...near.keys());
      const refN = ref === i ? ownN : near.get(ref)!.n;
      let s = colors.indexOf(own) - (colors.length - 1) / 2;
      let nn = refN;
      // Keep the normal on this path's own left so it eases smoothly;
      // flip the slot with it so the stripe stays on the same side.
      if (refN[0] * ownN[0] + refN[1] * ownN[1] < 0) { nn = [-refN[0], -refN[1]]; s = -s; }
      pull.push(ref === i ? 0 : 1);
      slot.push(s);
      feet.push(ref === i ? p : near.get(ref)!.foot);
      normal.push(nn);
    }

    const w = ease(pull);
    const sl = ease(slot);
    const points: LatLon[] = [];
    const normals: [number, number][] = [];
    for (let m = 0; m < pts.length; m++) {
      const p = pts[m], f = feet[m];
      points.push(toLatLon([p[0] + (f[0] - p[0]) * w[m], p[1] + (f[1] - p[1]) * w[m]]));
      let sx = 0, sy = 0;
      for (let q = Math.max(0, m - EASE_POINTS); q <= Math.min(pts.length - 1, m + EASE_POINTS); q++) {
        sx += normal[q][0]; sy += normal[q][1];
      }
      const len = Math.hypot(sx, sy) || 1;
      normals.push([sx / len, sy / len]);
    }
    return { color: own, points, normals, slots: sl };
  });
}

// Extra points so no segment is longer than STEP_M; the original
// vertices are kept.
function resample(pts: XY[]): XY[] {
  const out: XY[] = [pts[0]];
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP_M));
    for (let s = 1; s <= steps; s++) out.push([ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps]);
  }
  return out;
}

// Unit direction of travel at each point (the outgoing segment; the last
// point uses the incoming one). Zero-length segments borrow a neighbour's.
function tangentsOf(pts: XY[]): XY[] {
  const out: XY[] = [];
  let last: XY = [1, 0];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.min(k, pts.length - 2)], b = pts[Math.min(k + 1, pts.length - 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 1e-6) last = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    out.push(last);
  }
  return out;
}

function closestOnSegment(p: XY, a: XY, b: XY): XY {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return [a[0] + dx * t, a[1] + dy * t];
}

// Moving average over EASE_POINTS either side: hard 0 -> 1 steps become
// short ramps.
function ease(v: number[]): number[] {
  return v.map((_, m) => {
    let s = 0, c = 0;
    for (let q = Math.max(0, m - EASE_POINTS); q <= Math.min(v.length - 1, m + EASE_POINTS); q++) { s += v[q]; c++; }
    return s / c;
  });
}
