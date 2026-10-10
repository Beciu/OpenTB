import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView, type FocusTarget } from '../components/MapView';
import {
  MODE_COLOR, PLACE_COLOR, inServiceArea, isMetroLine, lineModeColor, metroLineOf, type StopMode,
} from '../components/mapConfig';
import { modeColor } from '../components/stopMarkers';
import { StopSearch } from '../components/StopSearch';
import { FavouritesButton } from '../components/FavouriteStops';
import type { Station } from '../lib/stopSearch';
import type { TransitSource } from '../components/DataSourceAttribution';
import { approachingVehicleKey, type ApproachingVehicle } from '../components/ApproachingVehiclesLayer';
import { ArrivalsPanel } from '../components/ArrivalsPanel';
import { VehicleInfoPanel } from '../components/VehicleInfoPanel';
import { TicketOfficePanel } from '../components/TicketOfficePanel';
import { TicketIcon, TicketsPanel } from '../components/TicketsPanel';
import { Wordmark } from '../components/Wordmark';
import { WeatherStrip } from '../components/WeatherStrip';
import { useMeasureTopBar, useWeatherFit } from '../lib/weatherFit';
import { saveLastWatch } from '../lib/acGuess';
import { fetchRouteShape, fetchStopArrivals, fetchStops, fetchTicketOffices } from '../api';
import { hasEta, visibleLines } from '../lib/arrivals';
import { useT, type Translate } from '../lib/i18n';
import { useSettings } from '../store';
import type { RouteShapeResponse, Stop, StopArrivalsResponse, TicketOffice, VehicleClass } from '../types';

// 'tickets' shows only ticket offices / machines; 'all' shows them too.
type VehicleFilter = 'all' | VehicleClass | 'tickets';
const FILTER_OPTIONS: Array<{ value: VehicleFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'metro', label: 'Metro' },
  { value: 'tram', label: 'Tram' },
  { value: 'trolleybus', label: 'Trolley' },
  { value: 'bus', label: 'Bus' },
  { value: 'tickets', label: 'Tickets' },
];

// The vehicle class a badge pick belongs to: a metro line is metro.
function modeClass(mode: StopMode): VehicleClass {
  return isMetroLine(mode) ? 'metro' : mode;
}

// Polls match info.stb's AVL cadence; the per-line vehicle fetch is
// the only thing that actually leaves the backend.
const ARRIVALS_REFRESH_MS = 10_000;

// The backend loads ticket offices from info.stb after it starts; until
// then the request can fail or time out, so retry a few times.
const TICKET_OFFICES_RETRY_MS = 15_000;
const TICKET_OFFICES_ATTEMPTS = 6;

// How soon an incomplete route shape (failed, degraded, a direction
// missing) is asked for again. See the shape cache in MapPage.
const SHAPE_RETRY_MS = 60_000;

function shapeComplete(s: RouteShapeResponse | null): boolean {
  return !!s && !s.degraded && s.tour.length > 1 && s.retour.length > 1;
}

// The newer shape, except where it lost a direction the older one had.
function mergeShapes(prev: RouteShapeResponse | null, next: RouteShapeResponse): RouteShapeResponse {
  if (!prev) return next;
  return {
    ...next,
    tour: next.tour.length > 1 ? next.tour : prev.tour,
    retour: next.retour.length > 1 ? next.retour : prev.retour,
  };
}

// Module-level so MapView's React.memo doesn't see a fresh array each render.
const CATALOG_DATA_SOURCES: TransitSource[] = ['info.stb', 'mo-bi', 'GTFS'];

export function MapPage() {
  const t = useT();
  const arrivalsSource = useSettings((s) => s.arrivalsSource);
  const arrivalsHorizonSec = useSettings((s) => s.arrivalsHorizonSec);
  // 0 when the approach overlay is turned off in Settings: no vehicles,
  // routes or following, only the stop.
  const mapApproach = useSettings((s) => s.mapApproach);
  const mapVehiclesPerLine = useSettings((s) => (s.mapApproach ? s.mapVehiclesPerLine : 0));
  const weatherHours = useSettings((s) => s.weatherHours);
  const weatherFit = useWeatherFit((s) => s.fit);
  const searchCompact = useWeatherFit((s) => s.searchCompact);
  const [stops, setStops] = useState<Stop[]>([]);
  const [vehicleFilter, setVehicleFilter] = useState<VehicleFilter>('all');
  const [selected, setSelected] = useState<Stop | null>(null);
  // The arrivals sheet folded away by the user (dragged down on phones,
  // into its strip on desktop). Every newly picked stop opens it again.
  const [sheetMin, setSheetMin] = useState(false);
  // Set at the first fold for a stop: the map re-fits once to the room
  // the folded sheet leaves, and keeps that fit; later folds and unfolds
  // leave the map alone. A new stop starts over.
  const [fitFolded, setFitFolded] = useState(false);
  const selectedStopId = selected?.stop_id ?? null;
  useEffect(() => { setSheetMin(false); setFitFolded(false); }, [selectedStopId]);
  const foldSheet = useCallback((m: boolean) => {
    setSheetMin(m);
    if (m && !fitFolded) {
      setFitFolded(true);
      setFollowKey((k) => k + 1);
    }
  }, [fitFolded]);
  // A mode picked from the selected stop's badges on the map: the panel
  // and the map then show only that mode's vehicles. Null = all.
  const [selectedMode, setSelectedMode] = useState<StopMode | null>(null);
  // Mutually exclusive with the stop arrivals panel — clicking a vehicle
  // replaces the arrivals panel, closing it brings the arrivals back.
  const [selectedVehicle, setSelectedVehicle] = useState<ApproachingVehicle | null>(null);
  const [ticketOffices, setTicketOffices] = useState<TicketOffice[]>([]);
  // Mutually exclusive with a selected stop.
  const [selectedOffice, setSelectedOffice] = useState<TicketOffice | null>(null);
  // The ways to buy a ticket (TicketsPanel), from the ticket button on the
  // map or from a ticket office's panel; over an office it steps back to it.
  const [ticketsOpen, setTicketsOpen] = useState(false);
  const [arrivals, setArrivals] = useState<StopArrivalsResponse | null>(null);
  // True while `arrivals` is only the stop's timetable, shown while the
  // live times load (see the arrivals effect).
  const [timetableOnly, setTimetableOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [arrivalsError, setArrivalsError] = useState<string | null>(null);
  const [dataUpdatedAt, setDataUpdatedAt] = useState<number | null>(null);
  // Primitive lat/lon (not a {lat,lon} object) so React setState
  // bails on unchanged coordinates from watchPosition.
  const [userLat, setUserLat] = useState<number | null>(null);
  const [userLon, setUserLon] = useState<number | null>(null);
  const userLoc = useMemo(
    () => (userLat == null || userLon == null ? null : { lat: userLat, lon: userLon }),
    [userLat, userLon],
  );
  // A fix outside the map's pan limit counts as no position: there is
  // nowhere on the map to put the dot, and nothing near it to rank or
  // frame. Flying "to the user" then shows the whole city (FlyToUser).
  const setUserLoc = (p: { lat: number; lon: number } | null) => {
    if (p == null || !inServiceArea(p.lat, p.lon)) { setUserLat(null); setUserLon(null); return; }
    setUserLat(p.lat); setUserLon(p.lon);
  };
  const [userVersion, setUserVersion] = useState(0);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  // Every pick of a stop or mode, even the one already selected, puts the
  // map back to following its approaching vehicles (MapView).
  const [followKey, setFollowKey] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  // The map recentres itself on the first fix of each visit once the
  // permission is already granted — no second tap on the locate button
  // after the very first grant. Only the first fix: later watchPosition
  // updates must not yank the map back while the user is panning.
  const autoCentredRef = useRef(false);
  const centreOnFirstFix = useCallback(() => {
    if (autoCentredRef.current) return;
    autoCentredRef.current = true;
    setUserVersion((v) => v + 1);
  }, []);
  const [locating, setLocating] = useState(false);
  // True once we know geolocation can't deliver — permission denied or
  // the API exists but the platform has no location provider.
  const [geoUnavailable, setGeoUnavailable] = useState(false);
  const geoSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  const watchIdRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchStops()
      .then((d) => !cancelled && setStops(d))
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = (attempt: number) => {
      fetchTicketOffices()
        .then((d) => !cancelled && setTicketOffices(d))
        .catch(() => {
          if (!cancelled && attempt + 1 < TICKET_OFFICES_ATTEMPTS) {
            timer = setTimeout(() => load(attempt + 1), TICKET_OFFICES_RETRY_MS);
          }
        });
    };
    load(0);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, []);

  // Filter stops by the selected vehicle class. 'all' is a passthrough;
  // for a specific class we keep only stops whose `classes` array
  // includes it. Stops without `classes` (older backend response) fall
  // through as "unknown" — show them on 'all' but hide on any specific
  // filter, since we can't claim they serve that vehicle type.
  const visibleStops = useMemo(() => {
    if (vehicleFilter === 'all') return stops;
    if (vehicleFilter === 'tickets') return [];
    return stops.filter((s) => s.classes?.includes(vehicleFilter));
  }, [stops, vehicleFilter]);
  const visibleOffices = useMemo(
    () => (vehicleFilter === 'all' || vehicleFilter === 'tickets' ? ticketOffices : []),
    [ticketOffices, vehicleFilter],
  );

  // Clean up any watch on unmount.
  useEffect(() => () => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  // Up-front check: if permission is already denied OR if a granted
  // permission proves not to deliver a position (ungoogled-chromium
  // case), mark geolocation unavailable so the button never renders.
  // We only probe when permission is already `granted` — that doesn't
  // trigger the OS permission prompt. `prompt` keeps the button alive
  // so the user can grant permission via their first click.
  // Up-front: probe permissions to decide whether to show the locate-me
  // button without prompting. Also silently verify granted permissions
  // actually deliver — some browsers expose the API without a provider
  // and every call would otherwise just time out.
  useEffect(() => {
    if (!geoSupported) return;
    const perms = (navigator as Navigator & {
      permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> }
    }).permissions;
    if (!perms?.query) return;
    let cancelled = false;
    let status: PermissionStatus | null = null;
    let detachListener: (() => void) | null = null;
    perms.query({ name: 'geolocation' as PermissionName }).then((res) => {
      if (cancelled) return;
      status = res;
      const onChange = () => {
        if (cancelled) return;
        if (res.state === 'denied') setGeoUnavailable(true);
        else if (res.state === 'granted') setGeoUnavailable(false);
      };
      if (typeof res.addEventListener === 'function') {
        res.addEventListener('change', onChange);
        detachListener = () => res.removeEventListener('change', onChange);
      }

      if (res.state === 'denied') {
        setGeoUnavailable(true);
      } else if (res.state === 'granted') {
        navigator.geolocation.getCurrentPosition(
          (p) => {
            if (cancelled) return;
            setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
            centreOnFirstFix();
            if (watchIdRef.current == null) {
              watchIdRef.current = navigator.geolocation.watchPosition(
                (pp) => setUserLoc({ lat: pp.coords.latitude, lon: pp.coords.longitude }),
                () => undefined,
                { enableHighAccuracy: false, maximumAge: 30_000, timeout: 10_000 },
              );
            }
          },
          () => {
            if (cancelled) return;
            setGeoUnavailable(true);
          },
          { enableHighAccuracy: false, timeout: 4_000, maximumAge: 60_000 },
        );
      }
      // state === 'prompt' → leave button visible, await user click.
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (detachListener) detachListener();
      if (status) status.onchange = null;
    };
  }, [geoSupported, centreOnFirstFix]);

  const requestLocation = () => {
    if (!geoSupported) return;
    setLocating(true);

    const onSuccess = (p: GeolocationPosition) => {
      setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
      autoCentredRef.current = true;
      setUserVersion((v) => v + 1);
      setLocating(false);
      if (watchIdRef.current == null) {
        watchIdRef.current = navigator.geolocation.watchPosition(
          (pp) => setUserLoc({ lat: pp.coords.latitude, lon: pp.coords.longitude }),
          () => undefined,
          { enableHighAccuracy: false, maximumAge: 30_000, timeout: 10_000 },
        );
      }
    };

    const giveUp = () => {
      setLocating(false);
      setGeoUnavailable(true);
    };

    // Try high-accuracy first; on non-permission failures retry coarse
    // before giving up. Some Chromium builds only route the coarse
    // path through their OS resolver.
    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === 1) {
          giveUp();
          return;
        }
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          giveUp,
          { enableHighAccuracy: false, timeout: 8_000, maximumAge: 60_000 },
        );
      },
      { enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000 },
    );
  };

  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    controllerRef.current?.abort();
    if (!selected) {
      setArrivals(null); setArrivalsError(null); setLoading(false);
      setDataUpdatedAt(null); setTimetableOnly(false);
      return;
    }
    // Drop stale data so the panel skeletons rather than showing the
    // previous stop's arrivals during the in-flight fetch.
    setArrivals(null);
    setTimetableOnly(false);
    setArrivalsError(null);
    setDataUpdatedAt(null);

    // setTimeout chain anchored to response time, so the bar's full
    // drain is honoured before the next tick fires. The next tick
    // fires the moment the bar empties (refresh = bar end).
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let first = true;
    const tick = async () => {
      if (cancelled) return;
      const c = new AbortController();
      controllerRef.current = c;
      setLoading(true); setArrivalsError(null);
      // The live times take the backend seconds at a busy stop (one
      // info.stb call per line), the timetable a few milliseconds. So on
      // opening a stop the timetable is asked for too and shown until
      // the live reply lands, with the lines' routes loading behind it.
      let liveIn = false;
      if (first && arrivalsSource === 'both') {
        fetchStopArrivals(String(selected.stop_id), {
          source: 'schedule',
          horizonSec: arrivalsHorizonSec,
          classes: vehicleFilter === 'all' || vehicleFilter === 'tickets' ? undefined : [vehicleFilter],
          signal: c.signal,
        })
          .then((data) => {
            if (liveIn || c.signal.aborted || cancelled) return;
            setArrivals(data);
            setTimetableOnly(true);
          })
          .catch(() => { /* the live reply still comes */ });
      }
      first = false;
      try {
        const data = await fetchStopArrivals(String(selected.stop_id), {
          source: arrivalsSource,
          horizonSec: arrivalsHorizonSec,
          // Live entries get lat/lon so we can render approaching
          // vehicles on the map. The side panel ignores them.
          withPositions: true,
          // 'all' = no filter; anything else restricts both the panel
          // and the per-line upstream vehicle fetches server-side.
          classes: vehicleFilter === 'all' || vehicleFilter === 'tickets' ? undefined : [vehicleFilter],
          signal: c.signal,
        });
        liveIn = true;
        if (!c.signal.aborted && !cancelled) {
          setArrivals(data);
          setTimetableOnly(false);
          setDataUpdatedAt(Date.now());
        }
      } catch (err) {
        if (!c.signal.aborted && !cancelled) setArrivalsError((err as Error).message);
      } finally {
        if (!c.signal.aborted && !cancelled) {
          setLoading(false);
          timer = setTimeout(tick, ARRIVALS_REFRESH_MS);
        }
      }
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [selected, arrivalsSource, arrivalsHorizonSec, vehicleFilter]);

  // What the panel shows: everything, or only the mode picked from the
  // stop's badges (filtered here rather than refetched, so switching
  // mode doesn't blank the panel).
  const shownArrivals = useMemo(
    () => (arrivals && selectedMode
      ? { ...arrivals, lines: arrivals.lines.filter((L) => (isMetroLine(selectedMode) ? metroLineOf(L.name) === selectedMode : L.class === selectedMode)) }
      : arrivals),
    [arrivals, selectedMode],
  );

  // What the AC tab uses to guess which vehicle you boarded (lib/acGuess):
  // the live vehicles coming to the stop you are watching, saved on this
  // device at every live refresh, so it survives closing the app as the
  // vehicle pulls in. Follows the mode picked from the stop's badges.
  useEffect(() => {
    if (!shownArrivals || timetableOnly) return;
    saveLastWatch({
      at: Date.now(),
      stopId: shownArrivals.stop.stop_id,
      vehicles: shownArrivals.lines.flatMap((L) => L.vehicles_upcoming
        .filter((e) => e.is_live && e.fleet && e.arriving_time != null)
        .map((e) => ({ fleet: e.fleet!, routeId: String(L.id), routeName: L.name, cls: L.class, eta: e.arriving_time! }))),
    });
  }, [shownArrivals, timetableOnly]);

  // The lines the arrivals panel shows. The map follows the panel, so
  // the two can never contradict each other.
  const panelLines = useMemo(() => visibleLines(shownArrivals), [shownArrivals]);

  // Shape cache shared with StopApproachPolylines. Lives here so it
  // survives stop re-clicks. A shape that came back failed, degraded or
  // with a direction missing is asked for again after SHAPE_RETRY_MS:
  // cached for good, one throttled reply left a line without approach
  // paths until the page was reloaded. Each direction keeps the best
  // copy seen, so a worse retry never erases a good one. Requests are
  // not cancelled when the arrivals refresh, only when the page goes.
  const shapeCacheRef = useRef<Map<string, { shape: RouteShapeResponse | null; at: number }>>(new Map());
  const shapeInflightRef = useRef<Set<string>>(new Set());
  const shapeAbortRef = useRef<AbortController | null>(null);
  const [shapesVersion, setShapesVersion] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    shapeAbortRef.current = ctrl;
    return () => ctrl.abort();
  }, []);
  useEffect(() => {
    if (mapVehiclesPerLine === 0) return;
    const now = Date.now();
    for (const line of panelLines) {
      const id = String(line.id);
      const hit = shapeCacheRef.current.get(id);
      if (shapeInflightRef.current.has(id) || (hit && (shapeComplete(hit.shape) || now - hit.at < SHAPE_RETRY_MS))) continue;
      shapeInflightRef.current.add(id);
      fetchRouteShape(id, shapeAbortRef.current?.signal)
        .then((res) => {
          const prev = shapeCacheRef.current.get(id)?.shape ?? null;
          shapeCacheRef.current.set(id, { shape: mergeShapes(prev, res), at: Date.now() });
        })
        .catch(() => {
          const prev = shapeCacheRef.current.get(id)?.shape ?? null;
          shapeCacheRef.current.set(id, { shape: prev, at: Date.now() });
        })
        .finally(() => {
          shapeInflightRef.current.delete(id);
          if (!shapeAbortRef.current?.signal.aborted) setShapesVersion((v) => v + 1);
        });
    }
  }, [panelLines, mapVehiclesPerLine]);
  const getShape = useCallback(
    (routeId: string): RouteShapeResponse | null => shapeCacheRef.current.get(routeId)?.shape ?? null,
    [],
  );

  // Cap per line by `mapVehiclesPerLine`; live entries come pre-sorted
  // ETA-ascending from the backend so taking the first N keeps the
  // closest. Past-stop vehicles intentionally stay in the list — they
  // disappear once the upstream drops them.
  //
  // Only vehicles the arrivals panel lists get a marker (same lines,
  // same entries): a vehicle drawn beside "No active service at this
  // stop" — and an approach path leading to it — is just confusing.
  const approachingVehicles = useMemo<ApproachingVehicle[]>(() => {
    if (!arrivals || mapVehiclesPerLine === 0) return [];
    const out: ApproachingVehicle[] = [];
    for (const line of panelLines) {
      // direction=0 (tour) is the default for unspecified; drives the
      // marker flip on retour and which polyline half to project on.
      const dir: 0 | 1 = line.direction === 1 ? 1 : 0;
      const lineColor = lineModeColor(line.class, line.color)
        ?? (/^#?[0-9a-f]{6}$/i.test(line.color) ? `#${line.color.replace('#', '')}` : MODE_COLOR.bus);
      let taken = 0;
      for (const e of line.vehicles_upcoming) {
        if (taken >= mapVehiclesPerLine) break;
        if (!e.is_live || !hasEta(e) || e.lat == null || e.lon == null || !e.fleet) continue;
        out.push({
          fleet: e.fleet,
          lat: e.lat,
          lon: e.lon,
          route_id: String(line.id),
          route_name: line.name,
          line_color: lineColor,
          class: line.class,
          model: e.model || '',
          direction: dir,
          passenger_sensor: e.passenger_sensor,
          on_board: e.on_board,
          ac: e.ac,
        });
        taken++;
      }
    }
    return out;
  }, [arrivals, panelLines, mapVehiclesPerLine]);

  // Regular (day) buses done for the night at this stop: no regular bus
  // line has anything left in its timetable within the look-ahead window.
  // Night lines may then borrow shades of the regular bus blue on the map
  // (lib/lineShades), as no regular bus can turn up to be confused with.
  const nightBorrowsBus = useMemo(() => !!arrivals && !arrivals.lines.some((l) =>
    l.class === 'bus' && lineModeColor(l.class, l.color) === MODE_COLOR.bus && l.vehicles_upcoming.length > 0,
  ), [arrivals]);

  const handleVehicleSelect = useCallback((v: ApproachingVehicle) => {
    setSelectedVehicle(v);
  }, []);

  // Each poll: re-bind to the freshest snapshot so the open panel
  // tracks live AC / passenger counts. Close if the vehicle dropped
  // out — leaving a dangling snapshot over a vanished marker is
  // worse than closing.
  useEffect(() => {
    if (!selectedVehicle) return;
    const fresh = approachingVehicles.find(
      (v) => v.fleet === selectedVehicle.fleet && v.route_id === selectedVehicle.route_id,
    );
    if (!fresh) { setSelectedVehicle(null); return; }
    if (fresh !== selectedVehicle) setSelectedVehicle(fresh);
  }, [approachingVehicles, selectedVehicle]);

  // Changing the vehicle-type filter to one the currently-selected stop
  // doesn't serve leaves the panel open over a stop with zero arrivals.
  // Deselect in that case so the user lands back on the catalog view.
  // 'all' is always compatible; a typed filter requires the class to
  // appear in the stop's served classes.
  useEffect(() => {
    if (vehicleFilter === 'all') return;
    if (selected && (vehicleFilter === 'tickets' || !selected.classes?.includes(vehicleFilter))) {
      setSelected(null);
    }
    if (selectedOffice && vehicleFilter !== 'tickets') setSelectedOffice(null);
    // A picked mode the filter now hides would leave an empty panel.
    if (selectedMode && vehicleFilter !== modeClass(selectedMode)) setSelectedMode(null);
  }, [vehicleFilter, selected, selectedOffice, selectedMode]);

  useEffect(() => { if (!selected) setSelectedMode(null); }, [selected]);

  const handleStopSelect = useCallback((stop: Stop) => {
    setTicketsOpen(false);
    setSelected(stop);
    setFollowKey((k) => k + 1);
    setSelectedMode(null);
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, []);

  // A badge tapped on the map: that stop, only that mode. Tapping the
  // picked badge again shows every mode.
  const selectedRef = useRef<Stop | null>(null);
  selectedRef.current = selected;
  const selectedModeRef = useRef<StopMode | null>(null);
  selectedModeRef.current = selectedMode;
  const handleModePick = useCallback((stop: Stop, mode: StopMode) => {
    const same = selectedRef.current?.stop_id === stop.stop_id;
    setSelected((prev) => (prev?.stop_id === stop.stop_id ? prev : stop));
    setSelectedMode(same && selectedModeRef.current === mode ? null : mode);
    setFollowKey((k) => k + 1);
    setTicketsOpen(false);
    setVehicleFilter((f) => (f === 'all' || f === modeClass(mode) ? f : 'all'));
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, []);

  // A stop picked in search: show everything again if the vehicle-type
  // filter would hide it, select it, and fly there.
  const handleSearchPick = useCallback((stop: Stop) => {
    setVehicleFilter((f) => (f === 'all' || (f !== 'tickets' && stop.classes?.includes(f)) ? f : 'all'));
    handleStopSelect(stop);
    setFocusTarget({
      key: Date.now(),
      bounds: [[stop.stop_lat, stop.stop_lon], [stop.stop_lat, stop.stop_lon]],
      clear: 'panel',
    });
  }, [handleStopSelect]);

  // /?stop=<id> opens that stop, once the stops have loaded: where a
  // favourite-stop notification takes you (lib/push, public/opentb-worker.js).
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('stop');
    if (!id || stops.length === 0) return;
    const stop = stops.find((s) => s.stop_id === id);
    window.history.replaceState(null, '', window.location.pathname);
    if (stop) handleSearchPick(stop);
  }, [stops, handleSearchPick]);

  // A station with several stops: show them all while one is chosen.
  const handleSearchPreview = useCallback((station: Station) => {
    setFocusTarget({ key: Date.now(), bounds: station.bounds, clear: 'search' });
  }, []);

  const handleOfficeSelect = useCallback((office: TicketOffice) => {
    setTicketsOpen(false);
    setSelectedOffice(office);
    setSelected(null);
    setSelectedVehicle(null);
  }, []);

  // A click on empty map acts like the open panel's close button: the
  // vehicle panel steps back to the stop's arrivals, anything else
  // deselects (which brings the locate button back).
  const handleMapClick = useCallback(() => {
    if (ticketsOpen) setTicketsOpen(false);
    else if (selectedVehicle) setSelectedVehicle(null);
    else if (selected) setSelected(null);
    else if (selectedOffice) setSelectedOffice(null);
  }, [ticketsOpen, selectedVehicle, selected, selectedOffice]);

  // The ticket button on the map: the ways to buy, in place of any other
  // panel. Pressed again, it closes them.
  const toggleTickets = useCallback(() => {
    setTicketsOpen((open) => !open);
    setSelected(null);
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, []);

  // "Points of sale": the map shows only ticket offices and machines,
  // framed on the three nearest to the user when their location is known.
  const showPointsOfSale = useCallback(() => {
    setTicketsOpen(false);
    setSelectedOffice(null);
    setVehicleFilter('tickets');
    if (!userLoc || ticketOffices.length === 0) return;
    const d2 = (o: TicketOffice) => (o.lat - userLoc.lat) ** 2 + ((o.lon - userLoc.lon) * Math.cos((userLoc.lat * Math.PI) / 180)) ** 2;
    const nearest = [...ticketOffices].sort((a, b) => d2(a) - d2(b)).slice(0, 3);
    const lats = [userLoc.lat, ...nearest.map((o) => o.lat)];
    const lons = [userLoc.lon, ...nearest.map((o) => o.lon)];
    setFocusTarget({
      key: Date.now(),
      bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
      clear: 'search',
    });
  }, [userLoc, ticketOffices]);

  // Memoised so MapView's React.memo doesn't see fresh refs each render.
  // A new object per mode too, so picking a mode frames that mode's
  // approaching vehicles (FitApproach fits once per object).
  const selectedStopLatLon = useMemo(
    () => (selected ? { lat: selected.stop_lat, lon: selected.stop_lon } : null),
    [selected, selectedMode],
  );
  // Any right-hand panel (stop, vehicle or ticket office) is open.
  const panelOpen = selected != null || selectedVehicle != null || selectedOffice != null || ticketsOpen || loading;
  // A stop is open with its vehicles and routes on the map: on phones the
  // top bar steps aside so the map gets the room, and the locate and
  // ticket buttons stay where they are, under the arrivals sheet.
  const stopFocus = selected != null && mapApproach;
  // The arrivals sheet folded to its header leaves the buttons room.
  const arrivalsShown = selected != null && !ticketsOpen && !selectedOffice && !selectedVehicle;
  const raiseButtons = panelOpen && !stopFocus && !(arrivalsShown && sheetMin);
  const selectedVehicleKey = useMemo(
    () => (selectedVehicle ? approachingVehicleKey(selectedVehicle) : null),
    [selectedVehicle],
  );

  return (
    <div className="relative h-full w-full flex flex-col md:flex-row">
      <main className="relative flex-1 min-w-0 min-h-0">
        <MapView
          stops={visibleStops}
          selectedId={selected?.stop_id ?? null}
          onSelect={handleStopSelect}
          ticketOffices={visibleOffices}
          selectedOfficeId={selectedOffice?.id ?? null}
          onSelectOffice={handleOfficeSelect}
          onMapClick={handleMapClick}
          userLocation={userLoc}
          flyToUserVersion={userVersion}
          focusTarget={focusTarget}
          followKey={followKey}
          sheetFolded={fitFolded}
          selectedMode={selectedMode}
          onPickMode={handleModePick}
          dataSources={CATALOG_DATA_SOURCES}
          weatherCredit={weatherHours > 0}
          approachingVehicles={approachingVehicles}
          onApproachingVehicleSelect={handleVehicleSelect}
          selectedApproachingVehicleKey={selectedVehicleKey}
          selectedStopLatLon={selectedStopLatLon}
          nightBorrowsBus={nightBorrowsBus}
          getShape={getShape}
          shapesVersion={shapesVersion}
        />
        <TopBar hideWordmark={searchOpen ? (searchCompact ? 'always' : 'phone') : 'never'} hideOnPhone={stopFocus}>
          <StopSearch
            compact={searchCompact}
            stops={stops}
            near={userLoc}
            onPickStop={handleSearchPick}
            onPreviewStation={handleSearchPreview}
            onOpenChange={setSearchOpen}
          />
          {/* Top-right, spaced like the wordmark and the search. While the
              search is open they step aside with the wordmark (on phones,
              or wherever the search had shrunk to a button), so it opens
              to full width over nothing. Positioned, so the favourites
              menu hangs from its right edge. */}
          <div className={`relative ml-auto shrink-0 ${searchOpen ? (searchCompact ? 'hidden' : 'hidden md:flex') : 'flex'} items-start gap-2`}>
            <FavouritesButton stops={stops} selectedId={selected?.stop_id ?? null} onPick={handleSearchPick} />
            {/* Off at 0 hours: not even the forecast is fetched. */}
            {weatherHours > 0 && (
              <WeatherStrip count={weatherHours} visible={weatherFit ?? weatherHours} />
            )}
          </div>
        </TopBar>
        <VehicleFilterBar
          value={vehicleFilter}
          onChange={setVehicleFilter}
          t={t}
          hideOnMobile={selected != null || selectedVehicle != null || selectedOffice != null || ticketsOpen}
        />
        <button
          type="button"
          onClick={toggleTickets}
          aria-label={t('Buy a ticket')}
          aria-pressed={ticketsOpen}
          title={t('Buy a ticket')}
          // Bottom-right, level with the locate button; above the phone's
          // bottom sheet while a panel is open, as that button does.
          className={`
            absolute right-4 z-10
            w-10 h-10 rounded-full
            bg-[color:var(--color-canvas-2)]
            border border-[color:var(--color-line)]
            hover:bg-[color:var(--color-surface-2)]
            shadow-[var(--shadow-pop)]
            flex items-center justify-center
            transition-colors
            ${raiseButtons
              ? 'bottom-[calc(60dvh+0.75rem)] md:bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'
              : 'bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'}
          `}
        >
          <TicketIcon size={22} color={PLACE_COLOR.ticket} />
        </button>
        {geoSupported && !geoUnavailable && (
          <button
            onClick={() => {
              if (userLoc && !locating) {
                // Already have a fix — bump version so FlyToUser re-flies.
                setUserVersion((v) => v + 1);
              } else {
                requestLocation();
              }
            }}
            disabled={locating}
            aria-label={userLoc ? t('Centre map on my location') : t('Find my location')}
            // Bottom-left, stacked above the filter pill. While a panel
            // is open it rides above the mobile bottom sheet; on md+ the
            // panel sits beside the map, so the offset never changes.
            className={`
              absolute left-4 z-10
              w-12 h-12 rounded-full
              bg-[color:var(--color-surface)]
              border border-[color:var(--color-line)]
              text-[color:var(--color-primary)]
              hover:bg-[color:var(--color-surface-2)]
              disabled:opacity-60 disabled:cursor-progress
              shadow-[var(--shadow-pop)]
              flex items-center justify-center
              transition-colors
              ${raiseButtons
                ? 'bottom-[calc(60dvh+0.75rem)] md:bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'
                : 'bottom-[calc(max(env(safe-area-inset-bottom),1rem)+3.25rem+var(--attr-lift,0px))]'}
            `}
          >
            <CrosshairIcon spinning={locating} />
          </button>
        )}
      </main>

      {(selected || loading || selectedVehicle || selectedOffice || ticketsOpen) && (
        <div
          className="
            pointer-events-none md:pointer-events-auto
            absolute inset-x-0 bottom-0 z-20 md:z-auto
            md:relative md:inset-auto md:bottom-auto md:left-auto md:right-auto md:top-auto
            md:shrink-0 md:h-full
          "
        >
          {ticketsOpen ? (
            <TicketsPanel
              onClose={() => { setTicketsOpen(false); setSelectedOffice(null); }}
              onBack={selectedOffice ? () => setTicketsOpen(false) : undefined}
              onPointsOfSale={showPointsOfSale}
            />
          ) : selectedOffice ? (
            <TicketOfficePanel
              office={selectedOffice}
              onClose={() => setSelectedOffice(null)}
              onBuyTicket={() => setTicketsOpen(true)}
            />
          ) : selectedVehicle ? (
            <VehicleInfoPanel
              vehicle={selectedVehicle}
              onClose={() => setSelectedVehicle(null)}
              dataUpdatedAt={dataUpdatedAt}
              refreshMs={ARRIVALS_REFRESH_MS}
              // Each marker can be on a different line with its own
              // direction, so always surface it on the catalog map.
              showDirection
              line={selectedVehicle.route_name}
            />
          ) : (
            <ArrivalsPanel
              minimized={sheetMin}
              onMinimizedChange={foldSheet}
              stopId={selected?.stop_id}
              stopClasses={selected?.classes}
              regionalBus={selected?.regional_bus_only}
              metroLines={selected?.metro_lines}
              loading={loading}
              error={arrivalsError}
              data={shownArrivals}
              timetableOnly={timetableOnly}
              mode={selectedMode}
              modeColor={selected && selectedMode ? modeColor(selected, selectedMode) : undefined}
              onClearMode={() => setSelectedMode(null)}
              onClose={() => setSelected(null)}
              dataUpdatedAt={dataUpdatedAt}
              refreshMs={ARRIVALS_REFRESH_MS}
            />
          )}
        </div>
      )}
    </div>
  );
}

function VehicleFilterBar({
  value, onChange, hideOnMobile, t,
}: {
  value: VehicleFilter;
  onChange: (v: VehicleFilter) => void;
  t: Translate;
  // Mobile-only hide. On phones the panel slides up from the bottom
  // and would otherwise stack on top of this pill.
  hideOnMobile?: boolean;
}) {
  // Compact chips, so they all fit on most phones. Where they still don't
  // (Romanian on a narrow phone), they scroll sideways and a slider like
  // the weather's shows there's more and moves through them.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ share: 1, at: 0 });
  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setFit({ share: max > 1 ? el.clientWidth / el.scrollWidth : 1, at: max > 1 ? el.scrollLeft / max : 0 });
  }, []);
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [measure]);
  // The picked chip is always in view.
  useEffect(() => {
    const el = scrollerRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    el?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [value]);
  const scrolls = fit.share < 1;

  // Dragging (or tapping) the slider moves through the chips.
  const onSlider = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    const track = e.currentTarget;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const go = (clientX: number) => {
      const r = track.getBoundingClientRect();
      const k = Math.min(1, Math.max(0, ((clientX - r.left) / r.width - fit.share / 2) / (1 - fit.share)));
      el.scrollLeft = k * (el.scrollWidth - el.clientWidth);
    };
    track.setPointerCapture(e.pointerId);
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      track.removeEventListener('pointermove', move);
      track.removeEventListener('pointerup', up);
      track.removeEventListener('pointercancel', up);
    };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
    track.addEventListener('pointercancel', up);
  };

  return (
    <div
      className={`absolute z-10 pointer-events-none ${hideOnMobile ? 'hidden md:block' : ''}`}
      style={{
        // Lifted above the map credits on phones (--attr-lift, styles.css).
        bottom: 'calc(max(env(safe-area-inset-bottom), 1rem) + var(--attr-lift, 0px))',
        left: '1rem',
      }}
    >
      <div className={`
        pointer-events-auto
        inline-flex flex-col
        max-w-[calc(100vw-2rem)]
        bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        ${scrolls ? 'rounded-[20px] pb-1' : 'rounded-full'} p-1
        shadow-[var(--shadow-pop)]
      `}>
        <div
          ref={scrollerRef}
          onScroll={scrolls ? measure : undefined}
          className="
            flex items-center
            overflow-x-auto overscroll-x-contain
            [scrollbar-width:none] [&::-webkit-scrollbar]:hidden
          "
        >
          {FILTER_OPTIONS.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                aria-pressed={active}
                onClick={() => onChange(opt.value)}
                className={`
                  shrink-0 whitespace-nowrap
                  min-h-[32px] px-2.5 py-1 rounded-full
                  text-[12px] font-semibold
                  transition-colors
                  ${active
                    ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]'
                    : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]'}
                `}
              >
                {t(opt.label)}
              </button>
            );
          })}
        </div>
        {scrolls && (
          <div
            role="scrollbar"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fit.at * 100)}
            aria-label={t('Scroll through the filters')}
            onPointerDown={onSlider}
            // Tall enough to catch a finger; the visible track is thin.
            className="mt-0.5 mx-3 h-3 flex items-center cursor-pointer touch-none"
          >
            <div className="relative w-full h-1 rounded-full bg-[color:var(--color-line)]">
              <div
                className="absolute top-0 h-1 rounded-full bg-[color:var(--color-text-2)]"
                style={{ width: `${fit.share * 100}%`, left: `${fit.at * (1 - fit.share) * 100}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Wordmark and stop search along the top of the map, favourites star and
// weather at the right end. On phones the wordmark steps aside while the search is
// open, for a wider box.
function TopBar({ hideWordmark, hideOnPhone = false, children }: {
  hideWordmark: 'never' | 'phone' | 'always';
  // Hidden below md, where the map has the whole screen above the sheet.
  hideOnPhone?: boolean;
  children: React.ReactNode;
}) {
  // Works out how the bar's width is shared (lib/weatherFit).
  const barRef = useRef<HTMLDivElement>(null);
  useMeasureTopBar(barRef);
  return (
    <div
      ref={barRef}
      className={`pointer-events-none absolute left-3 right-3 z-20 ${hideOnPhone ? 'hidden md:flex' : 'flex'} items-start gap-2`}
      style={{ top: 'max(env(safe-area-inset-top), 0.75rem)' }}
    >
      <div className={`
        pointer-events-auto shrink-0
        ${hideWordmark === 'always' ? 'hidden' : hideWordmark === 'phone' ? 'hidden md:flex' : 'flex'} items-center gap-3
        min-h-[40px]
        bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)]
        rounded-full
        pl-3 pr-4
        shadow-[var(--shadow-pop)]
      `}>
        <Wordmark size="sm" />
      </div>
      {children}
    </div>
  );
}

function CrosshairIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden
      className={spinning ? 'animate-spin' : undefined}
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}
