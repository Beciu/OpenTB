import { tapThenAct } from '../lib/mapTap';
import { useBackCloses } from '../lib/backCloses';
import { saveLastLine, saveLastWatch } from '../lib/acGuess';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import { MapContainer, TileLayer, Polyline, useMap, useMapEvents } from 'react-leaflet';
import { AfterPaint } from '../components/AfterPaint';
import DOMPurify from 'dompurify';
import {
  fetchAlerts,
  fetchRoute,
  fetchRouteShape,
  fetchRouteStopsByDirection,
  knownRoute,
  knownRouteShape,
  knownRouteStops,
  fetchRouteVehicles,
  fetchStopArrivals,
} from '../api';
import type {
  Alert,
  DeviationStatus,
  LatLon,
  Route,
  RouteGroup,
  RouteShapeResponse,
  RouteVehicle,
  Stop,
  StopArrivalsResponse,
} from '../types';
import { formatRelativeDate } from '../format';
import { useSettings } from '../store';
import { PageHeader } from '../components/PageHeader';
import { LineBell } from '../components/LineBell';
import { useLocale, useT, type Translate } from '../lib/i18n';
import { startRefreshCycle } from '../lib/refreshCycle';
import { alertText } from '../lib/alertText';
import { ArrivalsPanel } from '../components/ArrivalsPanel';
import { useVehicleMarkers } from '../components/useVehicleMarkers';
import { frameIn } from '../lib/pace';
import { Wordmark } from '../components/Wordmark';
import { LineTag } from '../components/LineTag';
import { DeviationTag } from '../components/DeviationTag';
import { VehicleInfoPanel } from '../components/VehicleInfoPanel';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, MAP_TILE, METRO_LINE_COLOR, PLACE_COLOR, lineModeColor } from '../components/mapConfig';
import { stopScale } from '../components/stopMarkers';
import { FastZoom } from '../components/FastZoom';
import { OneFingerZoom } from '../components/OneFingerZoom';
import { MapAutoInvalidate } from '../components/MapAutoInvalidate';
import { DebugIsland, type DebugFact } from '../components/DebugIsland';
import { DataSourceAttribution, type TransitSource } from '../components/DataSourceAttribution';
import { CrosshairIcon, FlyToUser, LocateError, UserMarker, useMyLocation } from '../components/MyLocation';
import { LineTimetable, type TimetableDirection } from '../components/LineTimetable';
import { FocusVehicle } from '../components/FocusVehicle';
import { vehicleFromUrl } from '../lib/vehicleSearch';

// Map vehicles and the stop panel refresh together, every 10 s.
const REFRESH_MS = 10_000;
// The direction trace runs the whole line in this long, whatever its
// length, then rests TRACE_PAUSE_MS before starting over.
const TRACE_MS = 3_500;
const TRACE_PAUSE_MS = 1_200;
// Between two pictures of the trace, about 30 a second.
const TRACE_FRAME_MS = 24;

// A split line (M5, lib/lineGroups) also has 'hub' (every branch towards
// the end they share) and 'to-<branch route_id>' (one branch away from it).
type Direction = 'tour' | 'retour' | 'both' | 'hub' | `to-${string}`;

// One direction of one branch of a split line.
type Branch = { routeId: string; terminus: string; dir: 0 | 1; shape: LatLon[]; stops: Stop[] };

export function LineDetailPage() {
  // Why the bell couldn't follow this line (notifications blocked).
  const [bellNote, setBellNote] = useState<string | null>(null);
  useEffect(() => {
    if (!bellNote) return;
    const id = setTimeout(() => setBellNote(null), 6000);
    return () => clearTimeout(id);
  }, [bellNote]);
  const { routeId } = useParams<{ routeId: string }>();
  // Lets the catalog map / arrivals panel deep-link straight into a
  // single direction (tour or retour). Anything else (omitted, or any
  // unrecognised value) falls back to the default 'both' view.
  const [searchParams, setSearchParams] = useSearchParams();
  const t = useT();
  const locale = useLocale();
  const urlDir = searchParams.get('dir');
  const directionFromUrl: Direction =
    urlDir === 'tour' || urlDir === 'retour' || urlDir === 'hub' ? urlDir
      : urlDir?.startsWith('to-') ? urlDir as Direction : 'both';
  const arrivalsSource = useSettings((s) => s.arrivalsSource);
  const arrivalsHorizonSec = useSettings((s) => s.arrivalsHorizonSec);

  // SVG renderer with a fat pre-paint margin so vector layers don't go
  // blank mid-drag (see MapContainer below). useMemo so we get one
  // instance per mounted page — passing a fresh renderer each render
  // would leave the previous one bound to the map without a refcount.
  const mapRenderer = useMemo(() => L.svg({ padding: 2 }), []);
  // The trace changes 30 times a second, and for each change Firefox draws
  // a whole SVG again: on a canvas of its own it takes half the work.
  const traceRenderer = useMemo(() => L.canvas({ padding: 0.1 }), []);

  const [route, setRoute] = useState<Route | null>(null);
  const [shape, setShape] = useState<RouteShapeResponse | null>(null);
  const [routeStopsByDir, setRouteStopsByDir] = useState<{ source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] } | null>(null);
  // A split line's branches, each direction on its own (null otherwise).
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [vehicles, setVehicles] = useState<RouteVehicle[] | null>(null);
  const [vehiclesSource, setVehiclesSource] = useState<'info_stb' | 'mobi' | null>(null);
  const [vehiclesUpdatedAt, setVehiclesUpdatedAt] = useState<number | null>(null);
  // Whether info.stb is sending positions (types.ts RouteVehiclesResponse).
  const [vehiclesLive, setVehiclesLive] = useState<{ live: 'ok' | 'stale' | 'unavailable' | 'backup'; asOf: string | null }>({ live: 'ok', asOf: null });
  const [direction, setDirection] = useState<Direction>(directionFromUrl);

  // Re-sync direction when the URL changes. React Router reuses the
  // mounted LineDetailPage when navigating between two /lines/:id
  // links (same route pattern, different params), so useState's
  // initial value is only ever evaluated once and would otherwise
  // strand `direction` at whatever the first mount picked up. We
  // only re-run on routeId / urlDir changes — manual DirectionToggle
  // clicks update state without touching the URL, and shouldn't get
  // clobbered by this effect.
  useEffect(() => {
    setDirection(directionFromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId, urlDir]);
  const [error, setError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);

  // Right-panel state — only one open at a time
  // The phone's position: the dot shows once location is allowed; the
  // view stays on the route until the locate button is tapped.
  const { userLoc, userVersion, tapVersion, locating, canLocate, onLocateTap, locateError } = useMyLocation({ centreOnOpen: false });
  const [selectedStop, setSelectedStop] = useState<Stop | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<RouteVehicle | null>(null);
  // The open panel folded to its header, or (phones) pulled up to fill
  // the screen, as on the map page (Sheet). A newly opened panel opens
  // unfolded; full screen stays until dragged back down.
  const [sheetMin, setSheetMin] = useState(false);
  const [sheetFull, setSheetFull] = useState(false);
  const shownPanel = selectedStop ? `stop:${selectedStop.stop_id}` : selectedVehicle ? `vehicle:${selectedVehicle.fleet}` : null;
  useEffect(() => { setSheetMin(false); }, [shownPanel]);
  const [arrivals, setArrivals] = useState<StopArrivalsResponse | null>(null);
  const [arrivalsLoading, setArrivalsLoading] = useState(false);
  const [arrivalsError, setArrivalsError] = useState<string | null>(null);
  const [arrivalsUpdatedAt, setArrivalsUpdatedAt] = useState<number | null>(null);

  // Initial route + shape + stops + alerts fetch. Shape and stops are
  // asked for alongside the route; a split line's (M5) come from its
  // branches instead, once the route says it is one. What is known of the
  // line already (the list of lines, an earlier visit) shows from the first
  // picture, hence the layout effect.
  useLayoutEffect(() => {
    if (!routeId) return;
    let cancelled = false;
    setRoute(knownRoute(routeId) ?? null);
    setShape(knownRouteShape(routeId) ?? null);
    setRouteStopsByDir(knownRouteStops(routeId) ?? null);
    setVehicles(null); setBranches(null); setError(null);
    const shapeP = fetchRouteShape(routeId);
    const stopsP = fetchRouteStopsByDirection(routeId);
    shapeP.catch(() => undefined);
    stopsP.catch(() => undefined);
    const noStops = { source: 'gtfs' as const, tour: [], retour: [] };
    fetchRoute(routeId)
      .then(async (r) => {
        if (cancelled) return;
        setRoute(r);
        const members = r.group?.members;
        if (!members) {
          shapeP
            .then((sh) => !cancelled && setShape(sh))
            .catch((e: Error) => !cancelled && !knownRouteShape(routeId) && setError(e.message));
          stopsP
            .then((d) => !cancelled && setRouteStopsByDir(d))
            .catch(() => !cancelled && setRouteStopsByDir(knownRouteStops(routeId) ?? noStops));
          return;
        }
        const parts = await Promise.all(members.map(async (m) => {
          const [sh, st] = await Promise.all([
            fetchRouteShape(m.route_id),
            fetchRouteStopsByDirection(m.route_id).catch(() => noStops),
          ]);
          return { m, sh, st };
        }));
        if (cancelled) return;
        // The first branch's answers stand for the line's data sources.
        setShape(parts[0].sh);
        setRouteStopsByDir({
          source: parts[0].st.source,
          tour: parts.flatMap((x) => x.st.tour),
          retour: parts.flatMap((x) => x.st.retour),
        });
        setBranches(parts.flatMap(({ m, sh, st }) => [
          { routeId: m.route_id, terminus: m.terminus, dir: 0 as const, shape: sh.tour, stops: st.tour },
          { routeId: m.route_id, terminus: m.terminus, dir: 1 as const, shape: sh.retour, stops: st.retour },
        ]));
      })
      .catch((e: Error) => !cancelled && !knownRouteShape(routeId) && setError(e.message));
    // Fetch all alerts here; the per-line + age filter happens once we
    // know the route's short name (see filteredAlerts below).
    fetchAlerts()
      .then((a) => !cancelled && setAlerts(a.notifications ?? []))
      .catch(() => setAlerts([]));
    return () => { cancelled = true; };
  }, [routeId]);

  // Once we know the route's short name we can filter alerts to it.
  // Alerts can refer to this route by its own short_name OR by any of
  // the alert_aliases the backend declares (used for split branches,
  // where an "M5" alert applies to both "M5 → Râul Doamnei" and
  // "M5 → Valea Ialomiței").
  const filteredAlerts = useMemo<Alert[] | null>(() => {
    if (alerts === null || !route) return null;
    const fiveDaysAgo = Date.now() - 5 * 24 * 60 * 60 * 1000;
    const acceptedNames = new Set([route.route_short_name, ...route.alert_aliases]);
    return alerts.filter(
      (n) =>
        Array.isArray(n.lines) &&
        n.lines.some((l) => acceptedNames.has(l.name)) &&
        (n.created_at ?? 0) > fiveDaysAgo,
    );
  }, [alerts, route]);

  // Keep the selected vehicle's metadata in sync with the live poll so
  // the info panel reflects fresh passenger count / AC / position
  // each tick (and the refresh bar's countdown corresponds to data that
  // actually changes). If the vehicle drops off the upstream list,
  // leave the last snapshot in place rather than blanking the panel.
  useEffect(() => {
    if (!selectedVehicle || !vehicles) return;
    // By fleet number too: info.stb and the mo-bi backup give one bus different ids.
    const fresh = vehicles.find((v) => v.id === selectedVehicle.id)
      ?? (selectedVehicle.fleet ? vehicles.find((v) => v.fleet === selectedVehicle.fleet) : undefined);
    if (fresh && fresh !== selectedVehicle) setSelectedVehicle(fresh);
  }, [vehicles, selectedVehicle]);

  // Clear right-panel selections when direction toggles
  useEffect(() => {
    setSelectedStop(null);
    setSelectedVehicle(null);
    setVehicleFocus(null);
  }, [direction]);

  // One 10 s cycle drives both the map's vehicles and the selected stop's
  // arrivals, so the map and the side panel (and its refresh bar) update
  // in the same moment, as in InfoTB. Selecting a stop restarts the cycle:
  // both are fetched right away and the next refresh lands REFRESH_MS
  // after that response. Vehicles are skipped when the class has no live
  // data (metro/rail).
  // A split line's vehicles stay per branch; only M5 is split and
  // metro has no live positions, so its page has none.
  const liveVehicles = route && route.capabilities.live_vehicles && !route.group?.members;
  useEffect(() => {
    if (!routeId || liveVehicles == null) return;
    if (!liveVehicles) {
      setVehicles(null);
      setVehiclesSource(null);
    }
    setVehiclesLive({ live: 'ok', asOf: null });
    // New stop (or none) — drop stale arrivals so the loading skeleton
    // replaces the previous stop's data during the new fetch.
    setArrivals(null); setArrivalsError(null); setArrivalsUpdatedAt(null);
    setArrivalsLoading(false);
    if (!liveVehicles && !selectedStop) return;

    return startRefreshCycle({
      everyMs: REFRESH_MS,
      load: (signal) => {
        if (selectedStop) { setArrivalsLoading(true); setArrivalsError(null); }
        return Promise.allSettled([
          liveVehicles ? fetchRouteVehicles(routeId) : Promise.resolve(null),
          selectedStop
            ? fetchStopArrivals(String(selectedStop.stop_id), {
                source: arrivalsSource,
                horizonSec: arrivalsHorizonSec,
                signal,
              })
            : Promise.resolve(null),
        ]);
      },
      show: ([veh, arr]) => {
        const now = Date.now();
        // A failed vehicle poll keeps the previous positions.
        if (veh.status === 'fulfilled' && veh.value) {
          setVehicles(veh.value.vehicles ?? []);
          setVehiclesSource(veh.value.source ?? null);
          setVehiclesLive({ live: veh.value.live ?? 'ok', asOf: veh.value.live_as_of ?? null });
          setVehiclesUpdatedAt(now);
        }
        if (selectedStop) {
          if (arr.status === 'fulfilled' && arr.value) {
            setArrivals(arr.value);
            setArrivalsUpdatedAt(now);
          } else if (arr.status === 'rejected') {
            setArrivalsError((arr.reason as Error).message);
          }
          setArrivalsLoading(false);
        }
      },
    });
  }, [routeId, liveVehicles, selectedStop, arrivalsSource, arrivalsHorizonSec]);

  // What the AC tab uses to guess which vehicle you boarded (lib/acGuess),
  // as on the map: the live vehicles coming to the open stop, and this
  // line with its vehicle right next to you, when your position is known.
  useEffect(() => {
    if (!arrivals) return;
    saveLastWatch({
      at: Date.now(),
      stopId: arrivals.stop.stop_id,
      vehicles: arrivals.lines.flatMap((L) => L.vehicles_upcoming
        .filter((e) => e.is_live && e.fleet && e.arriving_time != null)
        .map((e) => ({ fleet: e.fleet!, routeId: String(L.id), routeName: L.name, cls: L.class, eta: e.arriving_time! }))),
    });
  }, [arrivals]);
  useEffect(() => {
    if (!route || !route.capabilities.live_vehicles || route.group?.members) return;
    saveLastLine(
      { routeId: route.route_id, routeName: route.route_short_name, cls: route.class },
      vehicles ?? [],
      userLoc,
    );
  }, [route, vehicles, userLoc]);

  // Shape per direction. Both are still passed to the map in `both`
  // mode — the JSX below conditionally renders each one's static and
  // animated polylines.
  const tourShape = useMemo<LatLon[]>(() => shape?.tour ?? [], [shape]);
  const retourShape = useMemo<LatLon[]>(() => shape?.retour ?? [], [shape]);

  // Debug overlay facts. Only consulted when settings.debugMode is on;
  // the island itself decides whether to render. Surfaces the source
  // (info.stb / GTFS) of each independently-fetched data slice on this
  // page so we can tell at a glance whether we're on the live or
  // fallback path.
  const debugFacts = useMemo<DebugFact[]>(() => {
    const out: DebugFact[] = [];
    if (shape) {
      out.push({
        label: 'Polyline',
        source: shape.source ?? 'unknown',
        note: shape.degraded ? 'degraded' : undefined,
      });
    }
    if (routeStopsByDir) {
      out.push({
        label: 'Stops',
        source: routeStopsByDir.source,
        note: `${routeStopsByDir.tour.length}+${routeStopsByDir.retour.length}`,
      });
    }
    if (route?.capabilities.live_vehicles) {
      out.push({
        label: 'Vehicles',
        source: vehiclesSource ?? 'unknown',
        note: vehicles == null ? 'no data' : `${vehicles.length}`,
      });
    }
    return out;
  }, [shape, routeStopsByDir, route, vehicles, vehiclesSource]);

  // Subtle bottom-right credit for the upstreams actually contributing
  // to this page. Mode-A surface route → "info.stb · mo-bi"; mode-B →
  // "GTFS · mo-bi". The source fields on each response drive the
  // list; the credit re-renders only when those change.
  const pageDataSources = useMemo<TransitSource[]>(() => {
    const out: TransitSource[] = [];
    const push = (s: TransitSource) => { if (!out.includes(s)) out.push(s); };
    if (shape?.source === 'info_stb') push('info.stb');
    if (shape?.source === 'gtfs') push('GTFS');
    if (routeStopsByDir?.source === 'info_stb') push('info.stb');
    if (routeStopsByDir?.source === 'gtfs') push('GTFS');
    if (vehiclesSource === 'info_stb') push('info.stb');
    if (vehiclesSource === 'mobi') push('mo-bi');
    // Passenger counts come from mo-bi on any surface class (the
    // capabilities flag reflects the route's class policy). Add it
    // when the route advertises that capability.
    if (route?.capabilities.passenger_count) push('mo-bi');
    return out;
  }, [shape, routeStopsByDir, vehiclesSource, route]);

  const showTour = direction === 'tour' || direction === 'both';
  const showRetour = direction === 'retour' || direction === 'both';

  // A split line (M5): the branch directions on show. 'tour' / 'retour'
  // (older links) mean away from / towards the hub.
  const group = route?.group?.members ? route.group : null;
  const visibleBranches = useMemo<Branch[]>(() => {
    if (!branches || !group) return [];
    const toHub = (b: Branch) => b.dir === group.hub_direction;
    if (direction === 'hub' || direction === 'retour') return branches.filter(toHub);
    if (direction === 'tour') return branches.filter((b) => !toHub(b));
    if (direction.startsWith('to-')) {
      const id = direction.slice(3);
      return branches.filter((b) => b.routeId === id && !toHub(b));
    }
    return branches;
  }, [branches, group, direction]);

  // Concatenated for FitBounds + subtitle math; not rendered as one
  // polyline (we render the two halves separately for animation colour).
  const visibleShape = useMemo<LatLon[]>(() => {
    if (group) return visibleBranches.flatMap((b) => b.shape);
    if (direction === 'tour') return tourShape;
    if (direction === 'retour') return retourShape;
    return [...tourShape, ...retourShape];
  }, [group, visibleBranches, direction, tourShape, retourShape]);

  const directionVehicles = useMemo<RouteVehicle[]>(() => {
    if (!vehicles) return [];
    if (direction === 'both') return vehicles;
    const dir = direction === 'tour' ? 0 : 1;
    return vehicles.filter((v) => v.direction === dir);
  }, [vehicles, direction]);

  // Stops along the visible direction(s). In `both` mode we merge tour
  // and retour by physical location (lat/lon), not stop_id — because
  // GTFS represents the two-platforms-per-station model differently
  // depending on the route's data source: metros aliased through info.stb
  // collapse to one parent-station id (so retour stops *equal* tour ids
  // and dedup-by-id would correctly merge them), but the GTFS-direct
  // path keeps separate per-platform ids (R/T suffixes) at the SAME
  // coords — dedup-by-id wouldn't catch them and you'd get two markers
  // stacked pixel-perfectly. Keying the dedup on rounded lat/lon
  // collapses both shapes uniformly: one marker per physical station,
  // regardless of which direction's platform shows up first.
  const routeStops = useMemo<Stop[]>(() => {
    if (!routeStopsByDir) return [];
    if (!group && direction === 'tour') return routeStopsByDir.tour;
    if (!group && direction === 'retour') return routeStopsByDir.retour;
    const all = group
      ? visibleBranches.flatMap((b) => b.stops)
      : [...routeStopsByDir.tour, ...routeStopsByDir.retour];
    const seen = new Set<string>();
    const merged: Stop[] = [];
    for (const s of all) {
      // ~1 m precision is enough to call two stops "the same location"
      // without false-positiving on genuinely close stops elsewhere.
      const key = `${s.stop_lat.toFixed(5)},${s.stop_lon.toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(s);
    }
    return merged;
  }, [routeStopsByDir, direction, group, visibleBranches]);

  // Stable refs — RouteStops + VehicleMarkers run their build effect on
  // [..., onSelect] deps. If the function reference changed every render,
  // markers would rebuild on every state change and lose their selection
  // style (which is applied by a separate effect keyed only on selectedId).
  const onSelectStop = useCallback((s: Stop) => {
    setSelectedStop(s); setSelectedVehicle(null); setVehicleFocus(null);
  }, []);
  const onSelectVehicle = useCallback((v: RouteVehicle) => {
    setSelectedVehicle(v); setSelectedStop(null); setVehicleFocus(null);
  }, []);
  // A vehicle card tapped in the open stop's arrivals: its panel opens and
  // the map flies to it (FocusVehicle), as on the map page. Closing its
  // panel goes back to the stop. Only this line's vehicles are on the map.
  // back: the stop to return to; null when the vehicle came from the map's
  // search (?vehicle=), which has no stop to go back to.
  const [vehicleFocus, setVehicleFocus] = useState<{ key: number; back: Stop | null } | null>(null);
  // ?vehicle=<fleet>, from the map's search: once the line's vehicles are
  // in, that one is picked and the map flies to it; if it isn't running
  // on this line now, a note says so for a few seconds.
  const urlVehicle = searchParams.get('vehicle');
  const [missingVehicle, setMissingVehicle] = useState<string | null>(null);
  const liveLine = route ? route.capabilities.live_vehicles && !route.group?.members : null;
  useEffect(() => {
    if (!urlVehicle) return;
    const v = vehicleFromUrl(urlVehicle, vehicles, liveLine);
    if (v === 'wait') return;
    if (v !== 'missing') {
      setSelectedStop(null);
      setSelectedVehicle(v);
      setVehicleFocus({ key: Date.now(), back: null });
    } else {
      setMissingVehicle(urlVehicle);
    }
    setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('vehicle'); return next; }, { replace: true });
  }, [urlVehicle, vehicles, liveLine, setSearchParams]);
  useEffect(() => {
    if (!missingVehicle) return;
    const id = setTimeout(() => setMissingVehicle(null), 6000);
    return () => clearTimeout(id);
  }, [missingVehicle]);
  const listedVehicle = (line: { id: string | number; name: string }, fleet: string) =>
    String(line.id) === route?.route_id || line.name === route?.route_short_name
      ? directionVehicles.find((x) => x.fleet === fleet) : undefined;
  const pickListedVehicle = (line: { id: string | number; name: string }, fleet: string) => {
    const v = listedVehicle(line, fleet);
    if (!v || !selectedStop) return;
    setVehicleFocus({ key: Date.now(), back: selectedStop });
    setSelectedStop(null);
    setSelectedVehicle(v);
  };
  const focusVehicle = useMemo(
    () => (selectedVehicle && vehicleFocus ? { key: vehicleFocus.key, fleet: selectedVehicle.fleet, lat: selectedVehicle.lat, lon: selectedVehicle.lon } : null),
    [selectedVehicle, vehicleFocus],
  );
  const closePanel = () => {
    setSelectedVehicle(null);
    setSelectedStop(selectedVehicle && vehicleFocus ? vehicleFocus.back : null);
    setVehicleFocus(null);
  };
  // A tap on empty map folds the open panel out of the way, so the line
  // shows; its close button (or the phone's back button) closes it.
  const foldPanel = () => setSheetMin(true);
  // The phone's back button closes the panel before it leaves the line.
  useBackCloses(selectedStop != null || selectedVehicle != null, closePanel);

  // The Timetable button's sheet: every direction of the line (a split
  // line's branches each on their own), opened on the direction shown
  // and the open stop, if any.
  const [timetableOpen, setTimetableOpen] = useState(false);
  const timetableDirections = useMemo<TimetableDirection[]>(() => {
    if (!route) return [];
    if (group && branches) {
      return branches.filter((b) => b.stops.length > 0).map((b) => ({
        routeId: b.routeId,
        dir: b.dir,
        terminus: b.dir === group.hub_direction ? group.hub : b.terminus,
        stops: b.stops,
      }));
    }
    if (!routeStopsByDir) return [];
    return ([0, 1] as const)
      .map((dir) => ({ routeId: route.route_id, dir, stops: dir === 0 ? routeStopsByDir.tour : routeStopsByDir.retour }))
      .filter((d) => d.stops.length > 0)
      .map((d) => ({ ...d, terminus: d.stops.at(-1)!.stop_name }));
  }, [route, group, branches, routeStopsByDir]);
  // Where the phone was when the timetable opened (or its first fix
  // after): the timetable starts at the line's stop nearest to it. Kept
  // while it is open, so walking doesn't move the stop under the rider.
  const [timetableNear, setTimetableNear] = useState<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    if (!timetableOpen) setTimetableNear(null);
    else if (!timetableNear && userLoc) setTimetableNear(userLoc);
  }, [timetableOpen, timetableNear, userLoc]);
  const timetableStart = useMemo(() => {
    const has = (d: TimetableDirection) => selectedStop != null && d.stops.some((s) => s.stop_id === selectedStop.stop_id);
    const shown = (d: TimetableDirection) => direction === 'retour' ? d.dir === 1 : direction === 'tour' ? d.dir === 0 : true;
    const i = timetableDirections.findIndex((d) => has(d) && shown(d));
    const j = i >= 0 ? i : timetableDirections.findIndex(has);
    // A stop picked on the line page wins; else the stop nearest the
    // phone, in the direction shown (either, when both are).
    if (j < 0 && timetableNear) {
      const cos = Math.cos((timetableNear.lat * Math.PI) / 180);
      const d2 = (s: { stop_lat: number; stop_lon: number }) =>
        ((s.stop_lon - timetableNear.lon) * cos) ** 2 + (s.stop_lat - timetableNear.lat) ** 2;
      let best = { dir: -1, stopId: '', d: Infinity };
      timetableDirections.forEach((d, idx) => {
        if (!shown(d)) return;
        for (const s of d.stops) {
          const dist = d2(s);
          if (dist < best.d) best = { dir: idx, stopId: s.stop_id, d: dist };
        }
      });
      if (best.dir >= 0) return { dir: best.dir, stopId: best.stopId };
    }
    const k = j >= 0 ? j : Math.max(0, timetableDirections.findIndex(shown));
    return { dir: k, stopId: selectedStop?.stop_id ?? null };
  }, [timetableDirections, selectedStop, direction, timetableNear]);

  const liveCapable = !group && (route?.capabilities.live_vehicles ?? false);
  const ready = group ? branches != null : shape != null;
  const liveDown = liveCapable && vehiclesLive.live === 'unavailable';
  const subtitle = route
    ? liveDown
      ? t('{stops} stops · no live positions', { stops: routeStops.length })
      : liveCapable && vehicles == null
      ? t('{stops} stops · loading vehicles…', { stops: routeStops.length })
      : liveCapable
      ? t(
          directionVehicles.length === 1
            ? '{n} vehicle live · {stops} stops'
            : '{n} vehicles live · {stops} stops',
          { n: directionVehicles.length, stops: routeStops.length },
        )
      : t('{n} stops · timetable only', { n: routeStops.length })
    : t('Loading route…');

  return (
    <div className="relative h-full w-full flex flex-col md:flex-row">
      <main className="relative flex-1 flex flex-col min-w-0 min-h-0">
        <PageHeader
          title={route ? t('Line {name}', { name: route.route_short_name }) : t('Line')}
          subtitle={subtitle}
          trailing={
            <>
            <Link
              to="/lines"
              className="
                flex items-center gap-1.5
                min-h-[36px]
                text-[12px] font-medium
                text-[color:var(--color-text-2)]
                hover:text-[color:var(--color-text-1)]
                bg-[color:var(--color-surface)] hover:bg-[color:var(--color-surface-2)]
                border border-[color:var(--color-line)]
                rounded-full
                pl-2.5 pr-3 py-1.5
                transition-colors
              "
            >
              <BackIcon /> {t('Lines')}
            </Link>
            {route && timetableDirections.length > 0 && (
              <button
                type="button"
                onClick={() => { setTimetableNear(userLoc); setTimetableOpen(true); }}
                aria-label={t('Timetable')}
                className="
                  flex items-center gap-1.5
                  min-h-[36px]
                  text-[12px] font-semibold
                  text-[color:var(--color-primary-ink)]
                  bg-[color:var(--color-primary)] hover:brightness-110
                  rounded-full
                  px-2.5 sm:pl-2.5 sm:pr-3 py-1.5
                  transition
                "
              >
                <TimetableIcon /> <span className="hidden min-[400px]:inline">{t('Timetable')}</span>
              </button>
            )}
            {route && (
              <LineBell routeId={route.route_id} name={route.route_short_name} onBlocked={setBellNote} variant="header" alsoIds={group?.members?.map((m) => m.route_id)} />
            )}
            </>
          }
        />
        {bellNote && (
          <p role="status" className="px-4 pt-2 text-[12px] text-[color:var(--color-danger)]">{bellNote}</p>
        )}
        {/* info.stb not answering: "0 vehicles" looked real (2026-10-20). */}
        {liveCapable && vehiclesLive.live !== 'ok' && (
          <p role="status" className="px-4 pt-2 text-[12px] text-[color:var(--color-warn)]">
            {liveDown
              ? t('STB isn’t sending live positions right now, so no vehicles are shown. They’ll come back by themselves.')
              : vehiclesLive.live === 'backup' && vehiclesLive.asOf
              ? t('STB isn’t sending live positions right now. Some come from mo-bi.ro, live; the others are shown where they were at {time}.', {
                  time: new Date(vehiclesLive.asOf).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }),
                })
              : vehiclesLive.live === 'backup'
              ? t('STB isn’t sending live positions right now. These come from mo-bi.ro, live. Some vehicles may be missing.')
              : vehiclesLive.asOf
              ? t('STB isn’t sending live positions right now. Vehicles are shown where they were at {time}.', {
                  time: new Date(vehiclesLive.asOf).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }),
                })
              : t('STB isn’t sending every vehicle’s position right now. Some may be missing.')}
          </p>
        )}

        {group ? (
          <GroupDirectionToggle value={direction} onChange={setDirection} disabled={!ready} group={group} t={t} />
        ) : (
        <DirectionToggle
          value={direction}
          onChange={setDirection}
          disabled={!ready}
          tourLabel={routeStopsByDir?.tour.at(-1)?.stop_name}
          retourLabel={routeStopsByDir?.retour.at(-1)?.stop_name}
          t={t}
        />
        )}

        <div className="relative flex-1 min-h-0">
          {error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[color:var(--color-canvas)]">
              <div className="card p-5 text-center max-w-xs">
                <p className="text-[14px] font-semibold text-[color:var(--color-danger)]">{t('Couldn’t load route')}</p>
                <p className="mt-1 text-[12px] text-[color:var(--color-text-2)]">{error}</p>
              </div>
            </div>
          )}
          {!ready && !error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[color:var(--color-canvas)]">
              <p className="text-[13px] text-[color:var(--color-text-2)]">{t('Fetching route shape…')}</p>
            </div>
          )}
          <FloatingWordmark />
          <DebugIsland facts={debugFacts} />
          <AfterPaint>
          <MapContainer
            center={BUCHAREST_CENTER}
            zoom={12}
            minZoom={11}
            maxZoom={18}
            maxBounds={BUCHAREST_MAX_BOUNDS}
            maxBoundsViscosity={1.0}
            className="absolute inset-0 z-0"
            zoomControl={false}
            /* SVG renderer with extra padding. Leaflet's default
             * renderers (both SVG and Canvas) only pre-paint the
             * viewport plus 10% margin. Drag past that margin and the
             * vector layers (polyline, stop markers) show blank until
             * mouseup triggers a re-paint. padding: 2 means render an
             * area 5× the viewport in each dimension — covers any
             * realistic drag distance, including momentum swipes on
             * mobile, with no perceptible memory cost (SVG is vector,
             * no bitmap). */
            renderer={mapRenderer}
          >
            <TileLayer {...MAP_TILE} />
            <MapAutoInvalidate />
            <FastZoom />
            <OneFingerZoom />
            <DataSourceAttribution sources={pageDataSources} />
            {/* Static gray polylines stay for each visible direction.
             * The animated trace on top depends on mode:
             *   - tour / retour : one animated line, that direction's brand colour
             *   - both          : a single combined trace that cycles
             *                     tour → pause → retour → pause → loop
             *                     in a fusion colour, so it reads as one
             *                     continuous trace rather than two parallel
             *                     lines competing for attention.
             * `vector-effect: non-scaling-stroke` (via the className) keeps
             * stroke width constant through zoom. */}
            {group && (
              <GroupLines branches={visibleBranches} all={direction === 'both'} hubDirection={group.hub_direction} renderer={mapRenderer} traceRenderer={traceRenderer} />
            )}
            {!group && showTour && tourShape.length > 0 && (
              <Polyline
                positions={tourShape}
                pathOptions={{
                  color: '#3a4250',
                  weight: 5,
                  opacity: 0.85,
                  renderer: mapRenderer,
                  className: 'opentb-route-line',
                }}
              />
            )}
            {!group && showRetour && retourShape.length > 0 && (
              <Polyline
                positions={retourShape}
                pathOptions={{
                  color: '#3a4250',
                  weight: 5,
                  opacity: 0.85,
                  renderer: mapRenderer,
                  className: 'opentb-route-line',
                }}
              />
            )}
            {group ? null : direction === 'both' ? (
              tourShape.length > 0 && retourShape.length > 0 && (
                <CombinedAnimatedPolyline
                  tour={tourShape}
                  retour={retourShape}
                  renderer={traceRenderer}
                />
              )
            ) : (
              <>
                {direction === 'tour' && tourShape.length > 0 && (
                  <AnimatedPolyline shape={tourShape} direction="tour" renderer={traceRenderer} />
                )}
                {direction === 'retour' && retourShape.length > 0 && (
                  <AnimatedPolyline shape={retourShape} direction="retour" renderer={traceRenderer} />
                )}
              </>
            )}
            {visibleShape.length > 0 && (
              <FitBounds shape={visibleShape} />
            )}
            <MapClick onClick={foldPanel} />
            <RouteStops
              stops={routeStops}
              selectedId={selectedStop?.stop_id ?? null}
              onSelect={onSelectStop}
              color={lineStopColor(route?.class, route?.route_color)}
            />
            {liveCapable && (
              <VehicleMarkers
                vehicles={directionVehicles}
                selectedKey={vehicleKey(selectedVehicle)}
                onSelect={onSelectVehicle}
                tourShape={tourShape}
                retourShape={retourShape}
              />
            )}
            <UserMarker />
            <FlyToUser version={userVersion} tapVersion={tapVersion} />
            {focusVehicle && <FocusVehicle target={focusVehicle} sheetFolded={sheetMin} />}
          </MapContainer>
          </AfterPaint>
          <LocateError error={locateError} />
          {missingVehicle && (
            <div
              role="status"
              className="
                absolute left-1/2 -translate-x-1/2 top-4 z-[1100]
                w-max max-w-[calc(100%-2rem)] rounded-2xl px-4 py-2.5
                bg-[color:var(--color-surface)]
                border border-[color:var(--color-line)]
                shadow-[var(--shadow-pop)]
                text-[13px] leading-snug text-[color:var(--color-text-1)]
              "
            >
              {t('Vehicle {fleet} isn’t running on this line right now.', { fleet: missingVehicle })}
            </div>
          )}

        </div>

        <AlertsBar
          alerts={filteredAlerts}
          routeName={route?.route_short_name ?? ''}
          deviationStatus={route?.deviation_status ?? null}
          t={t}
          locale={locale}
        />
        {canLocate && (
          <button
            onClick={onLocateTap}
            aria-busy={locating || undefined}
            aria-label={userLoc ? t('Centre map on my location') : t('Find my location')}
            // Where the map page has it (measured from the bottom of the page,
            // under the alerts bar too): bottom-right, under the thumb
            // of the hand holding the phone, at the same height. On
            // phones an open stop or vehicle panel lifts it above the
            // sheet, as on the map page; on md+ the panel sits beside.
            className={`
              absolute right-4 z-[1000]
              ${(selectedStop || selectedVehicle) && sheetFull && !sheetMin ? 'max-md:hidden' : ''}
              ${(selectedStop || selectedVehicle) && !sheetMin
                ? 'bottom-[calc(60dvh+0.75rem)] md:bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'
                : 'bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'}
              w-12 h-12 rounded-full
              bg-[color:var(--color-surface)]
              border border-[color:var(--color-line)]
              text-[color:var(--color-primary)]
              hover:bg-[color:var(--color-surface-2)]
              aria-busy:cursor-progress
              shadow-[var(--shadow-pop)]
              flex items-center justify-center
              transition-colors
            `}
          >
            <CrosshairIcon spinning={locating} />
          </button>
        )}
      </main>

      {timetableOpen && route && timetableDirections.length > 0 && (
        <LineTimetable
          name={route.route_short_name}
          accent={timetableAccent(route)}
          directions={timetableDirections}
          initialDir={timetableStart.dir}
          initialStopId={timetableStart.stopId}
          metro={route.class === 'metro'}
          onClose={() => setTimetableOpen(false)}
        />
      )}

      {(selectedStop || selectedVehicle) && (
        <div
          className={`
            pointer-events-none md:pointer-events-auto
            absolute inset-x-0 bottom-0 z-[1100] md:z-auto
            max-md:flex max-md:flex-col max-md:justify-end
            ${sheetFull && !sheetMin ? 'max-md:top-0' : ''}
            md:relative md:inset-auto md:bottom-auto md:left-auto md:right-auto md:top-auto
            md:shrink-0 md:h-full
          `}
        >
          {selectedStop && (
            <ArrivalsPanel
              minimized={sheetMin}
              onMinimizedChange={setSheetMin}
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
              loading={arrivalsLoading}
              error={arrivalsError}
              data={arrivals}
              onPickVehicle={liveCapable ? pickListedVehicle : undefined}
              canPickVehicle={(line, fleet) => !!listedVehicle(line, fleet)}
              onClose={closePanel}
              dataUpdatedAt={arrivalsUpdatedAt}
              refreshMs={REFRESH_MS}
            />
          )}
          {selectedVehicle && (
            <VehicleInfoPanel
              minimized={sheetMin}
              onMinimizedChange={setSheetMin}
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
              vehicle={selectedVehicle}
              onClose={closePanel}
              dataUpdatedAt={vehiclesUpdatedAt}
              refreshMs={REFRESH_MS}
              showDirection={direction === 'both'}
              line={route?.route_short_name}
            />
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Map-corner wordmark (matches MapPage) ---------- */

function FloatingWordmark() {
  return (
    <div
      className="pointer-events-none absolute left-3 z-[1000]"
      style={{ top: '0.75rem' }}
    >
      <div className="
        pointer-events-auto
        flex items-center gap-3
        bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)]
        rounded-full
        pl-3 pr-4 py-1.5
        shadow-[var(--shadow-pop)]
      ">
        <Wordmark size="sm" />
      </div>
    </div>
  );
}

/* ---------- Direction toggle ---------- */

function DirectionToggle({
  value, onChange, disabled, tourLabel, retourLabel, t,
}: {
  value: Direction;
  onChange: (d: Direction) => void;
  disabled: boolean;
  // Terminal names per direction. Fall back to the generic
  // "Tour" / "Retour" labels when the route's stop data hasn't
  // arrived yet, or the array is empty.
  tourLabel?: string;
  retourLabel?: string;
  t: Translate;
}) {
  const btnBase =
    'min-h-[40px] desktop:min-h-0 px-4 py-2 desktop:py-1 rounded-full text-[12px] font-semibold ' +
    'transition-colors flex items-center gap-1.5 max-w-[140px] min-w-0';
  const btnActive =
    'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]';
  const btnIdle =
    'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]';
  // The row never gets wider than the screen: long terminal names shrink
  // and end in "…" (wider rows made phones shrink the whole page).
  return (
    <div
      className={`
        shrink-0 px-4 py-2.5
        bg-[color:var(--color-canvas-2)]
        border-b border-[color:var(--color-line-soft)]
        ${disabled ? 'opacity-50 pointer-events-none' : ''}
      `}
    >
      <div className="
        relative inline-flex items-center max-w-full
        bg-[color:var(--color-surface)] border border-[color:var(--color-line)]
        rounded-full p-1
      ">
        <button
          onClick={() => onChange('both')}
          className={`${btnBase} shrink-0 ${value === 'both' ? btnActive : btnIdle}`}
          title={t('Show both directions')}
        >
          <BothDirectionsIcon /> {t('Both')}
        </button>
        <button
          onClick={() => onChange('tour')}
          className={`${btnBase} ${value === 'tour' ? btnActive : btnIdle}`}
          title={tourLabel ? t('Toward {name}', { name: tourLabel }) : t('Tour')}
        >
          <ArrowRightIcon />
          <span className="truncate">{tourLabel ?? t('Tour')}</span>
        </button>
        <button
          onClick={() => onChange('retour')}
          className={`${btnBase} ${value === 'retour' ? btnActive : btnIdle}`}
          title={retourLabel ? t('Toward {name}', { name: retourLabel }) : t('Retour')}
        >
          <ArrowLeftIcon />
          <span className="truncate">{retourLabel ?? t('Retour')}</span>
        </button>
      </div>
    </div>
  );
}

/* ---------- Split line (M5): destinations and branches ---------- */

// The direction picker of a split line: everything, towards the end the
// branches share, or out to one branch's end. Two columns on phones (four
// buttons don't fit in a row), one row on wider screens.
function GroupDirectionToggle({
  value, onChange, disabled, group, t,
}: {
  value: Direction;
  onChange: (d: Direction) => void;
  disabled: boolean;
  group: RouteGroup;
  t: Translate;
}) {
  const btnBase =
    'min-h-[40px] desktop:min-h-0 px-3 py-2 desktop:py-1 rounded-full text-[12px] font-semibold ' +
    'transition-colors flex items-center justify-center gap-1.5 min-w-0';
  const btnActive =
    'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]';
  const btnIdle =
    'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]';
  const toHub = value === 'hub' || value === 'retour';
  const options: Array<{ key: Direction; on: boolean; label: string; title: string; icon: React.ReactNode }> = [
    { key: 'both', on: value === 'both', label: t('All'), title: t('Show every direction'), icon: <BothDirectionsIcon /> },
    { key: 'hub', on: toHub, label: group.hub, title: t('Toward {name}', { name: group.hub }), icon: <ArrowLeftIcon /> },
    ...(group.members ?? []).map((m) => ({
      key: `to-${m.route_id}` as Direction,
      // 'tour' (an older link): every branch out of the hub.
      on: value === `to-${m.route_id}` || value === 'tour',
      label: m.terminus,
      title: t('Toward {name}', { name: m.terminus }),
      icon: <ArrowRightIcon />,
    })),
  ];
  return (
    <div
      className={`
        shrink-0 px-4 py-2.5
        bg-[color:var(--color-canvas-2)]
        border-b border-[color:var(--color-line-soft)]
        ${disabled ? 'opacity-50 pointer-events-none' : ''}
      `}
    >
      <div className="
        grid grid-cols-2 gap-1 md:inline-flex md:items-center
        bg-[color:var(--color-surface)] border border-[color:var(--color-line)]
        rounded-[22px] md:rounded-full p-1
      ">
        {options.map((o) => (
          <button
            key={o.key}
            onClick={() => onChange(o.key)}
            aria-pressed={o.on}
            className={`${btnBase} ${o.on ? btnActive : btnIdle}`}
            title={o.title}
          >
            {o.icon}
            <span className="truncate">{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// A split line's branch directions on the map: the grey line under each,
// and the trace over it. Showing everything, each branch runs its trip
// out and back in the combined colour; otherwise out in the outbound
// colour, towards the hub in the inbound one.
function GroupLines({
  branches, all, hubDirection, renderer, traceRenderer,
}: {
  branches: Branch[];
  all: boolean;
  hubDirection: 0 | 1;
  renderer: L.Renderer;
  traceRenderer: L.Renderer;
}) {
  const pairs = useMemo(() => {
    const ids = [...new Set(branches.map((b) => b.routeId))];
    return ids.map((id) => ({
      id,
      out: branches.find((b) => b.routeId === id && b.dir !== hubDirection)?.shape ?? [],
      back: branches.find((b) => b.routeId === id && b.dir === hubDirection)?.shape ?? [],
    }));
  }, [branches, hubDirection]);
  return (
    <>
      {branches.filter((b) => b.shape.length > 0).map((b) => (
        <Polyline
          key={`grey-${b.routeId}-${b.dir}`}
          positions={b.shape}
          pathOptions={{ color: '#3a4250', weight: 5, opacity: 0.85, renderer, className: 'opentb-route-line' }}
        />
      ))}
      {all
        ? pairs.map((p) => (
            <CombinedAnimatedPolyline key={`trace-${p.id}`} tour={p.out} retour={p.back} renderer={traceRenderer} />
          ))
        : branches.filter((b) => b.shape.length > 1).map((b) => (
            <AnimatedPolyline
              key={`trace-${b.routeId}-${b.dir}`}
              shape={b.shape}
              direction={b.dir === hubDirection ? 'retour' : 'tour'}
              renderer={traceRenderer}
            />
          ))}
    </>
  );
}

/* ---------- Animated trace polyline ---------- */

// Imperative, bypassing react-leaflet: one L.polyline whose points are
// replaced with `setLatLngs` as it grows, in step with
// Leaflet's own update cycle. Driving it through React state let a
// commit land between Leaflet's zoom-start CSS transform and its
// post-zoom reprojection ("wrong place, then snap").
//
// The trace grows by distance, not by vertex, so it keeps an even pace
// through curves (dense vertices) and straights (sparse ones), and it
// takes TRACE_MS end to end on any line.
const TOUR_TRACE = '#33AA44';
const RETOUR_TRACE = '#5DD3FA';

function AnimatedPolyline({
  shape, direction, renderer,
}: {
  shape: LatLon[]; direction: Direction; renderer: L.Renderer;
}) {
  const map = useMap();

  useEffect(() => {
    if (shape.length < 2) return;
    const color = direction === 'tour' ? TOUR_TRACE : RETOUR_TRACE;
    const poly = L.polyline([], {
      color,
      weight: 4,
      opacity: 1,
      renderer,
    }).addTo(map);

    const cum = arcLengths(shape);
    const stop = runTrace(map, (ms) => {
      const f = Math.min(1, ms / TRACE_MS);
      poly.setLatLngs(partialPath(shape, cum, f) as L.LatLngExpression[]);
      return f < 1;
    }, () => poly.setLatLngs([]));

    return () => {
      stop();
      map.removeLayer(poly);
    };
  }, [shape, direction, map, renderer]);

  return null;
}

// Variant for `both` direction mode. Two L.polylines, tour and retour,
// drawn in sequence and shown together until the cycle resets:
//   1. tour grows from start to end
//   2. retour grows, tour stays fully drawn alongside
//   3. once retour reaches its end, TRACE_PAUSE_MS pause, then BOTH
//      clear and the cycle restarts
// Each direction takes TRACE_MS, as when it's shown alone, so the pair
// takes twice that.
// Two separate polylines (not one concatenated path) so there's no
// spurious straight segment connecting tour-end → retour-start across
// the map.
// The tour half is drawn in the tour green, the retour half in the
// retour light blue, so "both" reads as the two directions one after the
// other.
function CombinedAnimatedPolyline({
  tour, retour, renderer,
}: {
  tour: LatLon[]; retour: LatLon[]; renderer: L.Renderer;
}) {
  const map = useMap();

  useEffect(() => {
    if (tour.length < 2 && retour.length < 2) return;
    const opts: L.PolylineOptions = {
      weight: 4,
      opacity: 1,
      renderer,
    };
    // Each half in its own direction's colour, as when shown alone.
    const tourPoly = L.polyline([], { ...opts, color: TOUR_TRACE }).addTo(map);
    const retourPoly = L.polyline([], { ...opts, color: RETOUR_TRACE }).addTo(map);

    const tourCum = arcLengths(tour);
    const retourCum = arcLengths(retour);
    const tourMs = tour.length >= 2 ? TRACE_MS : 0;
    const retourMs = retour.length >= 2 ? TRACE_MS : 0;

    const stop = runTrace(map, (ms) => {
      if (tourMs) {
        tourPoly.setLatLngs(partialPath(tour, tourCum, Math.min(1, ms / tourMs)) as L.LatLngExpression[]);
      }
      if (retourMs && ms > tourMs) {
        retourPoly.setLatLngs(partialPath(retour, retourCum, Math.min(1, (ms - tourMs) / retourMs)) as L.LatLngExpression[]);
      }
      return ms < tourMs + retourMs;
    }, () => {
      tourPoly.setLatLngs([]);
      retourPoly.setLatLngs([]);
    });

    return () => {
      stop();
      map.removeLayer(tourPoly);
      map.removeLayer(retourPoly);
    };
  }, [tour, retour, map, renderer]);

  return null;
}

// Drives a trace: `draw(ms)` runs every TRACE_FRAME_MS with the time
// since the cycle began and returns false once the cycle is drawn; then,
// after TRACE_PAUSE_MS, `reset()` clears it and the cycle starts over.
// The clock stands still during a zoom (Leaflet reprojects at zoomend),
// while the map is dragged (the drag gets the phone to itself) and while
// the tab is hidden, so the trace picks up where it was.
// Returns the stop function.
function runTrace(map: L.Map, draw: (ms: number) => boolean, reset: () => void): () => void {
  let elapsed = 0;
  let last: number | null = null;
  let busy = false;
  let cancel = () => {};
  // Off the map while it zooms: Leaflet stretches a canvas then, and the
  // trace would swell. `moveend` comes after a zoom too.
  const onZoomStart = () => { busy = true; reset(); };
  const onMoveStart = () => { busy = true; };
  const onMoveEnd = () => { busy = false; };
  map.on('zoomstart', onZoomStart);
  map.on('movestart', onMoveStart);
  map.on('moveend', onMoveEnd);

  const frame = (now: number) => {
    // Cap the step so a frame after a hidden tab doesn't jump ahead.
    const dt = last == null ? 0 : Math.min(now - last, 100);
    last = now;
    if (busy) { cancel = frameIn(TRACE_FRAME_MS, frame); return; }
    elapsed += dt;
    if (draw(elapsed)) { cancel = frameIn(TRACE_FRAME_MS, frame); return; }
    cancel = frameIn(TRACE_PAUSE_MS, (at) => {
      reset();
      elapsed = 0;
      last = null;
      frame(at);
    });
  };
  cancel = frameIn(0, frame);

  return () => {
    map.off('zoomstart', onZoomStart);
    map.off('movestart', onMoveStart);
    map.off('moveend', onMoveEnd);
    cancel();
  };
}

// Cumulative distance along `shape` at each vertex, in equirectangular
// metres (exact enough within a city).
function arcLengths(shape: LatLon[]): number[] {
  const out = [0];
  for (let i = 1; i < shape.length; i++) {
    const [la0, lo0] = shape[i - 1], [la1, lo1] = shape[i];
    const kx = 111_320 * Math.cos((((la0 + la1) / 2) * Math.PI) / 180);
    out.push(out[i - 1] + Math.hypot((lo1 - lo0) * kx, (la1 - la0) * 110_540));
  }
  return out;
}

// The first `frac` (0..1) of `shape` by distance, ending on the exact
// point between two vertices.
function partialPath(shape: LatLon[], cum: number[], frac: number): LatLon[] {
  const total = cum[cum.length - 1];
  if (frac >= 1 || total <= 0) return shape;
  const target = frac * total;
  let lo = 1, hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid + 1; else hi = mid;
  }
  const seg = cum[lo] - cum[lo - 1];
  const f = seg > 0 ? (target - cum[lo - 1]) / seg : 0;
  const a = shape[lo - 1], b = shape[lo];
  return [...shape.slice(0, lo), [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]];
}

// Fits the map to the route's shape ONCE per page mount, the first time
// shape data is available. Direction toggles do NOT re-fit — the user's
// pan/zoom position is preserved across tour/retour/both switches; the
// caller controls fitBounds.
function FitBounds({ shape }: { shape: LatLon[] }) {
  const map = useMap();
  const hasFitted = useRef(false);
  useEffect(() => {
    if (hasFitted.current) return;
    if (shape.length < 2) return;
    map.fitBounds(L.latLngBounds(shape.map(([la, lo]) => L.latLng(la, lo))), {
      // No flight: the map was covered until now, and flying loaded the
      // whole city's tiles first.
      padding: [40, 40], animate: false,
    });
    hasFitted.current = true;
  }, [shape, map]);
  return null;
}

/* ---------- Stops along the route ---------- */

function ensureStopsPane(map: L.Map) {
  if (!map.getPane('opentb-stops')) {
    const pane = map.createPane('opentb-stops');
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'auto';
  }
}

// HTML divIcons rather than L.circleMarker so the stops zoom-animate
// the same way the vehicle markers do: each dot is a DOM element in
// the marker pane, and during zoom Leaflet applies one CSS transform
// to the whole pane — the browser interpolates smoothly on the GPU
// and the dots glide rather than getting redrawn frame-by-frame
// through Leaflet's renderer code path (which is what made the SVG /
// canvas circleMarker version look clunky against the vehicles).
// The route's mode colour, as on the catalog map's stop outlines;
// regional (purple) bus lines keep their purple.
// The timetable wears the line's own colour, as its badge does (the
// regional buses' purple, M1's yellow), else its mode's.
function timetableAccent(route: Route): string {
  if (route.class === 'metro') {
    const m = /^M\d+/i.exec(route.route_short_name)?.[0].toUpperCase();
    if (m && m in METRO_LINE_COLOR) return METRO_LINE_COLOR[m as keyof typeof METRO_LINE_COLOR];
  }
  const own = route.route_color?.replace('#', '') ?? '';
  return /^[0-9a-f]{6}$/i.test(own) ? `#${own}` : lineStopColor(route.class, route.route_color);
}

function lineStopColor(cls: string | undefined, routeColor: string | undefined): string {
  // A metro line's stops wear its Metrorex colour (api.ts swaps it in).
  if (cls === 'metro' && /^#?[0-9a-f]{6}$/i.test(routeColor ?? '')) return `#${routeColor!.replace('#', '')}`;
  return lineModeColor(cls, routeColor) ?? PLACE_COLOR.surface;
}

function RouteStops({
  stops, selectedId, onSelect, color,
}: {
  stops: Stop[];
  selectedId: Stop['stop_id'] | null;
  onSelect: (s: Stop) => void;
  // Outline colour: the route's mode colour (lineStopColor).
  color: string;
}) {
  const map = useMap();
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markersById = useRef(new Map<string, L.Marker>());

  // The dots' size follows the zoom, as on the main map.
  useEffect(() => {
    ensureStopsPane(map);
    const pane = map.getPane('opentb-stops')!;
    const scale = () => pane.style.setProperty('--stop-scale', String(stopScale(map.getZoom())));
    scale();
    map.on('zoomend', scale);
    return () => { map.off('zoomend', scale); };
  }, [map]);

  useEffect(() => {
    ensureStopsPane(map);
    if (layerRef.current) {
      map.removeLayer(layerRef.current);
      markersById.current.clear();
    }
    if (stops.length === 0) return;
    const group = L.layerGroup();
    for (const s of stops) {
      const m = L.marker([s.stop_lat, s.stop_lon], {
        icon: stopIcon(false, color),
        pane: 'opentb-stops',
        // Faster reaction than the default 250 ms.
        riseOnHover: false,
        keyboard: false,
      });
      // As text: the name comes from upstream data, and Leaflet puts a
      // string tooltip in as HTML.
      const tip = document.createElement('span');
      tip.textContent = s.stop_name || '';
      m.bindTooltip(tip, {
        direction: 'top',
        offset: [0, -11],
        opacity: 0.95,
        className: 'opentb-stop-tooltip',
      });
      m.on('click', (e) => tapThenAct(map, e, () => onSelect(s)));
      group.addLayer(m);
      markersById.current.set(String(s.stop_id), m);
    }
    group.addTo(map);
    layerRef.current = group;
    return () => {
      if (layerRef.current) map.removeLayer(layerRef.current);
      layerRef.current = null;
      markersById.current.clear();
    };
  }, [stops, map, onSelect, color]);

  useEffect(() => {
    for (const [id, m] of markersById.current) {
      const isSel = String(id) === String(selectedId);
      m.setIcon(stopIcon(isSel, color));
      if (isSel) m.setZIndexOffset(1000);
      else m.setZIndexOffset(0);
    }
  }, [selectedId, color, stops]);

  return null;
}

// Clicks on the map background close the open panel (stop and vehicle
// markers don't bubble their clicks here).
function MapClick({ onClick }: { onClick: () => void }) {
  useMapEvents({ click: onClick });
  return null;
}

// Default = 18 px light circle ringed in the route's colour, selected =
// 28 px filled with that colour, both drawn smaller as the map zooms out
// (--stop-scale, set by RouteStops from stopScale); the click target
// stays the full icon. iconAnchor centers the dot exactly
// on the stop's lat/lng. The styling could live in styles.css but
// keeping it inline avoids a class swap on each setIcon call.
function stopIcon(selected: boolean, color: string): L.DivIcon {
  const size = selected ? 28 : 18;
  const border = selected ? 4 : 3;
  const fill = selected ? color : '#ECEEF2';
  const ring = selected ? '#ECEEF2' : color;
  const html = `<div style="
    width: ${size}px;
    height: ${size}px;
    border-radius: 50%;
    background: ${fill};
    border: ${border}px solid ${ring};
    box-sizing: border-box;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
    transform: scale(var(--stop-scale, 1));
    transition: width 120ms ease, height 120ms ease, background 120ms ease;
  "></div>`;
  return L.divIcon({
    html,
    className: 'opentb-stop-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

/* ---------- Vehicle markers ---------- */

function vehicleKey(v: RouteVehicle | null): string | null {
  if (!v) return null;
  return `${v.id}`;
}

const routeVehicleKey = (v: RouteVehicle) => String(v.id);

function VehicleMarkers({
  vehicles, selectedKey, onSelect, tourShape, retourShape,
}: {
  vehicles: RouteVehicle[];
  selectedKey: string | null;
  onSelect: (v: RouteVehicle) => void;
  // Route polylines per direction, to face each vehicle the way it travels.
  tourShape: LatLon[];
  retourShape: LatLon[];
}) {
  const shapeOf = useCallback(
    (v: RouteVehicle) => (v.direction === 0 ? tourShape : retourShape),
    [tourShape, retourShape],
  );
  useVehicleMarkers(vehicles, routeVehicleKey, selectedKey, onSelect, 0, shapeOf);
  return null;
}


/* ---------- Alerts bar ---------- */

function AlertsBar({
  alerts, routeName, deviationStatus, t, locale,
}: {
  alerts: Alert[] | null;
  routeName: string;
  t: Translate;
  locale: string;
  // Combined deviation verdict for this route (geometry + alert classifier).
  // Drives the trailing DeviationTag and the colour of the status dot.
  deviationStatus: DeviationStatus | null;
}) {
  const [open, setOpen] = useState(false);
  if (alerts === null) return null;

  if (alerts.length === 0) {
    return (
      <div className="
        shrink-0 flex items-center gap-2.5
        bg-[color:var(--color-canvas-2)]
        border-t border-[color:var(--color-line-soft)]
        px-4 py-2.5
        text-[12px] text-[color:var(--color-text-2)]
      ">
        <span className="w-2 h-2 rounded-full bg-[color:var(--color-ok)]" />
        {t('Line {name} is running normally.', { name: routeName })}
      </div>
    );
  }

  const deviated =
    deviationStatus === 'confirmed_deviated' || deviationStatus === 'likely_deviated';
  const dotColor = deviated ? 'var(--color-danger)' : 'var(--color-warn)';

  return (
    <div className="shrink-0 bg-[color:var(--color-canvas-2)] border-t border-[color:var(--color-line-soft)]">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-4 py-2.5"
      >
        <span
          className="w-2 h-2 rounded-full"
          style={{ background: dotColor }}
        />
        <span className="text-[13px] font-semibold text-[color:var(--color-text-1)]">
          {t(alerts.length === 1 ? '{n} alert on line {name}' : '{n} alerts on line {name}',
            { n: alerts.length, name: routeName })}
        </span>
        {deviationStatus && <DeviationTag status={deviationStatus} />}
        <span className="ml-auto text-[12px] text-[color:var(--color-text-3)]">
          {open ? t('Hide') : t('Show')}
        </span>
      </button>
      {open && (
        <div className="opentb-scroll px-4 pb-4 max-h-64 overflow-y-auto space-y-2.5 border-t border-[color:var(--color-line-soft)] pt-3">
          {alerts.map((a) => {
            // STB's titles are cut at 65 characters: show the full sentence.
            const { headline, rest } = alertText(a);
            return (
            <article key={a.id} className="card p-3">
              <h3 className="text-[13px] font-semibold text-[color:var(--color-text-1)]">{headline}</h3>
              {Array.isArray(a.lines) && a.lines.length > 0 && (
                <ul className="flex flex-wrap items-center gap-1.5 mt-2 list-none">
                  {a.lines.map((l) => (
                    <li key={l.name}>
                      <LineTag name={l.name} color={l.color} size="sm" />
                    </li>
                  ))}
                </ul>
              )}
              {rest === null && a.message && (
                <div
                  className="prose-opentb mt-2 text-[12px]"
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(a.message) }}
                />
              )}
              {rest && <p className="prose-opentb mt-2 text-[12px]">{rest}</p>}
              <p className="text-[11px] text-[color:var(--color-text-3)] mt-2">
                {formatRelativeDate(a.created_at, locale)}
              </p>
            </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ---------- Icons ---------- */

function ArrowRightIcon() {
  return (
    <svg className="shrink-0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg className="shrink-0" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

function BothDirectionsIcon() {
  return (
    <svg className="shrink-0" width="16" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 12h18M7 6l-4 6 4 6M17 6l4 6-4 6" />
    </svg>
  );
}

function TimetableIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 13.5h2M11 13.5h2M14.5 13.5h2M7.5 17h2M11 17h2" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}
