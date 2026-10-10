// Live vehicle markers that persist across polls. Each vehicle keeps its
// Leaflet marker (keyed by `keyOf`), glides to its new position (unless
// turned off in Settings), and only
// gets a new icon when its look changes (selection, model, facing).
// Rebuilding every marker on each poll made vehicles jump 100–300 m at
// once, which reads as teleporting rather than moving.

import { tapThenAct } from '../lib/mapTap';
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { LatLon, VehicleClass } from '../types';
import { facesLeft, leansSideways, offsetMetres } from '../lib/facing';
import { useSettings } from '../store';
import { markerSize } from './vehicleImages';
import { vehicleIconHtml, type LineLabel } from './vehicleMarker';

type MarkerVehicle = {
  lat: number;
  lon: number;
  model: string;
  class: VehicleClass;
  direction: 0 | 1;
  fleet: string;
};

export const GLIDE_MS = 1200;
// Further than this between polls is a vehicle reappearing elsewhere,
// not motion: jump instead of sliding across the map.
const GLIDE_MAX_M = 1500;

type Glide = { frame: number; to: L.LatLng };
const glides = new WeakMap<L.Marker, Glide>();

function finishGlide(marker: L.Marker) {
  const g = glides.get(marker);
  if (!g) return;
  cancelAnimationFrame(g.frame);
  marker.setLatLng(g.to);
  glides.delete(marker);
}

function glideTo(marker: L.Marker, to: L.LatLng) {
  finishGlide(marker);
  const from = marker.getLatLng();
  if (from.equals(to)) return;
  if (from.distanceTo(to) > GLIDE_MAX_M) { marker.setLatLng(to); return; }
  const start = performance.now();
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / GLIDE_MS);
    const e = 1 - (1 - k) * (1 - k); // ease-out
    marker.setLatLng([from.lat + (to.lat - from.lat) * e, from.lng + (to.lng - from.lng) * e]);
    if (k < 1) glides.set(marker, { frame: requestAnimationFrame(step), to });
    else glides.delete(marker);
  };
  glides.set(marker, { frame: requestAnimationFrame(step), to });
}

function iconFor(v: MarkerVehicle, selected: boolean, mirrored: boolean, label: LineLabel | null): L.DivIcon {
  const { w, h, anchorX, anchorY } = markerSize(v.model, v.class, selected, v.fleet);
  return L.divIcon({
    html: vehicleIconHtml(v.model, v.class, selected, mirrored, v.fleet, label),
    className: 'opentb-bus-wrapper',
    iconSize: [w, h],
    iconAnchor: [anchorX, anchorY],
  });
}

// Which way to face: along the route when its geometry is known (see
// lib/facing); otherwise the way the vehicle actually moved since the
// last poll; otherwise keep the previous facing; for a vehicle never
// seen before without geometry, fall back to mirroring on retour.
function mirroredFor(
  v: MarkerVehicle,
  shape: LatLon[] | null,
  prev: { pos: L.LatLng; mirrored: boolean } | undefined,
): boolean {
  const byRoute = facesLeft([v.lat, v.lon], shape);
  if (byRoute != null) return byRoute;
  if (!prev) return v.direction === 1;
  const moved = offsetMetres([prev.pos.lat, prev.pos.lng], [v.lat, v.lon]);
  return leansSideways(moved) ? moved.dx < 0 : prev.mirrored;
}

// `keyOf`, `onSelect` and `shapeOf` should be stable references
// (module-level or useCallback) — they're effect dependencies.
// `shapeOf` returns the route polyline for the vehicle's direction of
// travel, or null while unknown. `zIndexBase` lifts the markers above
// other layers in the shared marker pane; the selected vehicle gets
// another +1000 so it stays on top of overlapping ones. `labelOf` puts
// a line number badge above each sprite.
export function useVehicleMarkers<V extends MarkerVehicle>(
  vehicles: V[],
  keyOf: (v: V) => string,
  selectedKey: string | null,
  onSelect: (v: V) => void,
  zIndexBase = 0,
  shapeOf?: (v: V) => LatLon[] | null,
  labelOf?: (v: V) => LineLabel | null,
) {
  const map = useMap();
  const glide = useSettings((s) => s.vehicleGlide);
  const markers = useRef(new Map<string, { marker: L.Marker; look: string; mirrored: boolean }>());
  // Latest snapshot per key, so a click reports current data.
  const latest = useRef(new Map<string, V>());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const seen = new Set<string>();
    for (const v of vehicles) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue;
      const key = keyOf(v);
      seen.add(key);
      latest.current.set(key, v);
      const selected = key === selectedKey;
      const existing = markers.current.get(key);
      const mirrored = mirroredFor(
        v,
        shapeOf?.(v) ?? null,
        existing && { pos: existing.marker.getLatLng(), mirrored: existing.mirrored },
      );
      const label = labelOf?.(v) ?? null;
      const look = `${v.model}|${v.class}|${mirrored}|${v.fleet}|${selected}|${label?.text}|${label?.color}`;
      if (existing) {
        existing.mirrored = mirrored;
        if (glide) glideTo(existing.marker, L.latLng(v.lat, v.lon));
        else { finishGlide(existing.marker); existing.marker.setLatLng([v.lat, v.lon]); }
        if (existing.look !== look) {
          existing.marker.setIcon(iconFor(v, selected, mirrored, label));
          existing.marker.setTooltipContent(v.model || v.class);
          existing.look = look;
        }
        existing.marker.setZIndexOffset(zIndexBase + (selected ? 1000 : 0));
        continue;
      }
      const marker = L.marker([v.lat, v.lon], {
        icon: iconFor(v, selected, mirrored, label),
        riseOnHover: true,
        keyboard: false,
        zIndexOffset: zIndexBase + (selected ? 1000 : 0),
      });
      marker.bindTooltip(v.model || v.class, {
        direction: 'top',
        offset: [0, -10],
        opacity: 0.95,
        className: 'opentb-stop-tooltip',
      });
      marker.on('click', (e) => tapThenAct(map, e, () => {
        const current = latest.current.get(key);
        if (current) onSelectRef.current(current);
      }));
      marker.addTo(map);
      markers.current.set(key, { marker, look, mirrored });
    }
    for (const [key, { marker }] of markers.current) {
      if (seen.has(key)) continue;
      finishGlide(marker);
      map.removeLayer(marker);
      markers.current.delete(key);
      latest.current.delete(key);
    }
  }, [vehicles, selectedKey, keyOf, zIndexBase, map, glide, shapeOf, labelOf]);

  // A glide mid-zoom would fight Leaflet's zoom animation; land it.
  useEffect(() => {
    const land = () => { for (const { marker } of markers.current.values()) finishGlide(marker); };
    map.on('zoomstart', land);
    return () => { map.off('zoomstart', land); };
  }, [map]);

  useEffect(() => () => {
    for (const { marker } of markers.current.values()) {
      finishGlide(marker);
      map.removeLayer(marker);
    }
    markers.current.clear();
    latest.current.clear();
  }, [map]);

  return markers;
}
