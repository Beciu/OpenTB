// Live vehicles approaching the currently-selected stop on the
// catalog map. Per-marker L.divIcons (not a shared canvas) so empty
// space stays click-through to the stop layer underneath.

import { useCallback, useEffect } from 'react';
import { useMap } from 'react-leaflet';
import { GLIDE_MS, useVehicleMarkers } from './useVehicleMarkers';
import type { LineLabel } from './vehicleMarker';
import type { AcStatus, EquipmentStatus, LatLon, RouteShapeResponse, VehicleClass } from '../types';

import type { VehicleArrival } from './VehicleInfoPanel';

export type ApproachingVehicle = {
  fleet: string;
  lat: number;
  lon: number;
  // GTFS route_id. `route_name` is the short label ("104", "M5")
  // surfaced in the vehicle info panel.
  route_id: string;
  route_name: string;
  // The line's colour on the map: its mode colour (lineModeColor), or a
  // shade of it when other lines share that colour (lib/lineShades).
  line_color: string;
  // The plain mode colour, once shaded.
  mode_color?: string;
  // Drives both the per-class image fallback and the model lookup.
  class: VehicleClass;
  model: string;
  // 1 = retour; flips the marker icon horizontally. The direction it
  // drives in now: for a returning vehicle, the other one.
  direction: 0 | 1;
  // Still finishing the other direction; comes to the stop after turning
  // round at its end (backend stopUpcoming returningVehicles).
  returning?: true;
  // Registration plate, when known (mo-bi or riders' reports).
  plate?: string;
  // Optional /arrivals enrichment — rendered when present.
  passenger_sensor?: EquipmentStatus;
  on_board?: number | null;
  ac?: AcStatus;
  // For the vehicle card: when and how far, as on the arrivals card.
  arrival?: VehicleArrival;
  step_free?: boolean;
};

// The line number badge above each sprite, in the line's colour.
const lineLabel = (v: ApproachingVehicle): LineLabel => ({ text: v.route_name, color: v.line_color });

// fleet alone would collide for a bus running multiple routes today.
export function approachingVehicleKey(v: ApproachingVehicle): string {
  return `${v.fleet}|${v.route_id}`;
}

export function ApproachingVehiclesLayer({
  vehicles,
  selectedKey,
  onSelect,
  getShape,
  shapesVersion,
  stop,
}: {
  vehicles: ApproachingVehicle[];
  selectedKey: string | null;
  onSelect: (v: ApproachingVehicle) => void;
  getShape: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
  stop?: { lat: number; lon: number } | null;
}) {
  const map = useMap();
  // Route polyline for the vehicle's direction, used to face it the way
  // it travels. Re-evaluated as MapPage's shape cache fills in.
  const shapeOf = useCallback(
    (v: ApproachingVehicle): LatLon[] | null => {
      const s = getShape(v.route_id);
      return s ? (v.direction === 0 ? s.tour : s.retour) : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getShape, shapesVersion],
  );
  // 1000 lifts every vehicle above any other marker in the shared
  // markerPane.
  const markers = useVehicleMarkers(vehicles, approachingVehicleKey, selectedKey, onSelect, 1000, shapeOf, lineLabel);

  // Like the stop names: a number above a sprite that would overlap
  // another vehicle, another number or the stop is hidden until zooming
  // in makes room. The selected vehicle goes first, then the ones
  // nearest the stop.
  useEffect(() => {
    const layout = () => {
      const items = vehicles.flatMap((v) => {
        const key = approachingVehicleKey(v);
        const el = markers.current.get(key)?.marker.getElement();
        const badge = el?.querySelector<HTMLElement>('.opentb-line-badge');
        const sprite = el?.querySelector('img, svg');
        if (!el || !badge || !sprite) return [];
        const p = map.latLngToContainerPoint([v.lat, v.lon]);
        const s = stop ? map.latLngToContainerPoint([stop.lat, stop.lon]) : p;
        return [{ key, badge, sprite: sprite.getBoundingClientRect(), rank: key === selectedKey ? -1 : Math.hypot(p.x - s.x, p.y - s.y) }];
      });
      items.sort((a, b) => a.rank - b.rank);
      const box = map.getContainer().getBoundingClientRect();
      const stopPt = stop ? map.latLngToContainerPoint([stop.lat, stop.lon]) : null;
      const stopRect = stopPt && new DOMRect(box.left + stopPt.x - 16, box.top + stopPt.y - 16, 32, 32);
      const hit = (a: DOMRect, b: DOMRect) =>
        a.left < b.right + 1 && b.left < a.right + 1 && a.top < b.bottom + 1 && b.top < a.bottom + 1;
      const shown: DOMRect[] = [];
      for (const it of items) {
        it.badge.style.visibility = 'visible';
        const r = it.badge.getBoundingClientRect();
        const clash = shown.some((o) => hit(r, o))
          || items.some((o) => o !== it && hit(r, o.sprite))
          || (stopRect != null && hit(r, stopRect));
        it.badge.style.visibility = clash ? 'hidden' : 'visible';
        if (!clash) shown.push(r);
      }
    };
    layout();
    // Again once the markers have glided to their new spots.
    const later = setTimeout(layout, GLIDE_MS + 100);
    map.on('zoomend', layout);
    return () => { clearTimeout(later); map.off('zoomend', layout); };
  }, [vehicles, selectedKey, stop, map, markers]);

  return null;
}

export { approachingFor } from '../lib/approaching';
