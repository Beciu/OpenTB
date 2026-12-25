// Moves the live vehicle markers from one position to the next, as the
// "Smooth vehicle movement" setting says (the maths is in
// lib/vehicleMotion). One animation loop drives every marker.

import L from 'leaflet';
import type { LatLon } from '../types';
import { frameIn } from '../lib/pace';
import { locate, nextMove, pointAt, travel, type VehicleMotion } from '../lib/vehicleMotion';

const GLIDE_MS = 1200;
// Further than this between polls is a vehicle reappearing elsewhere,
// not motion: jump instead of sliding across the map.
const GLIDE_MAX_M = 1500;
// Driving vehicles move a few pixels a second: 30 pictures a second look
// as smooth as 60 for half the work.
const FRAME_MS = 32;

type Run =
  | { kind: 'drive'; start: number; from: number; to: number; seconds: number; startSpeed: number }
  | { kind: 'glide'; start: number; from: L.LatLng; to: L.LatLng };

type State = {
  // The position last given, when it came, and the route it was on.
  fix: LatLon;
  fixAt: number;
  shape: LatLon[] | null;
  motion: VehicleMotion;
  // Where along the route the marker is shown, when it is on it, and how
  // fast it goes there.
  along: number | null;
  speed: number;
  run: Run | null;
};

const states = new WeakMap<L.Marker, State>();
const moving = new Set<L.Marker>();
let waiting = false;

// A marker placed between whole pixels, so a slow vehicle doesn't step
// from pixel to pixel. Leaflet rounds; its zoom animation still does.
type Inner = { _map?: L.Map; _icon?: HTMLElement; _latlng: L.LatLng; _zIndex: number; _resetZIndex(): void };
export const VehicleMarker = L.Marker.extend({
  update(this: L.Marker & Inner) {
    if (this._icon && this._map) {
      // latLngToLayerPoint without its rounding.
      const p = this._map.project(this._latlng).subtract(this._map.getPixelOrigin());
      L.DomUtil.setPosition(this._icon, p);
      this._zIndex = Math.round(p.y) + (this.options.zIndexOffset ?? 0);
      this._resetZIndex();
    }
    return this;
  },
}) as unknown as new (at: L.LatLngExpression, options: L.MarkerOptions) => L.Marker;

// Leaflet moves the markers itself while it zooms: a marker moved then
// would be placed by the old zoom.
const zooming = new WeakSet<L.Map>();
export function watchZoom(map: L.Map): () => void {
  const start = () => { zooming.add(map); };
  const end = () => { zooming.delete(map); };
  map.on('zoomstart', start);
  map.on('zoomend', end);
  return () => { map.off('zoomstart', start); map.off('zoomend', end); end(); };
}
export const isZooming = (map: L.Map): boolean => zooming.has(map);

// The line page and the shape cache can hand over a new copy of the same route.
const sameShape = (a: LatLon[] | null, b: LatLon[] | null): boolean => a === b
  || (!!a && !!b && a.length === b.length && String(a[0]) === String(b[0]) && String(a.at(-1)) === String(b.at(-1)));

function step(now: number) {
  waiting = false;
  for (const marker of moving) advance(marker, now);
  next();
}

function next() {
  if (waiting || !moving.size) return;
  waiting = true;
  // Up to a frame (8 or 16 ms) goes by after the wait.
  frameIn(FRAME_MS - 8, step);
}

function advance(marker: L.Marker, now: number) {
  const s = states.get(marker);
  const run = s?.run;
  if (!s || !run) { moving.delete(marker); return; }
  const map = (marker as unknown as Inner)._map;
  if (map && zooming.has(map)) return;
  let done: boolean;
  if (run.kind === 'glide') {
    const k = Math.min(1, Math.max(0, (now - run.start) / GLIDE_MS));
    const e = 1 - (1 - k) * (1 - k); // ease-out
    marker.setLatLng([run.from.lat + (run.to.lat - run.from.lat) * e, run.from.lng + (run.to.lng - run.from.lng) * e]);
    done = k >= 1;
  } else {
    const t = (now - run.start) / 1000;
    const at = travel(run.to - run.from, run.seconds, t, run.startSpeed);
    s.along = run.from + at.done;
    s.speed = at.speed;
    marker.setLatLng(pointAt(s.shape!, s.along));
    done = t >= run.seconds;
  }
  if (done) { s.run = null; moving.delete(marker); }
}

function start(marker: L.Marker, s: State, run: Run) {
  s.run = run;
  moving.add(marker);
  next();
}

/** Where a vehicle first appears: on its route when it is close to it. */
export function placeVehicle(fix: LatLon, shape: LatLon[] | null, motion: VehicleMotion): LatLon {
  const m = motion === 'route' && nextMove({ shape, shown: fix, along: null, fix, gapS: Infinity });
  return m && m.kind === 'jump' ? m.to : fix;
}

/** A vehicle's new (or same) position. */
export function moveVehicle(marker: L.Marker, fix: LatLon, shape: LatLon[] | null, motion: VehicleMotion): void {
  const now = performance.now();
  const s = states.get(marker);
  if (!s) {
    const at = motion === 'route' && shape ? locate(shape, [marker.getLatLng().lat, marker.getLatLng().lng]) : null;
    states.set(marker, { fix, fixAt: now, shape, motion, along: at && at.off < 1 ? at.along : null, speed: 0, run: null });
    return;
  }
  advance(marker, now);
  const same = s.fix[0] === fix[0] && s.fix[1] === fix[1];
  // The same position again (the feed hasn't got a new one, or something
  // else about the vehicle changed): it goes on as it was.
  const onSame = sameShape(s.shape, shape) && s.motion === motion;
  if (same && onSame) return;
  const gapS = (now - s.fixAt) / 1000;
  const shown = marker.getLatLng();
  const along = onSame ? s.along : null;
  const speed = s.run?.kind === 'drive' ? s.speed : 0;
  Object.assign(s, { fix, shape, motion, fixAt: same ? s.fixAt : now, along, speed: 0, run: null });
  moving.delete(marker);

  if (motion !== 'route') {
    s.along = null;
    if (motion === 'glide') slide(marker, s, shown, L.latLng(fix), now);
    else marker.setLatLng(fix);
    return;
  }
  const m = nextMove({ shape, shown: [shown.lat, shown.lng], along, fix, gapS });
  if (m.kind === 'drive') {
    s.along = m.from;
    start(marker, s, { kind: 'drive', start: now, from: m.from, to: m.to, seconds: m.seconds, startSpeed: speed });
  } else if (m.kind !== 'hold') {
    s.along = m.along;
    if (m.kind === 'glide') slide(marker, s, shown, L.latLng(m.to), now);
    else marker.setLatLng(m.to);
  }
}

function slide(marker: L.Marker, s: State, from: L.LatLng, to: L.LatLng, now: number) {
  if (from.equals(to)) return;
  if (from.distanceTo(to) > GLIDE_MAX_M) { marker.setLatLng(to); return; }
  start(marker, s, { kind: 'glide', start: now, from, to });
}

export function forgetVehicle(marker: L.Marker): void {
  moving.delete(marker);
  states.delete(marker);
}

/** Where a marker will be in `ms`, and whether it is on its way there along the route. */
export function placeIn(marker: L.Marker, ms: number): { at: L.LatLng; driving: boolean } {
  const s = states.get(marker);
  const run = s?.run;
  if (!s || !run) return { at: marker.getLatLng(), driving: false };
  if (run.kind === 'glide') return { at: run.to, driving: false };
  const t = (performance.now() + ms - run.start) / 1000;
  const { done } = travel(run.to - run.from, run.seconds, t, run.startSpeed);
  return { at: L.latLng(pointAt(s.shape!, run.from + done)), driving: true };
}

/* ---- The vehicles on each map, by fleet number ---- */

// For what has to go along with a vehicle: the camera that follows it
// (FocusVehicle), the coloured path that starts at it (StopApproachPolylines).
const onMap = new WeakMap<L.Map, Map<string, L.Marker>>();
let driving = 0;

export function listVehicle(map: L.Map, fleet: string, marker: L.Marker): void {
  if (!fleet) return;
  let m = onMap.get(map);
  if (!m) onMap.set(map, (m = new Map()));
  m.set(fleet, marker);
}
export function unlistVehicle(map: L.Map, fleet: string, marker: L.Marker): void {
  const m = onMap.get(map);
  if (m?.get(fleet) === marker) m.delete(fleet);
}
export const vehicleOnMap = (map: L.Map, fleet: string): L.Marker | null => onMap.get(map)?.get(fleet) ?? null;

/** `v` at the place its marker is shown now, which can be a little behind its last position. */
export function asShown<V extends { fleet: string; lat: number; lon: number }>(map: L.Map, v: V): V {
  const marker = vehicleOnMap(map, v.fleet);
  if (!marker || states.get(marker)?.motion !== 'route') return v;
  const { lat, lng } = marker.getLatLng();
  return { ...v, lat, lon: lng };
}

// How many vehicles are on a map now with the route movement on: the
// question about it (MotionRating) waits until there is something to see.
export function countDriving(n: number): void { driving += n; }
export const drivingVehicles = (): number => driving;
