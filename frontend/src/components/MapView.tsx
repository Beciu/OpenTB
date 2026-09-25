import { memo, useCallback, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet.markercluster';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { Stop, TicketOffice } from '../types';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, MAP_TILE, type SurfaceMode } from './mapConfig';
import { isMapPlace, officeLook, placeMarker, placeOptions, stopLook, type PlaceLook } from './stopMarkers';
import { ModeBadges } from './ModeBadges';
import { MapAutoInvalidate } from './MapAutoInvalidate';
import { DataSourceAttribution, type TransitSource } from './DataSourceAttribution';
import type { RouteShapeResponse } from '../types';
import { ApproachingVehiclesLayer, type ApproachingVehicle } from './ApproachingVehiclesLayer';
import { StopApproachPolylines, approachSlices } from './StopApproachPolylines';

// Somewhere to fly the map to, e.g. a stop picked in search. A new
// `key` flies again even to the same place. `clear` names what will sit
// over the map there: the search list (top, and the left on wide
// screens) or the stop panel (the bottom 60 % on phones).
export type FocusTarget = {
  key: number;
  bounds: [[number, number], [number, number]];
  clear: 'search' | 'panel';
};

type Props = {
  stops: Stop[];
  selectedId: Stop['stop_id'] | null;
  onSelect: (stop: Stop) => void;
  ticketOffices?: TicketOffice[];
  selectedOfficeId?: TicketOffice['id'] | null;
  onSelectOffice?: (office: TicketOffice) => void;
  // Click on the map itself — not on a stop, ticket office or vehicle.
  onMapClick?: () => void;
  userLocation?: { lat: number; lon: number } | null;
  // Bump to re-fly the map to the user's location.
  flyToUserVersion?: number;
  focusTarget?: FocusTarget | null;
  // Bumped on every stop or mode pick; see FollowApproach.
  followKey?: number;
  // The mode picked from the selected stop's badges (ModeBadges), and
  // the handler for a badge tap.
  selectedMode?: SurfaceMode | null;
  onPickMode?: (stop: Stop, mode: SurfaceMode) => void;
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

// Clustering is active below this zoom. While something is selected,
// every other place is hidden at these zooms instead of being bubbled.
export const CLUSTER_OFF_ZOOM = 16;

// A stop or a ticket office on the catalog map, keyed `s:<stop_id>` /
// `o:<office id>` so the two id spaces can't collide.
type Place = { key: string; lat: number; lon: number; look: PlaceLook; onClick: () => void };

function PlaceCluster({
  stops, selectedId, onSelect, ticketOffices, selectedOfficeId, onSelectOffice,
}: Pick<Props, 'stops' | 'selectedId' | 'onSelect' | 'ticketOffices' | 'selectedOfficeId' | 'onSelectOffice'>) {
  const map = useMap();
  const clusterRef = useRef<L.MarkerClusterGroup | null>(null);
  const rendererRef = useRef<L.Renderer | null>(null);
  // Every marker we've ever built lives in the pool, keyed by place key,
  // so a filter toggle doesn't pay the construction cost twice.
  const markerPool = useRef(new Map<string, L.CircleMarker>());
  const lookByKey = useRef(new Map<string, PlaceLook>());
  // Subset currently in the cluster — diffs are O(delta), not O(total).
  const inClusterIds = useRef(new Set<string>());
  // Stand-in for the selected place while the cluster is hidden.
  const soloRef = useRef<L.CircleMarker | null>(null);

  const selectedKey =
    selectedId != null ? `s:${selectedId}` :
    selectedOfficeId != null ? `o:${selectedOfficeId}` :
    null;

  useEffect(() => {
    const renderer = L.canvas({ padding: 2 });
    const cluster = L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: false,
      disableClusteringAtZoom: CLUSTER_OFF_ZOOM,
      maxClusterRadius: 50,
      iconCreateFunction: (c) => {
        const n = c.getChildCount();
        return L.divIcon({
          html: `<div class="opentb-cluster">${n > 99 ? '99+' : n}</div>`,
          className: 'opentb-cluster-wrapper',
          iconSize: [36, 36],
        });
      },
    });
    cluster.addTo(map);
    clusterRef.current = cluster;
    rendererRef.current = renderer;
    return () => {
      map.removeLayer(cluster);
      if (soloRef.current) map.removeLayer(soloRef.current);
      soloRef.current = null;
      clusterRef.current = null;
      rendererRef.current = null;
      markerPool.current.clear();
      lookByKey.current.clear();
      inClusterIds.current.clear();
    };
  }, [map]);

  // Sync cluster contents to the current stops + ticket offices. Diff-
  // based so we can batch via cluster.addLayers / removeLayers, which is
  // far faster than per-marker addLayer for large changes.
  useEffect(() => {
    const cluster = clusterRef.current;
    const renderer = rendererRef.current;
    if (!cluster || !renderer) return;

    const places: Place[] = [];
    for (const s of stops) {
      // Skip GTFS sub-entries (entrance, node, boarding-area) — only
      // top-level stops/stations are clickable on the catalog map.
      if (!isMapPlace(s)) continue;
      places.push({ key: `s:${s.stop_id}`, lat: s.stop_lat, lon: s.stop_lon, look: stopLook(s), onClick: () => onSelect(s) });
    }
    for (const o of ticketOffices ?? []) {
      if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) continue;
      places.push({ key: `o:${o.id}`, lat: o.lat, lon: o.lon, look: officeLook(o), onClick: () => onSelectOffice?.(o) });
    }

    const wantedIds = new Set<string>();
    const toAdd: L.CircleMarker[] = [];
    for (const p of places) {
      wantedIds.add(p.key);
      if (inClusterIds.current.has(p.key)) continue;
      let marker = markerPool.current.get(p.key);
      if (!marker) {
        marker = placeMarker([p.lat, p.lon], p.look, false, {
          // Force the renderer per marker — passing it on MapContainer
          // alone isn't enough because the cluster group's internal layer
          // management can bypass the map's default renderer in some
          // versions.
          renderer,
          // Keep the click on the marker so it doesn't also reach the
          // map, where a click on empty space means "deselect".
          bubblingMouseEvents: false,
        });
        marker.on('click', p.onClick);
        markerPool.current.set(p.key, marker);
        lookByKey.current.set(p.key, p.look);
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
  }, [stops, onSelect, ticketOffices, onSelectOffice]);

  // Highlight the selected marker via setStyle. We walk the pool (not
  // just markers currently in the cluster) so a marker filtered-out then
  // re-added still has the right style. setStyle on a marker not in any
  // layer is a no-op-safe.
  useEffect(() => {
    for (const [key, m] of markerPool.current) {
      const isSel = key === selectedKey;
      const look = lookByKey.current.get(key);
      if (look) m.setStyle(placeOptions(look, isSel));
      if (isSel && inClusterIds.current.has(key)) m.bringToFront();
    }
  }, [selectedKey]);

  // With a place selected, zoom levels that would cluster show only
  // that place: the cluster layer comes off the map and a stand-in
  // marker marks the selection. Zooming back in to CLUSTER_OFF_ZOOM
  // restores every place. Driven by `zoomanim` (fires with the target
  // zoom as the animation starts) so bubbles never flash on the way out.
  useEffect(() => {
    const cluster = clusterRef.current;
    if (!cluster) return;
    const apply = (zoom: number) => {
      const selMarker = selectedKey ? markerPool.current.get(selectedKey) : undefined;
      // Rounded like the cluster layer rounds it (15.5 clusters as 16).
      const hideOthers = selMarker != null && Math.round(zoom) < CLUSTER_OFF_ZOOM;
      if (hideOthers) {
        if (map.hasLayer(cluster)) map.removeLayer(cluster);
        if (!soloRef.current) {
          const look = lookByKey.current.get(selectedKey!);
          if (look) {
            soloRef.current = placeMarker(selMarker.getLatLng(), look, true, {
              renderer: rendererRef.current ?? undefined,
              bubblingMouseEvents: false,
            }).addTo(map);
          }
        }
      } else {
        if (soloRef.current) { map.removeLayer(soloRef.current); soloRef.current = null; }
        if (!map.hasLayer(cluster)) map.addLayer(cluster);
      }
    };
    const onZoomAnim = (e: L.ZoomAnimEvent) => apply(e.zoom);
    const onZoomEnd = () => apply(map.getZoom());
    apply(map.getZoom());
    map.on('zoomanim', onZoomAnim);
    map.on('zoomend', onZoomEnd);
    return () => {
      map.off('zoomanim', onZoomAnim);
      map.off('zoomend', onZoomEnd);
      // The next run (new selection) rebuilds the stand-in if needed.
      if (soloRef.current) { map.removeLayer(soloRef.current); soloRef.current = null; }
    };
  }, [map, selectedKey]);

  return null;
}

// Keeps the selected stop, every approaching vehicle drawn for it and
// their approach paths in the part of the map nobody covers (below the
// search bar; above the arrivals sheet on phones). It fits them as they
// appear and keeps following as they move or more of them load: zooming
// out when anything leaves the view, back in once everything has closed
// in on the stop. It used to fit once, on each line's nearest vehicle
// only, while the paths start at the one furthest back, so vehicles and
// route ran off the screen. A drag, scroll, pinch or double-click hands
// the camera to the user until another stop (or mode) is picked.
const FOLLOW_MAX_ZOOM = 17;

function FollowApproach({ stop, vehicles, getShape, shapesVersion, followKey }: {
  stop: { lat: number; lon: number } | null | undefined;
  vehicles: ApproachingVehicle[];
  getShape?: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
  // Bumped on every pick of a stop or mode, even the one already
  // selected, so picking it again takes the camera back.
  followKey: number;
}) {
  const map = useMap();
  const userMoved = useRef(false);
  const latest = useRef({ stop, vehicles, getShape });
  latest.current = { stop, vehicles, getShape };

  const follow = useCallback(() => {
    const { stop: s, vehicles: vs, getShape: gs } = latest.current;
    if (!s || userMoved.current || vs.length === 0) return;
    const points: L.LatLngExpression[] = [[s.lat, s.lon], ...vs.map((v): L.LatLngExpression => [v.lat, v.lon])];
    if (gs) for (const { path } of approachSlices(s, vs, gs)) points.push(...path);
    const bounds = L.latLngBounds(points);

    const size = map.getSize();
    // Room for the search bar on top, the arrivals sheet at the bottom on
    // phones, and a selected stop's mode badges (~58 px out) at the sides.
    const padTopLeft = L.point(56, 84);
    // The sheet is 60 % of the window (60dvh), not of the map above the tab bar.
    const padBottomRight = L.point(56, size.x < 768 ? Math.round(window.innerHeight * 0.6) + 56 : 56);
    const usable = L.latLngBounds(
      map.containerPointToLatLng(padTopLeft),
      map.containerPointToLatLng(size.subtract(padBottomRight)),
    );
    const allIn = points.every((p) => usable.contains(p));
    const fitZoom = Math.min(FOLLOW_MAX_ZOOM, map.getBoundsZoom(bounds, false, padTopLeft.add(padBottomRight)));
    if (allIn && fitZoom < map.getZoom() + 1) return;
    map.flyToBounds(bounds, {
      paddingTopLeft: padTopLeft,
      paddingBottomRight: padBottomRight,
      maxZoom: FOLLOW_MAX_ZOOM,
      duration: 0.7,
    });
  }, [map]);

  // Only what a person does counts; the camera's own flights don't.
  useEffect(() => {
    const box = map.getContainer();
    const take = () => { userMoved.current = true; };
    const onTouch = (e: TouchEvent) => { if (e.touches.length > 1) take(); };
    map.on('dragstart', take);
    map.on('dblclick', take);
    map.on('resize', follow);
    box.addEventListener('wheel', take, { passive: true });
    box.addEventListener('touchstart', onTouch, { passive: true });
    box.addEventListener('keydown', take);
    return () => {
      map.off('dragstart', take);
      map.off('dblclick', take);
      map.off('resize', follow);
      box.removeEventListener('wheel', take);
      box.removeEventListener('touchstart', onTouch);
      box.removeEventListener('keydown', take);
    };
  }, [map, follow]);

  // A new pick (or mode) is a new request to follow.
  useEffect(() => { userMoved.current = false; follow(); }, [stop, followKey, follow]);

  useEffect(() => { follow(); }, [stop, vehicles, getShape, shapesVersion, follow]);
  return null;
}

// Clicks on the map background (markers don't bubble theirs here).
function MapClick({ onClick }: { onClick?: () => void }) {
  useMapEvents({ click: () => onClick?.() });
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
          animation: opentb-pulse 1.8s ease-out infinite;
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
        @keyframes opentb-pulse {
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

function FocusOn({ target }: { target: FocusTarget | null | undefined }) {
  const map = useMap();
  const done = useRef<number | null>(null);
  useEffect(() => {
    if (!target || done.current === target.key) return;
    done.current = target.key;
    const size = map.getSize();
    const phone = size.x < 768;
    const [topLeft, bottomRight]: [L.PointTuple, L.PointTuple] = target.clear === 'search'
      ? [[phone ? 32 : 420, phone ? Math.round(size.y * 0.55) : 80], [32, 32]]
      : [[32, 80], [32, phone ? Math.round(size.y * 0.6) : 32]];
    map.flyToBounds(L.latLngBounds(target.bounds), {
      paddingTopLeft: topLeft,
      paddingBottomRight: bottomRight,
      maxZoom: 17,
      duration: 0.8,
    });
  }, [target, map]);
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
  ticketOffices,
  selectedOfficeId,
  onSelectOffice,
  onMapClick,
  userLocation,
  flyToUserVersion = 0,
  focusTarget,
  followKey = 0,
  selectedMode = null,
  onPickMode,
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
      // Half steps, so the follow-the-approach camera can frame vehicles
      // and routes tightly instead of up to twice too far out. Wheel and
      // buttons still move a whole step (zoomDelta 1).
      zoomSnap={0.5}
      className="absolute inset-0 z-0"
      zoomControl={false}
      // Renderer is set per-layer in StopCluster (padding: 4) so the
      // cluster's internal layer management can't bypass it. Cluster
      // bubbles + user marker are divIcons → unaffected.
    >
      <TileLayer {...MAP_TILE} />
      <MapAutoInvalidate />
      <MapClick onClick={onMapClick} />
      <PlaceCluster
        stops={stops}
        selectedId={selectedId}
        onSelect={onSelect}
        ticketOffices={ticketOffices}
        selectedOfficeId={selectedOfficeId}
        onSelectOffice={onSelectOffice}
      />
      <UserMarker pos={userLocation ?? null} />
      <FlyToUser pos={userLocation ?? null} version={flyToUserVersion} />
      <FocusOn target={focusTarget} />
      {onPickMode && (
        <ModeBadges stops={stops} selectedId={selectedId} selectedMode={selectedMode} onPickMode={onPickMode} />
      )}
      {approachingVehicles && approachingVehicles.length > 0 && getShape && (
        <StopApproachPolylines
          stop={selectedStopLatLon ?? null}
          vehicles={approachingVehicles}
          getShape={getShape}
          shapesVersion={shapesVersion ?? 0}
        />
      )}
      <FollowApproach
        stop={selectedStopLatLon}
        vehicles={approachingVehicles ?? []}
        getShape={getShape}
        shapesVersion={shapesVersion ?? 0}
        followKey={followKey}
      />
      {approachingVehicles && approachingVehicles.length > 0 && onApproachingVehicleSelect && getShape && (
        <ApproachingVehiclesLayer
          vehicles={approachingVehicles}
          selectedKey={selectedApproachingVehicleKey ?? null}
          onSelect={onApproachingVehicleSelect}
          getShape={getShape}
          shapesVersion={shapesVersion ?? 0}
        />
      )}
      {dataSources && dataSources.length > 0 && (
        <DataSourceAttribution sources={dataSources} />
      )}
    </MapContainer>
  );
});
