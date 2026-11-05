import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import L from 'leaflet';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { Stop, TicketOffice } from '../types';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, CLUSTER_OFF_ZOOM, MAP_TILE, bigHitsAt, type StopMode } from './mapConfig';
import { FAVOURITE_HIT_RADIUS, FAVOURITE_LOOK, drawFavouriteStar, isMapPlace, nearestHits, officeLook, placeMarker, placeOptions, sameLook, stopLook, type PlaceLook } from './stopMarkers';
import { ClusterCanvasLayer } from './clusterCanvas';
import { useSettings } from '../store';
import { useFavourites } from '../lib/favourites';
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
import { FlyToUser, UserMarker } from './MyLocation';
import { inkOn } from '../lib/ink';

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
  // Other stops open together with the selected one (MapPage): drawn as
  // selected too.
  groupIds?: Stop['stop_id'][];
  // Waiting for a stop to add to the open ones: every stop stays on the
  // map at any zoom, so there is one to tap.
  pickingMore?: boolean;
  onSelect: (stop: Stop) => void;
  // The stops open together, each with its letter and colour
  // (lib/openStops), tagged beside them on the map.
  openTags?: Array<{ stop: Stop; letter: string; color: string }>;
  // A vehicle picked in the arrivals panel: the map flies to it, close
  // up and in the middle of the room the panel leaves, and keeps it
  // there as it moves (FocusVehicle). The usual following waits meanwhile.
  focusVehicle?: { key: number; lat: number; lon: number } | null;
  ticketOffices?: TicketOffice[];
  selectedOfficeId?: TicketOffice['id'] | null;
  onSelectOffice?: (office: TicketOffice) => void;
  // Click on the map itself — not on a stop, ticket office or vehicle.
  onMapClick?: () => void;
  userLocation?: { lat: number; lon: number } | null;
  // Bump to re-fly the map to the user's location.
  flyToUserVersion?: number;
  // Bumped by the locate button only (FollowApproach hands the camera over).
  locateTapVersion?: number;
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
  // The other open stops' vehicles (several stops at once), each with
  // its stop: drawn the same way, without the camera following them.
  otherApproaches?: { stopId: string; stop: { lat: number; lon: number }; vehicles: ApproachingVehicle[] }[];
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
// is hidden at these zooms instead of being bubbled. (mapConfig)
export { CLUSTER_OFF_ZOOM };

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
// While the map is dragged: draw the places again after it has moved this
// share of the screen, at most this often (see PlaceCluster).
const PAN_REDRAW_SHARE = 0.2;
const PAN_REDRAW_MS = 120;

// A stop or a ticket office on the catalog map, keyed `s:<stop_id>` /
// `o:<office id>` so the two id spaces can't collide.
type Place = { key: string; lat: number; lon: number; look: PlaceLook; onClick: () => void };

function PlaceCluster({
  stops, selectedId, groupIds, pickingMore = false, onSelect, ticketOffices, selectedOfficeId, onSelectOffice, drawn,
}: Pick<Props, 'stops' | 'selectedId' | 'groupIds' | 'pickingMore' | 'onSelect' | 'ticketOffices' | 'selectedOfficeId' | 'onSelectOffice'> & {
  drawn: MutableRefObject<DrawnPlaces>;
}) {
  const map = useMap();
  // Every place's position by key, for handing over the lone ones.
  const posByKey = useRef(new Map<string, [number, number]>());
  const animate = useSettings((s) => s.clusterAnimation);
  // Saved stops wear the favourites star and stay out of the bubbles, so
  // they show at every zoom.
  const favouriteIds = useFavourites((s) => s.ids);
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
  // Stand-ins for the selected places while the others are hidden.
  const soloRef = useRef(new Map<string, L.CircleMarker>());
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
  // The selected place and the other stops open with it, all drawn as
  // selected.
  const groupKey = (groupIds ?? []).join('|');
  const selectedKeys = useMemo(
    () => new Set([...(selectedKey ? [selectedKey] : []), ...(groupKey ? groupKey.split('|').map((id) => `s:${id}`) : [])]),
    [selectedKey, groupKey],
  );

  useEffect(() => {
    // Covers the view plus half a screen each side: enough for a pan to
    // show drawn stops, without a canvas many screens large to repaint.
    const renderer = nearestHits(L.canvas({ padding: 0.5 }));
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
    // Vehicles take bigger taps at CLUSTER_OFF_ZOOM too (styles.css).
    const markBigHits = () => map.getContainer().classList.toggle('opentb-big-hits', bigHitsAt(map.getZoom()));
    markBigHits();
    const onZoomEnd = () => { setNear(Math.round(map.getZoom()) >= CLUSTER_OFF_ZOOM); markBigHits(); };

    // While the map is dragged, places come in as it moves instead of
    // once it's let go: each time the view has moved PAN_REDRAW_SHARE of
    // the screen since they were drawn, the stops' canvas and the bubbles
    // are drawn again around where it is now, PAN_REDRAW_MS apart at most.
    // Only at the zoom they were drawn at: a flight's in-between zooms
    // are left to Leaflet.
    let drawnAt = map.getCenter();
    let drawnZoom = map.getZoom();
    let lastDraw = 0;
    const onMove = () => {
      const now = performance.now();
      if (now - lastDraw < PAN_REDRAW_MS || map.getZoom() !== drawnZoom) return;
      if ((map as unknown as { _animatingZoom?: boolean })._animatingZoom) return;
      const size = map.getSize();
      if (map.latLngToContainerPoint(drawnAt).distanceTo(size.divideBy(2)) < Math.min(size.x, size.y) * PAN_REDRAW_SHARE) return;
      lastDraw = now;
      drawnAt = map.getCenter();
      const canvas = renderer as unknown as { _map?: L.Map; _update(): void };
      if (canvas._map) canvas._update();
      if (map.hasLayer(clusters)) clusters.update();
      readArea();
    };
    const onMoveEnd = () => { drawnAt = map.getCenter(); drawnZoom = map.getZoom(); readArea(); };
    readArea();
    map.on('move', onMove);
    map.on('moveend', onMoveEnd);
    map.on('zoomanim', onZoomAnim);
    map.on('zoomend', onZoomEnd);
    return () => {
      map.off('move', onMove);
      map.off('moveend', onMoveEnd);
      map.off('zoomanim', onZoomAnim);
      map.off('zoomend', onZoomEnd);
      map.removeLayer(group);
      map.removeLayer(clusters);
      for (const m of soloRef.current.values()) map.removeLayer(m);
      soloRef.current.clear();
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
    const favourite = new Set(favouriteIds);
    const out: Place[] = [];
    for (const s of stops) {
      // Skip GTFS sub-entries (entrance, node, boarding-area) — only
      // top-level stops/stations are clickable on the catalog map.
      if (!isMapPlace(s)) continue;
      const look = favourite.has(s.stop_id) ? FAVOURITE_LOOK : stopLook(s);
      out.push({ key: `s:${s.stop_id}`, lat: s.stop_lat, lon: s.stop_lon, look, onClick: () => onSelect(s) });
    }
    for (const o of ticketOffices ?? []) {
      if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) continue;
      out.push({ key: `o:${o.id}`, lat: o.lat, lon: o.lon, look: officeLook(o), onClick: () => onSelectOffice?.(o) });
    }
    return out;
  }, [stops, onSelect, ticketOffices, onSelectOffice, favouriteIds]);

  // The bubbles are worked out from every place but the favourites,
  // which are painted over them (a selected one is drawn as selected
  // below instead).
  const clustered = useMemo(() => places.filter((p) => p.look.kind !== 'favourite'), [places]);
  useEffect(() => {
    posByKey.current = new Map(places.map((p) => [p.key, [p.lat, p.lon]]));
    clustersRef.current?.setPlaces(clustered.map(({ key, lat, lon }) => ({ key, lat, lon })));
  }, [places, clustered]);
  useEffect(() => {
    const onTop = places.filter((p) => p.look.kind === 'favourite' && !selectedKeys.has(p.key));
    clustersRef.current?.setOnTop(onTop.map(({ lat, lon }) => ({ lat, lon })), drawFavouriteStar, FAVOURITE_HIT_RADIUS);
  }, [places, selectedKeys]);

  // A stop starred or unstarred: its marker, built earlier, changes look,
  // as does its stand-in while zoomed out with it open (below).
  useEffect(() => {
    for (const p of places) {
      soloRef.current.get(p.key)?.setStyle(placeOptions(p.look, true));
      const was = lookByKey.current.get(p.key);
      if (!was || sameLook(was, p.look)) continue;
      lookByKey.current.set(p.key, p.look);
      markerPool.current.get(p.key)?.setStyle(placeOptions(p.look, selectedKeys.has(p.key)));
    }
  }, [places, selectedKeys]);

  // Places drawn one by one: those in the area when near, the ticket
  // offices the bubbles leave alone otherwise. Diffed against the group.
  useEffect(() => {
    const group = groupRef.current;
    const renderer = rendererRef.current;
    if (!group || !renderer) return;
    const wanted = new Map<string, Place>();
    for (const p of places) {
      const show = near
        ? selectedKeys.has(p.key) || !area || area.contains([p.lat, p.lon])
        : singles.has(p.key) || p.look.kind === 'favourite';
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
        marker = placeMarker([p.lat, p.lon], p.look, selectedKeys.has(key), {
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
      // Stops are drawn over ticket offices and machines: a stop next to
      // one stays whole and is what a tap there picks.
      if (key.startsWith('o:') && key !== selectedKey) marker.bringToBack();
    }
  }, [places, near, area, singles, selectedKey, selectedKeys]);

  // Highlight the selected marker via setStyle. We walk the pool (not
  // just markers currently drawn) so a marker filtered-out then re-added
  // still has the right style.
  const lastSelected = useRef<string | null>(null);
  useEffect(() => {
    for (const [key, m] of markerPool.current) {
      const isSel = selectedKeys.has(key);
      const look = lookByKey.current.get(key);
      if (look) m.setStyle(placeOptions(look, isSel));
      if (isSel && map.hasLayer(m)) m.bringToFront();
    }
    // An office no longer selected goes back under the stops.
    const prev = lastSelected.current;
    const was = prev?.startsWith('o:') && prev !== selectedKey ? markerPool.current.get(prev) : undefined;
    if (was && map.hasLayer(was)) was.bringToBack();
    lastSelected.current = selectedKey;
  }, [selectedKey, selectedKeys, map]);

  // With a place selected, zoom levels that would cluster show only
  // that place (and the other stops open with it): the bubbles and the
  // lone offices come off the map and stand-in markers mark the
  // selection. Zooming back in to CLUSTER_OFF_ZOOM restores every place.
  // The stand-ins are built from the places themselves, not from their
  // drawn markers: a stop picked from the favourites or the search while
  // zoomed out has only ever been inside a bubble, so it has no marker
  // yet, and the bubbles used to stay. A tap on one picks it, as on its
  // own marker.
  const selectedPlaces = useMemo(
    () => places.filter((p) => selectedKeys.has(p.key)),
    [places, selectedKeys],
  );
  useEffect(() => {
    const group = groupRef.current;
    const clusters = clustersRef.current;
    if (!group || !clusters) return;
    const hideOthers = selectedPlaces.length > 0 && !near && !pickingMore;
    const solo = new Set(hideOthers ? selectedPlaces.map((p) => p.key) : []);
    for (const [key, m] of soloRef.current) {
      if (!solo.has(key)) { map.removeLayer(m); soloRef.current.delete(key); }
    }
    if (hideOthers) {
      if (map.hasLayer(group)) map.removeLayer(group);
      if (map.hasLayer(clusters)) map.removeLayer(clusters);
      for (const p of selectedPlaces) {
        if (soloRef.current.has(p.key)) continue;
        const m = placeMarker([p.lat, p.lon], p.look, true, {
          renderer: rendererRef.current ?? undefined,
          bubblingMouseEvents: false,
        }).addTo(map);
        m.on('click', (e) => tapThenAct(map, e, p.onClick));
        soloRef.current.set(p.key, m);
      }
    } else {
      if (!map.hasLayer(group)) {
        map.addLayer(group);
        // Put back in the order they were made: offices under stops again.
        for (const key of inGroup.current) {
          if (key.startsWith('o:') && key !== selectedKey) markerPool.current.get(key)?.bringToBack();
        }
      }
      if (!map.hasLayer(clusters)) map.addLayer(clusters);
    }
  }, [map, selectedPlaces, near, selectedKey, pickingMore]);

  useEffect(() => () => {
    for (const m of soloRef.current.values()) map.removeLayer(m);
    soloRef.current.clear();
  }, [map]);

  return null;
}

// The letter of each stop open together, on a tag in its colour just
// above-right of the stop (lib/openStops), matching its card and band in
// the arrivals panel. Taps go through to the stop.
const TAG_PANE = 'opentbOpenStopTags';
function OpenStopTags({ tags }: { tags: NonNullable<Props['openTags']> }) {
  const map = useMap();
  useEffect(() => {
    // Over the stops and bubbles (450), under the mode badges (590).
    const pane = map.getPane(TAG_PANE) ?? map.createPane(TAG_PANE);
    pane.style.zIndex = '560';
    pane.style.pointerEvents = 'none';
    const markers = tags.map(({ stop, letter, color }) => L.marker([stop.stop_lat, stop.stop_lon], {
      pane: TAG_PANE,
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: 'opentb-open-stop-tag',
        iconSize: [0, 0],
        html: `<span style="background:${color};color:${inkOn(color)}">${letter}</span>`,
      }),
    }).addTo(map));
    return () => { for (const m of markers) m.remove(); };
  }, [map, tags]);
  return null;
}

// Keeps the selected stop, every approaching vehicle drawn for it and
// their approach paths in the part of the map nobody covers (below the
// search bar; above the arrivals sheet on phones). It fits them as they
// appear and keeps following as they move or more of them load: zooming
// out when anything leaves the view, back in once everything has closed
// in on the stop. It used to fit once, on each line's nearest vehicle
// only, while the paths start at the one furthest back, so vehicles and
// route ran off the screen. Folding the phone's arrivals sheet zooms in
// on them in the room it frees. A drag, scroll, pinch, double-click or
// the locate button hands the camera to the user until another stop (or
// mode) is picked. With more stops open, it frames all of them, with every
// one's vehicles and routes, zooming out as stops are added and back in
// as they close.
const FOLLOW_MAX_ZOOM = 17;

const EMPTY_POINTS: { lat: number; lon: number }[] = [];

type OpenGroup = { stop: { lat: number; lon: number }; vehicles: ApproachingVehicle[] };

function FollowApproach({ stop, vehicles, others = [], groupStops = [], getShape, shapesVersion, followKey, sheetFolded = false, paused = false, locateKey = 0 }: {
  stop: { lat: number; lon: number } | null | undefined;
  vehicles: ApproachingVehicle[];
  // The other open stops' vehicles (each with its stop, for its paths)
  // and every other open stop, with vehicles or not.
  others?: OpenGroup[];
  groupStops?: { lat: number; lon: number }[];
  getShape?: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
  // Bumped on every pick of a stop or mode, even the one already
  // selected, so picking it again takes the camera back.
  followKey: number;
  sheetFolded?: boolean;
  // Waiting for a stop to add (MapPage): the camera is the user's.
  paused?: boolean;
  // Bumped by the locate button: the camera goes to the user and stays.
  locateKey?: number;
}) {
  const map = useMap();
  const userMoved = useRef(false);
  const latest = useRef({ stop, vehicles, others, groupStops, getShape, sheetFolded, paused });
  latest.current = { stop, vehicles, others, groupStops, getShape, sheetFolded, paused };

  // `refit`: fit even when everything is already in view (the sheet
  // folded, so there's room to zoom in).
  const follow = useCallback((refit = false) => {
    const { stop: s, vehicles: vs, others: os, groupStops: more, getShape: gs } = latest.current;
    if (!s || userMoved.current || latest.current.paused) return;
    // One stop with nothing coming: the camera stays where the pick put it.
    if (more.length === 0 && vs.length === 0) return;
    const groups: OpenGroup[] = [{ stop: s, vehicles: vs }, ...os];
    const points: L.LatLngExpression[] = [[s.lat, s.lon], ...more.map((p): L.LatLngExpression => [p.lat, p.lon])];
    for (const g of groups) {
      points.push(...g.vehicles.map((v): L.LatLngExpression => [v.lat, v.lon]));
      if (gs && g.vehicles.length) for (const { path } of approachSlices(g.stop, g.vehicles, gs)) points.push(...path);
    }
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
    if (allIn && fitZoom < map.getZoom() + (refit ? 0.25 : 1)) {
      if (!refit) return;
      // The sheet folded or unfolded but there's no zoom to gain (a wide,
      // flat group): still move them into the middle of the room it left,
      // unless they are about there already.
      const mid = map.latLngToContainerPoint(bounds.getCenter());
      const room = padTopLeft.add(size.subtract(padBottomRight)).divideBy(2);
      if (mid.distanceTo(room) < 24) return;
    }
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
    const resized = () => follow();
    map.on('resize', resized);
    box.addEventListener('wheel', take, { passive: true });
    box.addEventListener('touchstart', onTouch, { passive: true });
    box.addEventListener('keydown', take);
    return () => {
      map.off('dragstart', take);
      map.off('dblclick', take);
      map.off('resize', resized);
      box.removeEventListener('wheel', take);
      box.removeEventListener('touchstart', onTouch);
      box.removeEventListener('keydown', take);
    };
  }, [map, follow]);

  // A new pick (or mode), or a stop added or closed, is a new request to
  // follow; so is the end of picking stops to add.
  const groupKey = groupStops.map((p) => `${p.lat},${p.lon}`).join('|');
  useEffect(() => { userMoved.current = false; follow(); }, [stop, followKey, groupKey, follow]);
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current && !paused) { userMoved.current = false; follow(); }
    wasPaused.current = paused;
  }, [paused, follow]);

  useEffect(() => { follow(); }, [stop, vehicles, others, getShape, shapesVersion, follow]);

  // The sheet folded or unfolded: fit them to the room it leaves, even
  // when they were all in view already (zoomed in, or at least moved into
  // the middle); the ordinary follow only zooms in for a whole level,
  // which a fold rarely gains, so the map used to stay as it was.
  const folded = useRef(sheetFolded);
  useEffect(() => {
    if (folded.current === sheetFolded) return;
    folded.current = sheetFolded;
    follow(true);
  }, [sheetFolded, follow]);

  const locate = useRef(locateKey);
  useEffect(() => {
    if (locate.current === locateKey) return;
    locate.current = locateKey;
    userMoved.current = true;
  }, [locateKey]);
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

const FOCUS_VEHICLE_ZOOM = 18;
function FocusVehicle({ target, sheetFolded }: { target: { key: number; lat: number; lon: number }; sheetFolded: boolean }) {
  const map = useMap();
  const flown = useRef<number | null>(null);
  const userMoved = useRef(false);
  // A pan for the vehicle's next position would cut the first flight
  // short, far from the vehicle: they wait for it to land.
  const flying = useRef(false);
  useEffect(() => {
    const take = () => { userMoved.current = true; };
    map.on('dragstart', take);
    return () => { map.off('dragstart', take); };
  }, [map]);
  const { key, lat, lon } = target;
  useEffect(() => {
    const first = flown.current !== key;
    if (first) { flown.current = key; userMoved.current = false; }
    if (userMoved.current || (!first && flying.current)) return;
    // On phones the panel covers the bottom of the map: the vehicle goes
    // to the middle of what is left above it.
    const sheetPx = map.getSize().x < 768 ? (sheetFolded ? 84 : Math.round(window.innerHeight * 0.6)) : 0;
    const zoom = first ? FOCUS_VEHICLE_ZOOM : map.getZoom();
    const centre = map.unproject(map.project([lat, lon], zoom).add([0, sheetPx / 2]), zoom);
    if (first) {
      flying.current = true;
      map.once('moveend', () => { flying.current = false; });
      map.flyTo(centre, zoom, { duration: 0.8 });
    } else map.panTo(centre, { animate: true, duration: 0.6 });
  }, [map, key, lat, lon, sheetFolded]);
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
  groupIds,
  pickingMore = false,
  onSelect,
  openTags,
  focusVehicle,
  ticketOffices,
  selectedOfficeId,
  onSelectOffice,
  onMapClick,
  userLocation,
  flyToUserVersion = 0,
  locateTapVersion = 0,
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
  otherApproaches,
  getShape,
  shapesVersion,
  nightBorrowsBus = false,
}: Props) {
  const drawn = useRef<DrawnPlaces>({ lone: new Map(), bubbles: () => [] });
  // Lines sharing a mode colour each get a shade of it, for their path
  // and the number above their vehicles alike (lib/lineShades). The memory
  // lets lines already on the map keep their shade when others appear.
  const shadeMemory = useRef(new Map<string, string>());
  // All open stops' vehicles are shaded together, so a line keeps one
  // shade wherever it shows.
  const { approachingVehicles, others } = useMemo(() => {
    const mine = approachingRaw ?? [];
    const rest = otherApproaches ?? [];
    const shaded = shadeLines([...mine, ...rest.flatMap((g) => g.vehicles)], shadeMemory.current, { nightBorrowsBus });
    let at = mine.length;
    return {
      approachingVehicles: approachingRaw ? shaded.slice(0, mine.length) : approachingRaw,
      others: rest.map((g) => {
        const vehicles = shaded.slice(at, at + g.vehicles.length);
        at += g.vehicles.length;
        return { ...g, vehicles };
      }),
    };
  }, [approachingRaw, otherApproaches, nightBorrowsBus]);
  // The other open stops, for the camera to frame them too.
  const groupStops = useMemo(() => {
    if (!groupIds?.length) return EMPTY_POINTS;
    const want = new Set(groupIds);
    return stops.filter((st) => want.has(st.stop_id)).map((st) => ({ lat: st.stop_lat, lon: st.stop_lon }));
  }, [stops, groupIds]);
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
        groupIds={groupIds}
        pickingMore={pickingMore}
        onSelect={onSelect}
        ticketOffices={ticketOffices}
        selectedOfficeId={selectedOfficeId}
        onSelectOffice={onSelectOffice}
        drawn={drawn}
      />
      {openTags && openTags.length >= 2 && <OpenStopTags tags={openTags} />}
      <UserMarker pos={userLocation ?? null} />
      <TrackSize />
      <FlyToUser pos={userLocation ?? null} version={flyToUserVersion} />
      <FocusOn target={focusTarget} />
      {focusVehicle && <FocusVehicle target={focusVehicle} sheetFolded={sheetFolded} />}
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
        others={others}
        groupStops={groupStops}
        getShape={getShape}
        shapesVersion={shapesVersion ?? 0}
        followKey={followKey}
        sheetFolded={sheetFolded}
        paused={pickingMore || !!focusVehicle}
        locateKey={locateTapVersion}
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
      {getShape && others.map((g) => (
        <Fragment key={g.stopId}>
          <StopApproachPolylines stop={g.stop} vehicles={g.vehicles} getShape={getShape} shapesVersion={shapesVersion ?? 0} />
          <ApproachLineLabels stop={g.stop} vehicles={g.vehicles} getShape={getShape} shapesVersion={shapesVersion ?? 0} />
          {onApproachingVehicleSelect && (
            <ApproachingVehiclesLayer
              vehicles={g.vehicles}
              selectedKey={selectedApproachingVehicleKey ?? null}
              onSelect={onApproachingVehicleSelect}
              getShape={getShape}
              shapesVersion={shapesVersion ?? 0}
              stop={g.stop}
            />
          )}
        </Fragment>
      ))}
      {dataSources && dataSources.length > 0 && (
        <DataSourceAttribution sources={dataSources} />
      )}
      {weatherCredit && <WeatherAttribution />}
    </MapContainer>
  );
});
