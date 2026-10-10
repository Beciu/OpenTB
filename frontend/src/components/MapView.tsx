import { memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import L from 'leaflet';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { Stop, TicketOffice } from '../types';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, MAP_TILE, type StopMode } from './mapConfig';
import { isMapPlace, officeLook, placeMarker, placeOptions, stopLook, type PlaceLook } from './stopMarkers';
import { ClusterCanvasLayer } from './clusterCanvas';
import { useSettings } from '../store';
import { ModeBadges } from './ModeBadges';
import { FastZoom } from './FastZoom';
import { cancelTapOf, delayTap, tapThenAct } from '../lib/mapTap';
import { OneFingerZoom } from './OneFingerZoom';
import { MapAutoInvalidate } from './MapAutoInvalidate';
import { DataSourceAttribution, WeatherAttribution, type TransitSource } from './DataSourceAttribution';
import type { RouteShapeResponse } from '../types';
import { ApproachingVehiclesLayer, type ApproachingVehicle } from './ApproachingVehiclesLayer';
import { StopApproachPolylines, approachSlices } from './StopApproachPolylines';
import { ApproachLineLabels } from './ApproachLineLabels';
import { shadeLines } from '../lib/lineShades';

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
  // The phone's arrivals sheet was folded to its header (MapPage), so
  // following vehicles may use the room it left.
  sheetFolded?: boolean;
  // The mode picked from the selected stop's badges (ModeBadges), and
  // the handler for a badge tap.
  selectedMode?: StopMode | null;
  onPickMode?: (stop: Stop, mode: StopMode) => void;
  // Upstreams that contributed to this view; rendered next to OSM's
  // attribution. Omit when there's no transit overlay.
  dataSources?: TransitSource[];
  // Credit Open-Meteo for the weather strip floating over this map.
  weatherCredit?: boolean;
  // Approaching-vehicle overlay. Clicking a marker calls onSelect.
  approachingVehicles?: ApproachingVehicle[];
  onApproachingVehicleSelect?: (v: ApproachingVehicle) => void;
  selectedApproachingVehicleKey?: string | null;
  selectedStopLatLon?: { lat: number; lon: number } | null;
  // No regular bus left in the stop's timetable: night lines may use
  // shades of the regular bus blue too (lib/lineShades).
  nightBorrowsBus?: boolean;
  // Shape cache lives in MapPage. `shapesVersion` ticks when a fetch
  // resolves, prompting child layers to rebuild.
  getShape?: (routeId: string) => RouteShapeResponse | null;
  shapesVersion?: number;
};

// Clustering is active below this zoom. While it is, stops grouped into
// a green bubble (ClusterCanvasLayer) are only counted in it, never drawn
// under it; a stop or ticket office the grouping leaves on its own (most
// metro stations under the Metro filter) is drawn as itself. While something is selected, every other place
// is hidden at these zooms instead of being bubbled.
export const CLUSTER_OFF_ZOOM = 16;

const CLUSTER_PANE = 'opentbClusters';

// What PlaceCluster has drawn below CLUSTER_OFF_ZOOM, for the mode badges
// (ModeBadges) to fit around: the places left on their own, by key with
// their position, and the green bubbles' positions.
export type DrawnPlaces = {
  lone: Map<string, [number, number]>;
  bubbles: () => Array<[number, number]>;
};

// How far past the view (in view sizes) places are drawn one by one.
const IN_VIEW_PAD = 0.5;

// A stop or a ticket office on the catalog map, keyed `s:<stop_id>` /
// `o:<office id>` so the two id spaces can't collide.
type Place = { key: string; lat: number; lon: number; look: PlaceLook; onClick: () => void };

function PlaceCluster({
  stops, selectedId, onSelect, ticketOffices, selectedOfficeId, onSelectOffice, drawn,
}: Pick<Props, 'stops' | 'selectedId' | 'onSelect' | 'ticketOffices' | 'selectedOfficeId' | 'onSelectOffice'> & {
  drawn: MutableRefObject<DrawnPlaces>;
}) {
  const map = useMap();
  // Every place's position by key, for handing over the lone ones.
  const posByKey = useRef(new Map<string, [number, number]>());
  const animate = useSettings((s) => s.clusterAnimation);
  // Places drawn one by one, on one canvas.
  const groupRef = useRef<L.LayerGroup | null>(null);
  const clustersRef = useRef<ClusterCanvasLayer | null>(null);
  const rendererRef = useRef<L.Renderer | null>(null);
  // Every marker we've ever built lives in the pool, keyed by place key,
  // so a filter toggle doesn't pay the construction cost twice.
  const markerPool = useRef(new Map<string, L.CircleMarker>());
  const lookByKey = useRef(new Map<string, PlaceLook>());
  // Keys currently in the group — diffs are O(delta), not O(total).
  const inGroup = useRef(new Set<string>());
  // Stand-in for the selected place while the others are hidden.
  const soloRef = useRef<L.CircleMarker | null>(null);
  const soloKey = useRef<string | null>(null);
  // Drawing places one by one (CLUSTER_OFF_ZOOM and closer). Turns off
  // as a zoom-out past it starts, so no stop is left under the bubbles,
  // and on once a zoom-in to it has ended, when the bubbles are gone.
  const [near, setNear] = useState(() => Math.round(map.getZoom()) >= CLUSTER_OFF_ZOOM);
  // Places the bubbles leave on their own, drawn as themselves.
  const [singles, setSingles] = useState<Set<string>>(() => new Set());
  // The view plus IN_VIEW_PAD each side, re-read after every pan/zoom.
  const [area, setArea] = useState<L.LatLngBounds | null>(null);

  const selectedKey =
    selectedId != null ? `s:${selectedId}` :
    selectedOfficeId != null ? `o:${selectedOfficeId}` :
    null;

  useEffect(() => {
    // Covers the view plus half a screen each side: enough for a pan to
    // show drawn stops, without a canvas many screens large to repaint.
    const renderer = L.canvas({ padding: 0.5 });
    const group = L.layerGroup().addTo(map);
    const clusters = new ClusterCanvasLayer({
      maxZoom: CLUSTER_OFF_ZOOM - 1,
      animate: useSettings.getState().clusterAnimation,
      pane: CLUSTER_PANE,
      onSingles: (keys) => {
        drawn.current.lone = new Map(keys.flatMap((k) => {
          const at = posByKey.current.get(k);
          return at ? [[k, at] as [string, [number, number]]] : [];
        }));
        const lone = new Set(keys);
        setSingles((prev) => (prev.size === lone.size && [...lone].every((k) => prev.has(k)) ? prev : lone));
      },
    });
    const pane = map.getPane(CLUSTER_PANE) ?? map.createPane(CLUSTER_PANE);
    // Above the stops' and approach paths' canvas (400), below the mode
    // badges (590) and vehicles (600).
    pane.style.zIndex = '450';
    clusters.addTo(map);
    drawn.current.bubbles = () => (map.hasLayer(clusters) ? clusters.bubbleLatLngs() : []);
    groupRef.current = group;
    clustersRef.current = clusters;
    rendererRef.current = renderer;

    const readArea = () => setArea(map.getBounds().pad(IN_VIEW_PAD));
    const onZoomAnim = (e: L.ZoomAnimEvent) => { if (Math.round(e.zoom) < CLUSTER_OFF_ZOOM) setNear(false); };
    const onZoomEnd = () => setNear(Math.round(map.getZoom()) >= CLUSTER_OFF_ZOOM);
    readArea();
    map.on('moveend', readArea);
    map.on('zoomanim', onZoomAnim);
    map.on('zoomend', onZoomEnd);
    return () => {
      map.off('moveend', readArea);
      map.off('zoomanim', onZoomAnim);
      map.off('zoomend', onZoomEnd);
      map.removeLayer(group);
      map.removeLayer(clusters);
      if (soloRef.current) map.removeLayer(soloRef.current);
      soloRef.current = null;
      groupRef.current = null;
      clustersRef.current = null;
      rendererRef.current = null;
      markerPool.current.clear();
      lookByKey.current.clear();
      inGroup.current.clear();
    };
  }, [map]);

  useEffect(() => { clustersRef.current?.setAnimate(animate); }, [animate]);

  // Every place on the map, stops then ticket offices.
  const places = useMemo(() => {
    const out: Place[] = [];
    for (const s of stops) {
      // Skip GTFS sub-entries (entrance, node, boarding-area) — only
      // top-level stops/stations are clickable on the catalog map.
      if (!isMapPlace(s)) continue;
      out.push({ key: `s:${s.stop_id}`, lat: s.stop_lat, lon: s.stop_lon, look: stopLook(s), onClick: () => onSelect(s) });
    }
    for (const o of ticketOffices ?? []) {
      if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) continue;
      out.push({ key: `o:${o.id}`, lat: o.lat, lon: o.lon, look: officeLook(o), onClick: () => onSelectOffice?.(o) });
    }
    return out;
  }, [stops, onSelect, ticketOffices, onSelectOffice]);

  // The bubbles are worked out from every place.
  useEffect(() => {
    posByKey.current = new Map(places.map((p) => [p.key, [p.lat, p.lon]]));
    clustersRef.current?.setPlaces(places.map(({ key, lat, lon }) => ({ key, lat, lon })));
  }, [places]);

  // Places drawn one by one: those in the area when near, the ticket
  // offices the bubbles leave alone otherwise. Diffed against the group.
  useEffect(() => {
    const group = groupRef.current;
    const renderer = rendererRef.current;
    if (!group || !renderer) return;
    const wanted = new Map<string, Place>();
    for (const p of places) {
      const show = near
        ? p.key === selectedKey || !area || area.contains([p.lat, p.lon])
        : singles.has(p.key);
      if (show) wanted.set(p.key, p);
    }
    for (const key of inGroup.current) {
      if (wanted.has(key)) continue;
      const m = markerPool.current.get(key);
      if (m) group.removeLayer(m);
      inGroup.current.delete(key);
    }
    for (const [key, p] of wanted) {
      if (inGroup.current.has(key)) continue;
      let marker = markerPool.current.get(key);
      if (!marker) {
        marker = placeMarker([p.lat, p.lon], p.look, key === selectedKey, {
          renderer,
          // Keep the click on the marker so it doesn't also reach the
          // map, where a click on empty space means "deselect".
          bubblingMouseEvents: false,
        });
        marker.on('click', (e) => tapThenAct(map, e, p.onClick));
        markerPool.current.set(key, marker);
        lookByKey.current.set(key, p.look);
      }
      group.addLayer(marker);
      inGroup.current.add(key);
    }
  }, [places, near, area, singles, selectedKey]);

  // Highlight the selected marker via setStyle. We walk the pool (not
  // just markers currently drawn) so a marker filtered-out then re-added
  // still has the right style.
  useEffect(() => {
    for (const [key, m] of markerPool.current) {
      const isSel = key === selectedKey;
      const look = lookByKey.current.get(key);
      if (look) m.setStyle(placeOptions(look, isSel));
      if (isSel && map.hasLayer(m)) m.bringToFront();
    }
  }, [selectedKey, map]);

  // With a place selected, zoom levels that would cluster show only
  // that place: the bubbles and the lone offices come off the map and a
  // stand-in marker marks the selection. Zooming back in to
  // CLUSTER_OFF_ZOOM restores every place. The stand-in is built from the
  // place itself, not from its drawn marker: a stop picked from the
  // favourites or the search while zoomed out has only ever been inside
  // a bubble, so it has no marker yet, and the bubbles used to stay.
  const selectedPlace = useMemo(
    () => (selectedKey ? places.find((p) => p.key === selectedKey) ?? null : null),
    [places, selectedKey],
  );
  useEffect(() => {
    const group = groupRef.current;
    const clusters = clustersRef.current;
    if (!group || !clusters) return;
    const hideOthers = selectedPlace != null && !near;
    if (soloRef.current && (!hideOthers || soloKey.current !== selectedPlace?.key)) {
      map.removeLayer(soloRef.current);
      soloRef.current = null;
    }
    if (hideOthers) {
      if (map.hasLayer(group)) map.removeLayer(group);
      if (map.hasLayer(clusters)) map.removeLayer(clusters);
      if (!soloRef.current) {
        soloRef.current = placeMarker([selectedPlace.lat, selectedPlace.lon], selectedPlace.look, true, {
          renderer: rendererRef.current ?? undefined,
          bubblingMouseEvents: false,
        }).addTo(map);
        soloKey.current = selectedPlace.key;
      }
    } else {
      if (!map.hasLayer(group)) map.addLayer(group);
      if (!map.hasLayer(clusters)) map.addLayer(clusters);
    }
  }, [map, selectedPlace, near]);

  useEffect(() => () => {
    if (soloRef.current) { map.removeLayer(soloRef.current); soloRef.current = null; }
  }, [map]);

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

function FollowApproach({ stop, vehicles, getShape, shapesVersion, followKey, sheetFolded = false }: {
  stop: { lat: number; lon: number } | null | undefined;
  vehicles: ApproachingVehicle[];
  getShape?: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
  // Bumped on every pick of a stop or mode, even the one already
  // selected, so picking it again takes the camera back.
  followKey: number;
  sheetFolded?: boolean;
}) {
  const map = useMap();
  const userMoved = useRef(false);
  const latest = useRef({ stop, vehicles, getShape, sheetFolded });
  latest.current = { stop, vehicles, getShape, sheetFolded };

  const follow = useCallback(() => {
    const { stop: s, vehicles: vs, getShape: gs } = latest.current;
    if (!s || userMoved.current || vs.length === 0) return;
    const points: L.LatLngExpression[] = [[s.lat, s.lon], ...vs.map((v): L.LatLngExpression => [v.lat, v.lon])];
    if (gs) for (const { path } of approachSlices(s, vs, gs)) points.push(...path);
    const bounds = L.latLngBounds(points);

    const size = map.getSize();
    // Room for the search bar on top, the arrivals sheet at the bottom on
    // phones, and a selected stop's mode badges (~58 px out) at the sides.
    // Phones hide the top bar while following (MapPage's stopFocus), so
    // there only the badges need room at the top.
    const padTopLeft = L.point(56, size.x < 768 ? 48 : 84);
    // The sheet is 60 % of the window (60dvh), not of the map above the tab
    // bar; folded, only its header (~80 px) is left.
    const sheetPx = latest.current.sheetFolded ? 84 : Math.round(window.innerHeight * 0.6);
    const padBottomRight = L.point(56, size.x < 768 ? sheetPx + 56 : 56);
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
// A tap on the empty map closes the open panel (arrivals and the like), but
// only once no second tap followed: a double tap zooms in and keeps it open
// (lib/mapTap, shared with the taps on stops and vehicles).
function MapClick({ onClick }: { onClick?: () => void }) {
  const act = useRef(() => onClick?.());
  act.current = () => onClick?.();
  const run = useRef(() => act.current()).current;
  useMapEvents({
    click: () => delayTap(run),
    dblclick: () => cancelTapOf(run),
    zoomstart: () => cancelTapOf(run),
  });
  useEffect(() => () => cancelTapOf(run), [run]);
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
//
// Every bump follows a GPS fix, so no position at that moment means the
// fix fell outside the service area (MapPage drops those): the map then
// shows the whole city, centred, one step in from the furthest zoom out.
// Leaflet only notices window resizes; the map's own box also changes
// when the desktop arrivals panel folds into its strip.
function TrackSize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

function FlyToUser({ pos, version }: { pos: { lat: number; lon: number } | null | undefined; version: number }) {
  const map = useMap();
  const posRef = useRef(pos);
  posRef.current = pos;
  const lastVersion = useRef(version);
  useEffect(() => {
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    const p = posRef.current;
    if (!p) {
      map.flyTo(BUCHAREST_CENTER, map.getMinZoom() + 1, { duration: 0.8 });
      return;
    }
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
// full Leaflet subtree (PlaceCluster, UserMarker, FlyToUser,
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
  sheetFolded = false,
  selectedMode = null,
  onPickMode,
  dataSources,
  weatherCredit = false,
  approachingVehicles: approachingRaw,
  onApproachingVehicleSelect,
  selectedApproachingVehicleKey,
  selectedStopLatLon,
  getShape,
  shapesVersion,
  nightBorrowsBus = false,
}: Props) {
  const drawn = useRef<DrawnPlaces>({ lone: new Map(), bubbles: () => [] });
  // Lines sharing a mode colour each get a shade of it, for their path
  // and the number above their vehicles alike (lib/lineShades). The memory
  // lets lines already on the map keep their shade when others appear.
  const shadeMemory = useRef(new Map<string, string>());
  const approachingVehicles = useMemo(
    () => approachingRaw && shadeLines(approachingRaw, shadeMemory.current, { nightBorrowsBus }),
    [approachingRaw, nightBorrowsBus],
  );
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
      // Places get their canvas renderer per marker in PlaceCluster; the
      // bubbles have their own canvas and the user marker is a divIcon.
    >
      <TileLayer {...MAP_TILE} />
      <MapAutoInvalidate />
      <FastZoom />
      <OneFingerZoom />
      <MapClick onClick={onMapClick} />
      <PlaceCluster
        stops={stops}
        selectedId={selectedId}
        onSelect={onSelect}
        ticketOffices={ticketOffices}
        selectedOfficeId={selectedOfficeId}
        onSelectOffice={onSelectOffice}
        drawn={drawn}
      />
      <UserMarker pos={userLocation ?? null} />
      <TrackSize />
      <FlyToUser pos={userLocation ?? null} version={flyToUserVersion} />
      <FocusOn target={focusTarget} />
      {onPickMode && (
        <ModeBadges stops={stops} selectedId={selectedId} selectedMode={selectedMode} onPickMode={onPickMode} drawn={drawn} />
      )}
      {approachingVehicles && approachingVehicles.length > 0 && getShape && (
        <StopApproachPolylines
          stop={selectedStopLatLon ?? null}
          vehicles={approachingVehicles}
          getShape={getShape}
          shapesVersion={shapesVersion ?? 0}
        />
      )}
      {approachingVehicles && approachingVehicles.length > 0 && getShape && (
        <ApproachLineLabels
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
        sheetFolded={sheetFolded}
      />
      {approachingVehicles && approachingVehicles.length > 0 && onApproachingVehicleSelect && getShape && (
        <ApproachingVehiclesLayer
          vehicles={approachingVehicles}
          selectedKey={selectedApproachingVehicleKey ?? null}
          onSelect={onApproachingVehicleSelect}
          getShape={getShape}
          shapesVersion={shapesVersion ?? 0}
          stop={selectedStopLatLon ?? null}
        />
      )}
      {dataSources && dataSources.length > 0 && (
        <DataSourceAttribution sources={dataSources} />
      )}
      {weatherCredit && <WeatherAttribution />}
    </MapContainer>
  );
});
