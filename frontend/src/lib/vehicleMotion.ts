// How a live vehicle gets from one position to the next (the maths;
// components/useVehicleMarkers moves the markers).
//
// Positions come every 10 seconds or so. In the 'route' motion a vehicle
// spends that time driving along its line to the new position: it goes on
// at the speed it had, speeds up, and brakes at the end. It arrives about
// when the next position does, so it hardly ever stands still between two.
//
// All distances are metres along the route's shape for the direction the
// vehicle travels in.

import type { LatLon } from '../types';
import { offsetMetres } from './facing';

// 'route': along the line. 'glide': a short straight slide. 'off': there at once.
export type VehicleMotion = 'route' | 'glide' | 'off';

// Within this of its route a vehicle is drawn on it: GPS is off by this
// much between tall buildings. Further away it is somewhere else (a
// diversion, a depot) and shows where it really is.
export const ON_ROUTE_M = 40;
// Behind the shown position by up to this: GPS noise, so it waits there.
// Further behind, the shown position was wrong.
const HOLD_M = 120;
// The time between two positions, as the length of the drive.
const MIN_S = 10;
const MAX_S = 20;
// A little longer than that, so the next position comes while it still moves.
const SPARE_S = 1.5;
// Faster than any STB vehicle: a correction, not a drive.
const TOP_SPEED = 25;
// Longer than this without a new look (the app was in the background).
const AWAY_S = 60;

const SPEED_UP_S = 3;
const BRAKE_S = 2;

// Metres from the start of the shape to each of its points.
const lengths = new WeakMap<LatLon[], number[]>();
function lengthsOf(shape: LatLon[]): number[] {
  let l = lengths.get(shape);
  if (!l) {
    l = [0];
    for (let i = 1; i < shape.length; i++) {
      const { dx, dy } = offsetMetres(shape[i - 1], shape[i]);
      l.push(l[i - 1] + Math.hypot(dx, dy));
    }
    lengths.set(shape, l);
  }
  return l;
}

/**
 * Where `pos` is along `shape`, and how far off it. A route can use a
 * street twice: of the passes about as close as the closest one, the one
 * nearest to `near` (where the vehicle was) counts.
 */
export function locate(shape: LatLon[], pos: LatLon, near?: number | null): { along: number; off: number } | null {
  if (shape.length < 2) return null;
  const len = lengthsOf(shape);
  const feet: { along: number; off: number }[] = [];
  let closest = Infinity;
  for (let i = 0; i < shape.length - 1; i++) {
    const seg = offsetMetres(shape[i], shape[i + 1]);
    const p = offsetMetres(shape[i], pos);
    const sq = seg.dx * seg.dx + seg.dy * seg.dy;
    const k = sq === 0 ? 0 : Math.max(0, Math.min(1, (p.dx * seg.dx + p.dy * seg.dy) / sq));
    const off = Math.hypot(p.dx - seg.dx * k, p.dy - seg.dy * k);
    feet.push({ along: len[i] + (len[i + 1] - len[i]) * k, off });
    if (off < closest) closest = off;
  }
  // One pass is a run of neighbouring segments; its closest foot stands for it.
  let best: { along: number; off: number } | null = null;
  let pass: { along: number; off: number } | null = null;
  const take = () => {
    if (!pass) return;
    if (!best || (near == null ? pass.off < best.off : Math.abs(pass.along - near) < Math.abs(best.along - near))) best = pass;
    pass = null;
  };
  for (const f of feet) {
    if (f.off > closest + 15) take();
    else if (!pass || f.off < pass.off) pass = f;
  }
  take();
  return best;
}

/** The point `along` metres from the start of `shape`. */
export function pointAt(shape: LatLon[], along: number): LatLon {
  const len = lengthsOf(shape);
  let lo = 0, hi = shape.length - 1;
  if (along <= 0) return shape[0];
  if (along >= len[hi]) return shape[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (len[mid] <= along) lo = mid; else hi = mid;
  }
  const k = (along - len[lo]) / (len[hi] - len[lo]);
  return [shape[lo][0] + (shape[hi][0] - shape[lo][0]) * k, shape[lo][1] + (shape[hi][1] - shape[lo][1]) * k];
}

/**
 * A drive of `metres` in `seconds`, `t` seconds in: how far it is and how
 * fast it goes. Starts at `startSpeed` (m/s) and ends standing.
 */
export function travel(metres: number, seconds: number, t: number, startSpeed: number): { done: number; speed: number } {
  if (metres <= 0 || t >= seconds) return { done: Math.max(0, metres), speed: 0 };
  const a = Math.min(SPEED_UP_S, seconds / 3);
  const b = Math.min(BRAKE_S, seconds / 3);
  // Too fast for so short a way: it only slows down.
  const v0 = Math.min(startSpeed, (2 * metres) / a);
  const v = (metres - (v0 * a) / 2) / (seconds - a / 2 - b / 2);
  const at = Math.max(0, t);
  let done: number, speed: number;
  if (at < a) {
    speed = v0 + ((v - v0) * at) / a;
    done = ((v0 + speed) / 2) * at;
  } else if (at < seconds - b) {
    speed = v;
    done = ((v0 + v) / 2) * a + v * (at - a);
  } else {
    speed = (v * (seconds - at)) / b;
    done = metres - (speed * (seconds - at)) / 2;
  }
  return { done: Math.min(done, metres), speed };
}

export type Move =
  // Along the route, from and to metres along it.
  | { kind: 'drive'; from: number; to: number; seconds: number }
  // Stays where it is.
  | { kind: 'hold' }
  // A short slide, or at once, to a point; `along` when that is on the route.
  | { kind: 'glide' | 'jump'; to: LatLon; along: number | null };

/**
 * How a vehicle shown at `shown` (`along` its route, when it is on it) gets
 * to its new position, `gapS` seconds after the one before.
 */
export function nextMove({ shape, shown, along, fix, gapS }: {
  shape: LatLon[] | null; shown: LatLon; along: number | null; fix: LatLon; gapS: number;
}): Move {
  const here = along ?? (shape && locate(shape, shown)?.along) ?? null;
  const at = shape && locate(shape, fix, here);
  if (!shape || !at || at.off > ON_ROUTE_M) return { kind: gapS > AWAY_S ? 'jump' : 'glide', to: fix, along: null };
  const to = pointAt(shape, at.along);
  if (gapS > AWAY_S) return { kind: 'jump', to, along: at.along };
  const metres = at.along - here!;
  // Shown beside its route (it just came back to it, or the route just
  // loaded): first onto it.
  if (along == null) {
    const { off } = locate(shape, shown)!;
    if (off > 2) {
      return metres <= 0 && metres >= -HOLD_M && off <= ON_ROUTE_M
        ? { kind: 'glide', to: pointAt(shape, here!), along: here }
        : { kind: 'glide', to, along: at.along };
    }
  }
  if (metres <= 0) return metres >= -HOLD_M ? { kind: 'hold' } : { kind: 'glide', to, along: at.along };
  const seconds = Math.min(MAX_S, Math.max(MIN_S, gapS)) + SPARE_S;
  if (metres / seconds > TOP_SPEED) return { kind: 'glide', to, along: at.along };
  return { kind: 'drive', from: here!, to: at.along, seconds };
}
