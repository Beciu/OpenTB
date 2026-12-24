// Live vehicle markers that persist across polls. Each vehicle keeps its
// Leaflet marker (keyed by `keyOf`), moves to its new position the way
// Settings says (vehicleDrive), and only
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
import { savingPower } from '../lib/powerSave';
import { markerSize } from './vehicleImages';
import { vehicleIconHtml, type LineLabel } from './vehicleMarker';
import {
  VehicleMarker, countDriving, forgetVehicle, listVehicle, moveVehicle, placeVehicle, unlistVehicle, watchZoom,
} from './vehicleDrive';

type MarkerVehicle = {
  lat: number;
  lon: number;
  model: string;
  class: VehicleClass;
  direction: 0 | 1;
  fleet: string;
};

function iconFor(v: MarkerVehicle, selected: boolean, mirrored: boolean, label: LineLabel | null): L.DivIcon {
  const { w, h, anchorX, anchorY } = markerSize(v.model, v.class, v.fleet);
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
  const chosen = useSettings((s) => s.vehicleMotion);
  const markers = useRef(new Map<string, { marker: L.Marker; fleet: string; look: string; mirrored: boolean }>());
  // Latest snapshot per key, so a click reports current data.
  const latest = useRef(new Map<string, V>());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    // Moving all the time costs battery: with battery saver on, the short glide.
    const motion = chosen === 'route' && savingPower() ? 'glide' : chosen;
    const seen = new Set<string>();
    for (const v of vehicles) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue;
      const key = keyOf(v);
      seen.add(key);
      latest.current.set(key, v);
      const selected = key === selectedKey;
      const existing = markers.current.get(key);
      const shape = shapeOf?.(v) ?? null;
      const mirrored = mirroredFor(
        v,
        shape,
        existing && { pos: existing.marker.getLatLng(), mirrored: existing.mirrored },
      );
      const label = labelOf?.(v) ?? null;
      const look = `${v.model}|${v.class}|${mirrored}|${v.fleet}|${selected}|${label?.text}|${label?.color}`;
      if (existing) {
        existing.mirrored = mirrored;
        moveVehicle(existing.marker, [v.lat, v.lon], shape, motion);
        if (existing.look !== look) {
          existing.marker.setIcon(iconFor(v, selected, mirrored, label));
          existing.marker.setTooltipContent(v.model || v.class);
          existing.look = look;
        }
        existing.marker.setZIndexOffset(zIndexBase + (selected ? 1000 : 0));
        continue;
      }
      const marker = new VehicleMarker(placeVehicle([v.lat, v.lon], shape, motion), {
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
      moveVehicle(marker, [v.lat, v.lon], shape, motion);
      listVehicle(map, v.fleet, marker);
      markers.current.set(key, { marker, fleet: v.fleet, look, mirrored });
    }
    for (const [key, { marker, fleet }] of markers.current) {
      if (seen.has(key)) continue;
      forgetVehicle(marker);
      unlistVehicle(map, fleet, marker);
      map.removeLayer(marker);
      markers.current.delete(key);
      latest.current.delete(key);
    }
    const n = motion === 'route' ? markers.current.size : 0;
    countDriving(n);
    return () => countDriving(-n);
  }, [vehicles, selectedKey, keyOf, zIndexBase, map, chosen, shapeOf, labelOf]);

  useEffect(() => watchZoom(map), [map]);

  useEffect(() => () => {
    for (const { marker, fleet } of markers.current.values()) {
      forgetVehicle(marker);
      unlistVehicle(map, fleet, marker);
      map.removeLayer(marker);
    }
    markers.current.clear();
    latest.current.clear();
  }, [map]);

  return markers;
}
