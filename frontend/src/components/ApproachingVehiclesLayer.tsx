// Live vehicles approaching the currently-selected stop on the
// catalog map. Per-marker L.divIcons (not a shared canvas) so empty
// space stays click-through to the stop layer underneath.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { vehicleIconHtml } from './vehicleMarker';
import { markerSize } from './vehicleImages';
import type { AcStatus, EquipmentStatus, VehicleClass } from '../types';

export type ApproachingVehicle = {
  fleet: string;
  lat: number;
  lon: number;
  // GTFS route_id. `route_name` is the short label ("104", "M5")
  // surfaced in the vehicle info panel.
  route_id: string;
  route_name: string;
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
}: {
  vehicles: ApproachingVehicle[];
  selectedKey: string | null;
  onSelect: (v: ApproachingVehicle) => void;
}) {
  const map = useMap();
  // Latest onSelect via ref so the build effect doesn't rerun on each
  // parent render just to capture a new closure.
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const groupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (groupRef.current) {
      map.removeLayer(groupRef.current);
      groupRef.current = null;
    }
    if (vehicles.length === 0) return;
    const group = L.layerGroup();
    for (const v of vehicles) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue;
      const isSel = selectedKey !== null && approachingVehicleKey(v) === selectedKey;
      const { w, h } = markerSize(v.model, v.class, isSel);
      const icon = L.divIcon({
        html: vehicleIconHtml(v.model, v.class, isSel, v.direction),
        className: 'natb-bus-wrapper',
        iconSize: [w, h],
        iconAnchor: [w / 2, h / 2],
      });
      // 1000 lifts every vehicle above the stop-cluster bubbles in
      // the shared markerPane; 2000 keeps the selected one on top of
      // its siblings when several overlap.
      const marker = L.marker([v.lat, v.lon], {
        icon,
        riseOnHover: true,
        keyboard: false,
        zIndexOffset: isSel ? 2000 : 1000,
      });
      marker.bindTooltip(v.model || v.class, {
        direction: 'top',
        offset: [0, -10],
        opacity: 0.95,
        className: 'natb-stop-tooltip',
      });
      marker.on('click', () => onSelectRef.current(v));
      group.addLayer(marker);
    }
    group.addTo(map);
    groupRef.current = group;
    return () => {
      if (groupRef.current) {
        map.removeLayer(groupRef.current);
        groupRef.current = null;
      }
    };
  }, [vehicles, selectedKey, map]);

  return null;
}
