import { memo, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet.markercluster';
import { MapContainer, TileLayer, useMap } from 'react-leaflet';
import type { Stop } from '../types';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, MAP_TILE } from './mapConfig';
import { MapAutoInvalidate } from './MapAutoInvalidate';
import { DataSourceAttribution, type TransitSource } from './DataSourceAttribution';
import type { RouteShapeResponse } from '../types';
import { ApproachingVehiclesLayer, type ApproachingVehicle } from './ApproachingVehiclesLayer';
import { StopApproachPolylines } from './StopApproachPolylines';

type Props = {
  stops: Stop[];
  selectedId: Stop['stop_id'] | null;
  onSelect: (stop: Stop) => void;
  userLocation?: { lat: number; lon: number } | null;
  // Bump to re-fly the map to the user's location.
  flyToUserVersion?: number;
  // Upstreams that contributed to this view; rendered next to OSM's
  // attribution. Omit when there's no transit overlay.
  dataSources?: TransitSource[];
  // Approaching-vehicle overlay. Clicking a marker calls onSelect.
  approachingVehicles?: ApproachingVehicle[];
  onApproachingVehicleSelect?: (v: ApproachingVehicle) => void;
  selectedApproachingVehicleKey?: string | null;
  selectedStopLatLon?: { lat: number; lon: number } | null;
  // Shape cache lives in MapPage. `shapesVersion` ticks when a fetch
  // resolves, prompting child layers to rebuild.
  getShape?: (routeId: string) => RouteShapeResponse | null;
  shapesVersion?: number;
};

function StopCluster({ stops, selectedId, onSelect }: Pick<Props, 'stops' | 'selectedId' | 'onSelect'>) {
  const map = useMap();
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  const rendererRef = useRef<L.Renderer | null>(null);
  // Every marker we've ever built lives in the pool, keyed by stop_id,
  // so a filter toggle doesn't pay the construction cost twice.
  const markerPool = useRef(new Map<string, L.CircleMarker>());
  // Subset currently in the cluster — diffs are O(delta), not O(total).
  const inClusterIds = useRef(new Set<string>());

  useEffect(() => {
    const renderer = L.canvas({ padding: 2 });
    const cluster = L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: false,
      disableClusteringAtZoom: 16,
      maxClusterRadius: 50,
      iconCreateFunction: (c) => {
        const n = c.getChildCount();
        return L.divIcon({
          html: `<div class="natb-cluster">${n > 99 ? '99+' : n}</div>`,
          className: 'natb-cluster-wrapper',
          iconSize: [36, 36],
        });
      },
    });
    cluster.addTo(map);
    clusterRef.current = cluster;
    rendererRef.current = renderer;
    return () => {
      map.removeLayer(cluster);
      clusterRef.current = null;
      rendererRef.current = null;
      markerPool.current.clear();
      inClusterIds.current.clear();
    };
  }, [map]);

  // Sync cluster contents to the current `stops` list. Diff-based so
  // we can batch via cluster.addLayers / removeLayers, which is far
  // faster than per-marker addLayer for large changes.
  useEffect(() => {
    const cluster = clusterRef.current;
    const renderer = rendererRef.current;
    if (!cluster || !renderer) return;

    const wantedIds = new Set<string>();
    const toAdd: L.CircleMarker[] = [];

    for (const s of stops) {
      if (!Number.isFinite(s.stop_lat) || !Number.isFinite(s.stop_lon)) continue;
      // Skip GTFS sub-entries (entrance, node, boarding-area) — only
      // top-level stops/stations are clickable on the catalog map.
      const lt = s.location_type ?? '';
      if (lt !== '' && lt !== '0' && lt !== '1') continue;
      if (s.parent_station && s.parent_station !== '') continue;

      const id = String(s.stop_id);
      wantedIds.add(id);
      if (inClusterIds.current.has(id)) continue;
      let marker = markerPool.current.get(id);
      if (!marker) {
        marker = L.circleMarker([s.stop_lat, s.stop_lon], {
          radius: 6,
          color: '#0c0f15',
          weight: 1.5,
          fillColor: '#ECEEF2',
          fillOpacity: 1,
          // Force the renderer per marker — passing it on MapContainer
          // alone isn't enough because the cluster group's internal layer
          // management can bypass the map's default renderer in some
          // versions.
          renderer,
        });
        marker.on('click', () => onSelect(s));
        markerPool.current.set(id, marker);
      }
      toAdd.push(marker);
    }

    const toRemove: L.CircleMarker[] = [];
    for (const id of inClusterIds.current) {
      if (wantedIds.has(id)) continue;
      const m = markerPool.current.get(id);
      if (m) toRemove.push(m);
    }

    if (toRemove.length > 0) cluster.removeLayers(toRemove);
    if (toAdd.length > 0) cluster.addLayers(toAdd);
    inClusterIds.current = wantedIds;
  }, [stops, onSelect]);

  // Highlight selected marker via setStyle. We walk the pool (not just
  // markers currently in the cluster) so a marker filtered-out then
  // re-added still has the right style. setStyle on a marker not in any
  // layer is a no-op-safe.
  useEffect(() => {
    for (const [id, m] of markerPool.current) {
      const isSel = String(id) === String(selectedId);
      m.setStyle({
        radius: isSel ? 10 : 6,
        color: '#0c0f15',
        weight: isSel ? 3 : 1.5,
        fillColor: isSel ? '#E66D4D' : '#ECEEF2',
        fillOpacity: 1,
      });
      if (isSel && inClusterIds.current.has(id)) m.bringToFront();
    }
  }, [selectedId]);

  return null;
}

function UserMarker({ pos }: { pos: { lat: number; lon: number } | null | undefined }) {
  const map = useMap();
  const ref = useRef<L.Marker | null>(null);
  useEffect(() => {
    if (!pos) return;
    const html = `
      <div style="
        position: relative; width: 18px; height: 18px;
        display: flex; align-items: center; justify-content: center;
      ">
        <div style="
          width: 18px; height: 18px;
          border-radius: 50%;
          background: rgba(93, 211, 250, 0.25);
          animation: natb-pulse 1.8s ease-out infinite;
        "></div>
        <div style="
          position: absolute;
          width: 12px; height: 12px;
          border-radius: 50%;
          background: #5DD3FA;
          border: 2px solid #ECEEF2;
          box-shadow: 0 0 0 1px #1c2027, 0 2px 6px rgba(0,0,0,0.5);
        "></div>
      </div>
      <style>
        @keyframes natb-pulse {
          0% { transform: scale(0.6); opacity: 0.7; }
          80% { transform: scale(1.8); opacity: 0; }
          100% { transform: scale(1.8); opacity: 0; }
        }
      </style>
    `;
    const icon = L.divIcon({ html, className: '', iconSize: [18, 18], iconAnchor: [9, 9] });
    if (!ref.current) {
      ref.current = L.marker([pos.lat, pos.lon], { icon, interactive: false }).addTo(map);
    } else {
      ref.current.setLatLng([pos.lat, pos.lon]);
      ref.current.setIcon(icon);
    }
    return () => {
      if (ref.current) {
        map.removeLayer(ref.current);
        ref.current = null;
      }
    };
  }, [pos, map]);
  return null;
}

// Fires a one-shot map.flyTo each time `version` changes — i.e. each
// time the user presses the locate-me button. Deliberately does NOT
// depend on `pos` in the effect deps array, because pos updates several
// times per second from navigator.geolocation.watchPosition: depending
// on it would re-fire the flyTo on every GPS reading, locking the map
// to the user's location and dragging it back whenever they panned
// away. The ref keeps pos current without making it a trigger.
function FlyToUser({ pos, version }: { pos: { lat: number; lon: number } | null | undefined; version: number }) {
  const map = useMap();
  const posRef = useRef(pos);
  posRef.current = pos;
  const lastVersion = useRef(version);
  useEffect(() => {
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    const p = posRef.current;
    if (!p) return;
    map.flyTo([p.lat, p.lon], 16, { duration: 0.8 });
  }, [version, map]);
  return null;
}

// Memoized: the parent (MapPage) re-renders on every arrivals fetch,
// loading state flip, geolocation tick, etc. — most of which don't
// affect the map. Without memo each of those re-renders walks the
// full Leaflet subtree (StopCluster, UserMarker, FlyToUser,
// DataSourceAttribution). Default shallow-equal is sufficient here
// because callers stabilise references upstream (dataSources is a
// module-level constant, onSelect is React's stable setState, etc.).
export const MapView = memo(function MapView({
  stops,
  selectedId,
  onSelect,
  userLocation,
  flyToUserVersion = 0,
  dataSources,
  approachingVehicles,
  onApproachingVehicleSelect,
  selectedApproachingVehicleKey,
  selectedStopLatLon,
  getShape,
  shapesVersion,
}: Props) {
  return (
    <MapContainer
      center={BUCHAREST_CENTER}
      zoom={13}
      minZoom={11}
      maxZoom={19}
      maxBounds={BUCHAREST_MAX_BOUNDS}
      maxBoundsViscosity={1.0}
      className="absolute inset-0 z-0"
      zoomControl={false}
      // Renderer is set per-layer in StopCluster (padding: 4) so the
      // cluster's internal layer management can't bypass it. Cluster
      // bubbles + user marker are divIcons → unaffected.
    >
      <TileLayer {...MAP_TILE} />
      <MapAutoInvalidate />
      <StopCluster stops={stops} selectedId={selectedId} onSelect={onSelect} />
      <UserMarker pos={userLocation ?? null} />
      <FlyToUser pos={userLocation ?? null} version={flyToUserVersion} />
      {approachingVehicles && approachingVehicles.length > 0 && getShape && (
        <StopApproachPolylines
          stop={selectedStopLatLon ?? null}
          vehicles={approachingVehicles}
          getShape={getShape}
          shapesVersion={shapesVersion ?? 0}
        />
      )}
      {approachingVehicles && approachingVehicles.length > 0 && onApproachingVehicleSelect && (
        <ApproachingVehiclesLayer
          vehicles={approachingVehicles}
          selectedKey={selectedApproachingVehicleKey ?? null}
          onSelect={onApproachingVehicleSelect}
        />
      )}
      {dataSources && dataSources.length > 0 && (
        <DataSourceAttribution sources={dataSources} />
      )}
    </MapContainer>
  );
});
