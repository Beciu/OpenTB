// Polyline slice from the furthest-back approaching vehicle to the
// selected stop, one per (route, direction), in the line's mode colour:
// tram red, trolleybus green, bus blue; regional, night and City Tour
// buses in their own Lines-tab colours (mapConfig). Where paths
// of different colours share a street they run side by side as stripes
// of one ribbon (lib/ribbon). Renders below the stop circles via a
// custom pane (z-index 350) so the dots stay readable on top.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { LatLon, RouteShapeResponse } from '../types';
import type { ApproachingVehicle } from './ApproachingVehiclesLayer';
import { projectOntoPolyline, slicePolyline } from '../lib/polyline';
import { layRibbons, type RibbonLaid } from '../lib/ribbon';
import { asShown } from './vehicleDrive';
import { CITY_TOUR_COLOR, MODE_COLOR, NIGHT_BUS_COLOR, REGIONAL_BUS_COLOR } from './mapConfig';

type Props = {
  stop: { lat: number; lon: number } | null;
  vehicles: ApproachingVehicle[];
  // Cache lives in MapPage so it survives stop re-clicks. Returns
  // null for unfetched or failed routes; we just skip them and
  // re-run once `shapesVersion` ticks.
  getShape: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
};

const SLICE_WEIGHT = 5;
// Centre-to-centre distance of side-by-side stripes, in pixels; a hair
// under the weight so no map shows through between them.
export const STRIPE_SPACING = 4.5;
// Stripe order across a shared street.
const COLOR_ORDER = [MODE_COLOR.tram, MODE_COLOR.trolleybus, MODE_COLOR.bus, NIGHT_BUS_COLOR, CITY_TOUR_COLOR, REGIONAL_BUS_COLOR];

// A polyline whose vertices are shifted sideways by `slots[i]` stripe
// widths along `normals[i]` ([east, north]). The shift is applied in
// screen pixels on every projection, so stripes stay the same distance
// apart at any zoom.
type RibbonOptions = L.PolylineOptions & { normals: [number, number][]; slots: number[]; spacing: number };
type PolylineInternals = { _rings: L.Point[][]; options: RibbonOptions };
const polylineProject = (L.Polyline.prototype as unknown as { _project(): void })._project;
const RibbonLine = L.Polyline.extend({
  _project(this: PolylineInternals) {
    polylineProject.call(this);
    const { normals, slots, spacing } = this.options;
    const ring = this._rings[0];
    if (!ring || ring.length !== slots.length) return;
    for (let i = 0; i < ring.length; i++) {
      const o = slots[i] * spacing;
      if (o === 0) continue;
      // Screen y grows southward.
      ring[i] = L.point(ring[i].x + normals[i][0] * o, ring[i].y - normals[i][1] * o);
    }
  },
}) as unknown as new (latlngs: L.LatLngExpression[], options: RibbonOptions) => L.Polyline;

export function StopApproachPolylines({ stop, vehicles, getShape, shapesVersion }: Props) {
  const map = useMap();
  const groupRef = useRef<L.LayerGroup | null>(null);
  // SVG renderer pinned to a sub-overlayPane so slices stack under
  // stop circles (overlayPane = 400) and vehicle markers (markerPane
  // = 600). Created lazily; createPane is idempotent.
  const rendererRef = useRef<L.Renderer | null>(null);
  if (!rendererRef.current) {
    const PANE = 'opentb-approach-paths';
    if (!map.getPane(PANE)) {
      const pane = map.createPane(PANE);
      pane.style.zIndex = '350';
      pane.style.pointerEvents = 'none';
    }
    rendererRef.current = L.svg({ padding: 2, pane: PANE });
  }

  useEffect(() => {
    if (groupRef.current) {
      map.removeLayer(groupRef.current);
      groupRef.current = null;
    }
    if (!stop || vehicles.length === 0) return;

    const group = L.layerGroup();
    let anyAdded = false;
    // Solid approach paths and the dashed paths of vehicles that turn round
    // first are laid out together: every path gets its own stripe where
    // they share a street (two dashed paths of one line too), as on a
    // transit map, instead of one hiding the other.
    const dashed: { line: L.Polyline; points: LatLon[] }[] = [];
    for (const r of layApproach(map, stop, vehicles, getShape, shapesVersion)) {
      const line = new RibbonLine(r.points, {
        color: r.color,
        weight: SLICE_WEIGHT,
        opacity: 1,
        lineCap: r.dashed ? 'butt' : 'round',
        normals: r.normals,
        slots: r.slots,
        spacing: STRIPE_SPACING,
        renderer: rendererRef.current ?? undefined,
        className: 'opentb-route-line',
        interactive: false,
      }).addTo(group);
      if (r.dashed) dashed.push({ line, points: r.points });
      anyAdded = true;
    }
    // Short road-marking dashes, sized to the zoom and to how much of the
    // path shows, so a turning-round path always reads as dashed.
    const fitDashes = () => {
      const zoom = map.getZoom();
      for (const d of dashed) {
        const dash = roadDash(visibleLength(map, d.points), zoom);
        d.line.setStyle({ dashArray: `${dash} ${Math.max(3, Math.round(dash * 0.6))}` });
      }
    };
    fitDashes();
    map.on('moveend', fitDashes);

    if (anyAdded) {
      group.addTo(map);
      groupRef.current = group;
    }

    return () => {
      map.off('moveend', fitDashes);
      if (groupRef.current) {
        map.removeLayer(groupRef.current);
        groupRef.current = null;
      }
    };
  }, [stop, vehicles, shapesVersion, getShape, map]);

  return null;
}

// Dash length in px for a dashed path with `px` of it on screen at
// `zoom`: about a twentieth of the visible part, so even a short stretch
// shows several dashes; never under 4 (still a dash, not a dot) and never
// over a cap that grows from 6 at zoom 12 to 12 from zoom 16.
export function roadDash(px: number, zoom: number): number {
  const cap = Math.min(12, Math.max(6, 6 + (zoom - 12) * 1.5));
  return Math.round(Math.min(cap, Math.max(4, px / 20)));
}

// On-screen length of the parts of the path inside the map view.
function visibleLength(map: L.Map, points: LatLon[]): number {
  const view = map.getBounds();
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    if (!view.contains(points[i - 1]) && !view.contains(points[i])) continue;
    len += map.latLngToLayerPoint(points[i - 1]).distanceTo(map.latLngToLayerPoint(points[i]));
  }
  return len;
}

// A vehicle still finishing the other direction, dashed: from it to that
// direction's end, then from this direction's start to the stop.
export function returningPaths(
  stop: { lat: number; lon: number },
  vehicles: ApproachingVehicle[],
  getShape: (routeId: string) => RouteShapeResponse | null,
): { color: string; modeColor: string; routeName: string; there: LatLon[]; back: LatLon[] }[] {
  const out: { color: string; modeColor: string; routeName: string; there: LatLon[]; back: LatLon[] }[] = [];
  for (const v of vehicles) {
    if (!v.returning) continue;
    const shape = getShape(v.route_id);
    const now = shape && (v.direction === 0 ? shape.tour : shape.retour);
    const next = shape && (v.direction === 0 ? shape.retour : shape.tour);
    if (!now || now.length < 2 || !next || next.length < 2) continue;
    const from = projectOntoPolyline([v.lat, v.lon], now);
    const end = projectOntoPolyline(now[now.length - 1], now);
    const start = projectOntoPolyline(next[0], next);
    const at = projectOntoPolyline([stop.lat, stop.lon], next);
    if (!from || !end || !start || !at) continue;
    out.push({ color: v.line_color, modeColor: v.mode_color ?? v.line_color, routeName: v.route_name, there: slicePolyline(now, from, end), back: [...slicePolyline(next, start, at), [stop.lat, stop.lon]] });
  }
  return out;
}


export type ApproachSlice = { path: LatLon[]; color: string; modeColor: string; routeId: string; routeName: string };

// The approach paths laid out as ribbon stripes, each with the line
// number it carries (the line labels write it on the stripe). Stripes on
// a shared street go in mode-colour order, then by shade. Each starts
// where its vehicle is shown, so none drives ahead of it. The paths and
// their labels ask for the same layout one after the other, and it is
// slow at a busy stop: worked out once.
type Laid = ReturnType<typeof layAll>;
const laidFor = new WeakMap<ApproachingVehicle[], { stop: { lat: number; lon: number }; version: number; laid: Laid }>();
export function layApproach(
  map: L.Map,
  stop: { lat: number; lon: number },
  vehicles: ApproachingVehicle[],
  getShape: (routeId: string) => RouteShapeResponse | null,
  version: number,
): Laid {
  const had = laidFor.get(vehicles);
  if (had && had.stop === stop && had.version === version) return had.laid;
  const laid = layAll(stop, vehicles.map((v) => asShown(map, v)), getShape);
  laidFor.set(vehicles, { stop, version, laid });
  return laid;
}

// Solid approach paths and dashed turning-round paths in one layout.
// layRibbons lays out one stripe per path, in the same order (after
// dropping paths too short to draw, done here first so the order holds).
// Each stripe carries its own path's line number: lines that end up the
// same colour share a stripe, and a lookup by colour gave all of them
// the same number. Each dashed path gets a layout key of its own, so it
// never shares a stripe with a solid path or another dashed one; its
// stripe sits right after its line's solid one.
function layAll(
  stop: { lat: number; lon: number },
  vehicles: ApproachingVehicle[],
  getShape: (routeId: string) => RouteShapeResponse | null,
): (RibbonLaid & { routeName: string; dashed: boolean })[] {
  const rank = (c: string) => (COLOR_ORDER.includes(c) ? COLOR_ORDER.indexOf(c) : COLOR_ORDER.length);
  const inputs: { path: LatLon[]; color: string; order: number }[] = [];
  const meta: { color: string; routeName: string; dashed: boolean }[] = [];
  approachSlices(stop, vehicles, getShape).filter((s) => s.path.length >= 2).forEach((s, i) => {
    inputs.push({ path: s.path, color: s.color, order: rank(s.modeColor) * 100 + (i % 50) });
    meta.push({ color: s.color, routeName: s.routeName, dashed: false });
  });
  returningPaths(stop, vehicles, getShape).forEach((r, j) => {
    for (const path of [r.there, r.back]) {
      if (path.length < 2) continue;
      inputs.push({ path, color: `${r.color}|turning|${j}`, order: rank(r.modeColor) * 100 + 50 + (j % 50) });
      meta.push({ color: r.color, routeName: r.routeName, dashed: true });
    }
  });
  return layRibbons(inputs).map((r, i) => ({ ...r, color: meta[i].color, routeName: meta[i].routeName, dashed: meta[i].dashed }));
}

// One path per (route, direction): the route line from the vehicle
// furthest behind the stop up to the stop itself. Shared with the map's
// follow-the-approach camera (MapView), so it frames exactly what's drawn.
export function approachSlices(
  stop: { lat: number; lon: number },
  vehicles: ApproachingVehicle[],
  getShape: (routeId: string) => RouteShapeResponse | null,
): ApproachSlice[] {
  const groups = new Map<string, { routeId: string; routeName: string; direction: 0 | 1; color: string; modeColor: string; vehicles: ApproachingVehicle[] }>();
  for (const v of vehicles) {
    const key = `${v.route_id}|${v.direction}`;
    let g = groups.get(key);
    if (!g) {
      g = { routeId: v.route_id, routeName: v.route_name, direction: v.direction, color: v.line_color, modeColor: v.mode_color ?? v.line_color, vehicles: [] };
      groups.set(key, g);
    }
    g.vehicles.push(v);
  }

  const stopLatLon: LatLon = [stop.lat, stop.lon];
  const out: ApproachSlice[] = [];
  for (const { routeId, routeName, direction, color, modeColor, vehicles: vs } of groups.values()) {
    const shape = getShape(routeId);
    if (!shape) continue;
    const polyline = direction === 0 ? shape.tour : shape.retour;
    if (!polyline || polyline.length < 2) continue;

    const stopProj = projectOntoPolyline(stopLatLon, polyline);
    if (!stopProj) continue;

    // Only vehicles on the approaching side count for the slice's
    // back end — drawing past the stop would misrepresent the
    // approach corridor. Past-stop markers are still drawn by the
    // vehicle layer; they just don't anchor a slice here.
    let backProj: ReturnType<typeof projectOntoPolyline> = null;
    for (const v of vs) {
      // Returning vehicles get their own dashed path (returningPaths).
      if (v.returning) continue;
      const proj = projectOntoPolyline([v.lat, v.lon], polyline);
      if (!proj) continue;
      if (proj.arcLength >= stopProj.arcLength) continue;
      if (!backProj || proj.arcLength < backProj.arcLength) {
        backProj = proj;
      }
    }
    if (!backProj) continue;

    const path = slicePolyline(polyline, backProj, stopProj);
    if (path.length < 2) continue;
    // Snap the slice's final point to the stop itself — the
    // polyline projection often lands a few metres off the actual
    // stop sign (road centerline vs kerbside).
    path.push(stopLatLon);
    out.push({ path, color, modeColor, routeId, routeName });
  }
  return out;
}
