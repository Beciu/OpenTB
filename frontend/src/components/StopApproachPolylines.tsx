// Orange polyline slice from the furthest-back approaching vehicle
// to the selected stop, one per (route, direction). Renders below
// the stop circles via a custom pane (z-index 350) so the dots stay
// readable on top.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { LatLon, RouteShapeResponse } from '../types';
import type { ApproachingVehicle } from './ApproachingVehiclesLayer';
import { projectOntoPolyline, slicePolyline } from '../lib/polyline';

type Props = {
  stop: { lat: number; lon: number } | null;
  vehicles: ApproachingVehicle[];
  // Cache lives in MapPage so it survives stop re-clicks. Returns
  // null for unfetched or failed routes; we just skip them and
  // re-run once `shapesVersion` ticks.
  getShape: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
};

// --color-primary, hard-coded because Leaflet needs a concrete string.
const SLICE_COLOR = '#E66D4D';

export function StopApproachPolylines({ stop, vehicles, getShape, shapesVersion }: Props) {
  const map = useMap();
  const groupRef = useRef<L.LayerGroup | null>(null);
  // SVG renderer pinned to a sub-overlayPane so slices stack under
  // stop circles (overlayPane = 400) and vehicle markers (markerPane
  // = 600). Created lazily; createPane is idempotent.
  const rendererRef = useRef<L.Renderer | null>(null);
  if (!rendererRef.current) {
    const PANE = 'natb-approach-paths';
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

    // Group by (route, direction) — one slice per group, anchored at
    // the vehicle furthest behind the stop on the polyline.
    type GroupKey = string;
    const groups = new Map<
      GroupKey,
      { routeId: string; direction: 0 | 1; vehicles: ApproachingVehicle[] }
    >();
    for (const v of vehicles) {
      const key = `${v.route_id}|${v.direction}`;
      let g = groups.get(key);
      if (!g) {
        g = { routeId: v.route_id, direction: v.direction, vehicles: [] };
        groups.set(key, g);
      }
      g.vehicles.push(v);
    }

    const stopLatLon: LatLon = [stop.lat, stop.lon];
    const group = L.layerGroup();
    let anyAdded = false;

    for (const { routeId, direction, vehicles: vs } of groups.values()) {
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

      L.polyline(path, {
        color: SLICE_COLOR,
        weight: 5,
        opacity: 0.9,
        renderer: rendererRef.current ?? undefined,
        className: 'natb-route-line',
        interactive: false,
      }).addTo(group);
      anyAdded = true;
    }

    if (anyAdded) {
      group.addTo(map);
      groupRef.current = group;
    }

    return () => {
      if (groupRef.current) {
        map.removeLayer(groupRef.current);
        groupRef.current = null;
      }
    };
  }, [stop, vehicles, shapesVersion, getShape, map]);

  return null;
}
