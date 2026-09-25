// Live vehicles approaching the currently-selected stop on the
// catalog map. Per-marker L.divIcons (not a shared canvas) so empty
// space stays click-through to the stop layer underneath.

import { useCallback } from 'react';
import { useVehicleMarkers } from './useVehicleMarkers';
import type { AcStatus, EquipmentStatus, LatLon, RouteShapeResponse, VehicleClass } from '../types';

export type ApproachingVehicle = {
  fleet: string;
  lat: number;
  lon: number;
  // GTFS route_id. `route_name` is the short label ("104", "M5")
  // surfaced in the vehicle info panel.
  route_id: string;
  route_name: string;
  // The line's mode colour (lineModeColor), used for its approach path.
  line_color: string;
  // Drives both the per-class image fallback and the model lookup.
  class: VehicleClass;
  model: string;
  // 1 = retour; flips the marker icon horizontally.
  direction: 0 | 1;
  // Optional /arrivals enrichment — rendered when present.
  passenger_sensor?: EquipmentStatus;
  on_board?: number | null;
  ac?: AcStatus;
};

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
}: {
  vehicles: ApproachingVehicle[];
  selectedKey: string | null;
  onSelect: (v: ApproachingVehicle) => void;
  getShape: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
}) {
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
  // 1000 lifts every vehicle above the stop-cluster bubbles in the
  // shared markerPane.
  useVehicleMarkers(vehicles, approachingVehicleKey, selectedKey, onSelect, 1000, shapeOf);
  return null;
}
