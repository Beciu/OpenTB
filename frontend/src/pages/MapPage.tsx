import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView, type FocusTarget } from '../components/MapView';
import {
  MODE_COLOR, PLACE_COLOR, isMetroLine, lineModeColor, metroLineOf, type StopMode,
} from '../components/mapConfig';
import { isMapPlace, modeColor } from '../components/stopMarkers';
import { StopSearch } from '../components/StopSearch';
import { FavouritesButton } from '../components/FavouriteStops';
import { buildStations, type Station } from '../lib/stopSearch';
import { EMPTY_ARRIVALS, useStopsArrivals, type StopArrivalsState } from '../lib/stopsArrivals';
import type { TransitSource } from '../components/DataSourceAttribution';
import { approachingVehicleKey, type ApproachingVehicle } from '../components/ApproachingVehiclesLayer';
import { ArrivalsPanel } from '../components/ArrivalsPanel';
import { VehicleInfoPanel } from '../components/VehicleInfoPanel';
import { TicketOfficePanel } from '../components/TicketOfficePanel';
import { TicketIcon, TicketsPanel, type TicketsView } from '../components/TicketsPanel';
import { shortLeft, useActiveTickets, useNow, useSmsQuestion } from '../components/SmsTickets';
import { useSmsTickets, watchSmsVisits } from '../lib/smsTicket';
import { Wordmark } from '../components/Wordmark';
import { WeatherStrip } from '../components/WeatherStrip';
import { useMeasureTopBar, useWeatherFit } from '../lib/weatherFit';
import { saveLastWatch } from '../lib/acGuess';
import { moveSavedStops } from '../lib/stopMoves';
import { openStopTag } from '../lib/openStops';
import { CrosshairIcon, LocateError, useMyLocation } from '../components/MyLocation';
import { useBackCloses } from '../lib/backCloses';
import { UPDATE_RELOAD_KEY } from '../lib/appUpdate';
import { fetchRouteShape, fetchStop, fetchStops, fetchTicketOffices } from '../api';
import { hasEta, visibleLines } from '../lib/arrivals';
import { useT, type Translate } from '../lib/i18n';
import { useSettings } from '../store';
import type { ArrivalLine, RouteShapeResponse, Stop, StopArrivalsResponse, TicketOffice, VehicleClass } from '../types';

// 'tickets' shows only ticket offices / machines; 'all' shows them too.
type VehicleFilter = 'all' | VehicleClass | 'tickets';
const FILTER_OPTIONS: Array<{ value: VehicleFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'tram', label: 'Tram' },
  { value: 'bus', label: 'Bus' },
  { value: 'trolleybus', label: 'Trolley' },
  { value: 'metro', label: 'Metro' },
  { value: 'tickets', label: 'Tickets' },
];

// The vehicle class a badge pick belongs to: a metro line is metro.
function modeClass(mode: StopMode): VehicleClass {
  return isMetroLine(mode) ? 'metro' : mode;
}

// Polls match info.stb's AVL cadence; the per-line vehicle fetch is
// the only thing that actually leaves the backend.
const ARRIVALS_REFRESH_MS = 10_000;

// Stops open together at most: each asks info.stb for its arrivals
// every ARRIVALS_REFRESH_MS.
const MAX_OPEN_STOPS = 4;
// The stops open now, for this tab only, put back after an update reload.
const OPEN_STOPS_KEY = 'opentb-open-stops';
// A stop just opened, before its first reply.
const LOADING_ARRIVALS: StopArrivalsState = { ...EMPTY_ARRIVALS, loading: true };
const isPhone = () => window.innerWidth < 768;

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

// A stop's arrivals with only the mode picked from the badges (all when
// none), filtered here rather than refetched, so a pick doesn't blank them.
function onlyMode(data: StopArrivalsResponse | null, mode: StopMode | null): StopArrivalsResponse | null {
  if (!data || !mode) return data;
  return { ...data, lines: data.lines.filter((L) => (isMetroLine(mode) ? metroLineOf(L.name) === mode : L.class === mode)) };
}

const EMPTY_VEHICLES: ApproachingVehicle[] = [];

// The live vehicles of a stop's lines that the map draws: the first
// `perLine` of each line with a position and a time.
function approachingFor(lines: ArrivalLine[], perLine: number): ApproachingVehicle[] {
  const out: ApproachingVehicle[] = [];
  for (const line of lines) {
    // direction=0 (tour) is the default for unspecified; drives the
    // marker flip on retour and which polyline half to project on.
    const dir: 0 | 1 = line.direction === 1 ? 1 : 0;
    const lineColor = lineModeColor(line.class, line.color)
      ?? (/^#?[0-9a-f]{6}$/i.test(line.color) ? `#${line.color.replace('#', '')}` : MODE_COLOR.bus);
    let taken = 0;
    for (const e of line.vehicles_upcoming) {
      if (taken >= perLine) break;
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
        // A returning vehicle faces and is drawn along the direction it's in.
        direction: e.returning ? (dir === 1 ? 0 : 1) : dir,
        ...(e.returning ? { returning: true as const } : {}),
        passenger_sensor: e.passenger_sensor,
        on_board: e.on_board,
        plate: e.plate,
        ac: e.ac,
        arrival: { arriving_time: e.arriving_time, arriving_unix: e.arriving_unix ?? null, distance_m: e.distance_m ?? null, eta_source: e.eta_source, returning: e.returning === true },
        wheelchair: line.has_disability,
      });
      taken++;
    }
  }
  return out;
}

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
  // The panel folded away by the user (dragged down on phones, into its
  // strip on desktop): arrivals, vehicle, ticket office or tickets alike
  // (Sheet). Every newly opened panel opens unfolded again.
  const [sheetMin, setSheetMin] = useState(false);
  const selectedStopId = selected?.stop_id ?? null;
  // Phones: the arrivals sheet dragged all the way up fills the screen
  // (no map). It stays so from stop to stop until dragged back down.
  // The sheet keeps to the bottom of the screen (justify-end), so while
  // a full one is dragged down its top follows the finger.
  const [sheetFull, setSheetFull] = useState(false);
  // Each fold or unfold re-fits the map to the room the sheet leaves
  // (MapView), and hands the camera back to following if it was moved.
  const foldSheet = useCallback((m: boolean) => {
    setSheetMin(m);
    setFollowKey((k) => k + 1);
  }, []);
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
  const [ticketsView, setTicketsView] = useState<TicketsView>('menu');
  const shownPanel = ticketsOpen ? 'tickets'
    : selectedOffice ? `office:${selectedOffice.id}`
    : selectedVehicle ? `vehicle:${approachingVehicleKey(selectedVehicle)}`
    : selectedStopId;
  useEffect(() => { setSheetMin(false); }, [shownPanel]);
  // The stops open together (ArrivalsPanel), `selected` among them: the
  // one whose vehicles the map shows. Picking a stop that isn't open
  // starts over with that stop alone.
  const [openStops, setOpenStops] = useState<Stop[]>([]);
  const openList = useMemo(
    () => (!selected ? [] : openStops.some((s) => s.stop_id === selected.stop_id) ? openStops : [selected]),
    [selected, openStops],
  );
  const openListRef = useRef(openList);
  openListRef.current = openList;
  // Several stops open: the map shows all of them (their lines, vehicles,
  // framed together) until "Show on map" on one card puts that stop alone
  // on the map, as a single open stop; pressed again, all come back.
  const [solo, setSolo] = useState(false);
  const soloOn = solo && openList.length >= 2;
  useEffect(() => { setSolo(false); }, [openList.length]);
  useEffect(() => {
    if (openList.length !== openStops.length || openList.some((s, i) => s !== openStops[i])) setOpenStops(openList);
  }, [openList, openStops]);
  // Waiting for a tap on the map (or a search pick) to open one more stop.
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  addingRef.current = adding;
  const { userLoc, userVersion, tapVersion, locating, canLocate, onLocateTap, locateError } = useMyLocation({ centreOnOpen: true });
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  // Every pick of a stop or mode, even the one already selected, puts the
  // map back to following its approaching vehicles (MapView).
  const [followKey, setFollowKey] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchStops()
      .then((d) => {
        if (cancelled) return;
        setStops(d);
        void moveSavedStops(d);
      })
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

  // Every open stop's arrivals, each refreshed on its own; the panel
  // and the map use the selected stop's.
  const openIds = useMemo(() => openList.map((s) => s.stop_id), [openList]);
  const arrivalsByStop = useStopsArrivals(openIds, {
    source: arrivalsSource,
    horizonSec: arrivalsHorizonSec,
    // 'all' = no filter; anything else restricts both the panel and the
    // per-line upstream vehicle fetches server-side.
    classes: vehicleFilter === 'all' || vehicleFilter === 'tickets' ? undefined : [vehicleFilter],
    refreshMs: ARRIVALS_REFRESH_MS,
  });
  const activeArrivals = selected ? arrivalsByStop[selected.stop_id] ?? LOADING_ARRIVALS : EMPTY_ARRIVALS;
  const arrivals = activeArrivals.data;
  // True while `arrivals` is only the stop's timetable, shown while the
  // live times load (lib/stopsArrivals).
  const timetableOnly = activeArrivals.timetableOnly;
  const loading = activeArrivals.loading;
  const arrivalsError = activeArrivals.error;
  const dataUpdatedAt = activeArrivals.updatedAt;

  // What the panel shows: everything, or only the mode picked from the
  // stop's badges (filtered here rather than refetched, so switching
  // mode doesn't blank the panel).
  const shownArrivals = useMemo(() => onlyMode(arrivals, selectedMode), [arrivals, selectedMode]);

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

  // The lines the arrivals panel shows, for each open stop (the selected
  // one first). The map follows the panel, so the two can never
  // contradict each other: a mode picked from the selected stop's badges
  // narrows that stop only, as in the panel.
  const linesByStop = useMemo(() => {
    const order = !selected ? [] : soloOn ? [selected] : [selected, ...openList.filter((s) => s.stop_id !== selected.stop_id)];
    return order.map((stop) => ({
      stop,
      lines: visibleLines(stop.stop_id === selected?.stop_id
        ? shownArrivals
        : arrivalsByStop[stop.stop_id]?.data ?? null),
    }));
  }, [selected, openList, soloOn, shownArrivals, arrivalsByStop]);
  // Every open stop's lines, once each: the shapes to fetch.
  const panelLines = useMemo(() => {
    const seen = new Set<string>();
    return linesByStop.flatMap((g) => g.lines).filter((L) => {
      const id = String(L.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [linesByStop]);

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
  //
  // Every open stop gets its vehicles, each with its path to that stop. A
  // vehicle coming to two of them (platforms of one station) is drawn
  // once, for the first: the selected stop, then the panel's order.
  const approaches = useMemo(() => {
    if (mapVehiclesPerLine === 0) return [];
    const seen = new Set<string>();
    return linesByStop.map(({ stop, lines }) => ({
      stopId: stop.stop_id,
      stop: { lat: stop.stop_lat, lon: stop.stop_lon },
      vehicles: approachingFor(lines, mapVehiclesPerLine).filter((v) => {
        const k = approachingVehicleKey(v);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }),
    }));
  }, [linesByStop, mapVehiclesPerLine]);
  // The selected stop's, which the camera follows (MapView).
  const approachingVehicles = useMemo(
    () => (approaches[0] && approaches[0].stopId === selected?.stop_id ? approaches[0].vehicles : EMPTY_VEHICLES),
    [approaches, selected],
  );
  const otherApproaches = useMemo(() => approaches.slice(1).filter((g) => g.vehicles.length > 0), [approaches]);
  const allApproaching = useMemo(() => approaches.flatMap((g) => g.vehicles), [approaches]);

  // Regular (day) buses done for the night at this stop: no regular bus
  // line has anything left in its timetable within the look-ahead window.
  // Night lines may then borrow shades of the regular bus blue on the map
  // (lib/lineShades), as no regular bus can turn up to be confused with.
  const nightBorrowsBus = useMemo(() => !!arrivals && !arrivals.lines.some((l) =>
    l.class === 'bus' && lineModeColor(l.class, l.color) === MODE_COLOR.bus && l.vehicles_upcoming.length > 0,
  ), [arrivals]);

  // A vehicle tapped on the map opens its panel; one picked in the
  // arrivals panel also takes the map to it, close up (MapView's
  // FocusVehicle), until its panel closes.
  const [vehicleFocus, setVehicleFocus] = useState<number | null>(null);
  const handleVehicleSelect = useCallback((v: ApproachingVehicle) => {
    setVehicleFocus(null);
    setSelectedVehicle(v);
  }, []);
  const allApproachingRef = useRef<ApproachingVehicle[]>([]);
  allApproachingRef.current = allApproaching;
  const findListed = (list: ApproachingVehicle[], line: { id: string | number; name: string }, fleet: string) =>
    list.find((x) => x.fleet === fleet && (x.route_id === String(line.id) || x.route_name === line.name));
  // Only the vehicles drawn on the map can be shown there.
  const canPickListed = useCallback(
    (line: { id: string | number; name: string }, fleet: string) => !!findListed(allApproaching, line, fleet),
    [allApproaching],
  );
  const pickListedVehicle = useCallback((line: { id: string | number; name: string }, fleet: string) => {
    const v = findListed(allApproachingRef.current, line, fleet);
    if (!v) return;
    setSelectedVehicle(v);
    setVehicleFocus(Date.now());
  }, []);
  const focusVehicle = useMemo(
    () => (selectedVehicle && vehicleFocus != null ? { key: vehicleFocus, lat: selectedVehicle.lat, lon: selectedVehicle.lon } : null),
    [selectedVehicle, vehicleFocus],
  );
  // Its panel closed: the map goes back to following the stop.
  useEffect(() => {
    if (selectedVehicle || vehicleFocus == null) return;
    setVehicleFocus(null);
    setFollowKey((k) => k + 1);
  }, [selectedVehicle, vehicleFocus]);

  // Each poll: re-bind to the freshest snapshot so the open panel
  // tracks live AC / passenger counts. Close if the vehicle dropped
  // out — leaving a dangling snapshot over a vanished marker is
  // worse than closing.
  useEffect(() => {
    if (!selectedVehicle) return;
    const fresh = allApproaching.find(
      (v) => v.fleet === selectedVehicle.fleet && v.route_id === selectedVehicle.route_id,
    );
    if (!fresh) { setSelectedVehicle(null); return; }
    if (fresh !== selectedVehicle) setSelectedVehicle(fresh);
  }, [allApproaching, selectedVehicle]);

  useEffect(() => { if (!selected) { setSelectedMode(null); setAdding(false); } }, [selected]);
  // Several stops open: no mode badges on the map (MapView gets no
  // onPickMode), so no mode picked either.
  const severalOpen = openList.length >= 2;
  useEffect(() => { if (severalOpen) setSelectedMode(null); }, [severalOpen]);

  // More stops opened next to the open ones, up to MAX_OPEN_STOPS.
  const addStops = useCallback((more: Stop[]) => {
    const cur = openListRef.current;
    const have = new Set(cur.map((s) => s.stop_id));
    setOpenStops([...cur, ...more.filter((s) => !have.has(s.stop_id))].slice(0, MAX_OPEN_STOPS));
  }, []);
  // "Add stop": the next stop tapped on the map is opened as well. The
  // map shows the open stops close up, where the stops around them are
  // drawn one by one; on phones the sheet folds out of the way meanwhile.
  const startAdding = useCallback(() => {
    setAdding(true);
    if (isPhone()) { setSheetMin(true); setSheetFull(false); }
    const open = openListRef.current;
    if (open.length === 0) return;
    const lats = open.map((s) => s.stop_lat);
    const lons = open.map((s) => s.stop_lon);
    setFocusTarget({
      key: Date.now(),
      bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
      clear: 'panel',
    });
  }, []);
  const stopAdding = useCallback(() => {
    setAdding(false);
    setSheetMin(false);
  }, []);

  // A stop opened, or one of the open ones put on the map.
  const selectStop = useCallback((stop: Stop) => {
    setTicketsOpen(false);
    setSelected(stop);
    setFollowKey((k) => k + 1);
    setSelectedMode(null);
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, []);
  // A stop tapped on the map or picked in search: while "Add stop"
  // waits, it joins the open ones instead.
  const handleStopSelect = useCallback((stop: Stop) => {
    if (addingRef.current) {
      addStops([stop]);
      stopAdding();
      return;
    }
    selectStop(stop);
  }, [addStops, stopAdding, selectStop]);

  // Changing the vehicle-type filter to one an open stop doesn't serve
  // would leave it open with zero arrivals: it closes, and the next open
  // stop takes the map if it was the selected one. With none left the
  // user lands back on the catalog view. 'all' is always compatible; a
  // typed filter requires the class to appear in the stop's served
  // classes.
  useEffect(() => {
    if (vehicleFilter === 'all') return;
    const serves = (s: Stop) => vehicleFilter !== 'tickets' && !!s.classes?.includes(vehicleFilter);
    if (selected && openList.some((s) => !serves(s))) {
      const kept = openList.filter(serves);
      setOpenStops(kept);
      if (!serves(selected)) {
        if (kept[0]) selectStop(kept[0]);
        else setSelected(null);
      }
    }
    if (selectedOffice && vehicleFilter !== 'tickets') setSelectedOffice(null);
    // A picked mode the filter now hides would leave an empty panel.
    if (selectedMode && vehicleFilter !== modeClass(selectedMode)) setSelectedMode(null);
  }, [vehicleFilter, selected, openList, selectedOffice, selectedMode, selectStop]);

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

  // A saved group of stops (FavouritesButton): all of them open, the
  // first one on the map, framed together.
  const handleGroupPick = useCallback((group: Stop[]) => {
    const members = group.slice(0, MAX_OPEN_STOPS);
    if (members.length === 0) return;
    addingRef.current = false;
    setAdding(false);
    setVehicleFilter((f) => (f === 'all' || members.every((s) => f !== 'tickets' && s.classes?.includes(f)) ? f : 'all'));
    handleStopSelect(members[0]);
    setOpenStops(members);
    const lats = members.map((s) => s.stop_lat);
    const lons = members.map((s) => s.stop_lon);
    setFocusTarget({
      key: Date.now(),
      bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
      clear: 'panel',
    });
  }, [handleStopSelect]);

  // "Show on map" on an open stop's card: that stop alone on the map;
  // on the card of the stop already alone, all of them again.
  const soloOnRef = useRef(soloOn);
  soloOnRef.current = soloOn;
  const toggleSolo = useCallback((stop: Stop) => {
    if (soloOnRef.current && selectedRef.current?.stop_id === stop.stop_id) {
      setSolo(false);
      setFollowKey((k) => k + 1);
      return;
    }
    selectStop(stop);
    setSolo(true);
  }, [selectStop]);

  // One open stop closed from its own header; the next one takes the
  // map if it was the selected one. Not through handleStopSelect: while
  // "Add stop" waited, that only re-added the next stop, the closed one
  // stayed selected and came back alone, closing all the others.
  const removeStop = useCallback((stopId: string) => {
    const rest = openListRef.current.filter((s) => s.stop_id !== stopId);
    setOpenStops(rest);
    if (selectedRef.current?.stop_id === stopId) {
      if (rest[0]) selectStop(rest[0]);
      else setSelected(null);
    }
  }, [selectStop]);

  // The rest of the selected stop's station (same name, walking
  // distance; lib/stopSearch), nearest first, for "Other stops here".
  const stations = useMemo(() => buildStations(stops), [stops]);
  const room = MAX_OPEN_STOPS - openList.length;
  const siblingsToAdd = useMemo(() => {
    if (!selected || room <= 0) return [];
    const station = stations.find((st) => st.stops.some((s) => s.stop_id === selected.stop_id));
    if (!station) return [];
    const open = new Set(openList.map((s) => s.stop_id));
    const k = Math.cos((selected.stop_lat * Math.PI) / 180);
    const d2 = (s: Stop) => (s.stop_lat - selected.stop_lat) ** 2 + ((s.stop_lon - selected.stop_lon) * k) ** 2;
    return station.stops
      .filter((s) => !open.has(s.stop_id) && isMapPlace(s))
      .filter((s) => vehicleFilter === 'all' || (vehicleFilter !== 'tickets' && s.classes?.includes(vehicleFilter)))
      .sort((a, b) => d2(a) - d2(b))
      .slice(0, room);
  }, [stations, selected, openList, room, vehicleFilter]);
  const groupIds = useMemo(
    () => (soloOn ? [] : openList.filter((s) => s.stop_id !== selected?.stop_id).map((s) => s.stop_id)),
    [openList, selected, soloOn],
  );
  // Several stops open: each one's letter and colour (lib/openStops), in
  // the order they were opened, on the map and in the panel alike.
  const openTags = useMemo(
    () => (openList.length >= 2 && !soloOn ? openList.map((stop, i) => ({ stop, ...openStopTag(i) })) : undefined),
    [openList, soloOn],
  );

  // /?stop=<id> opens that stop, once the stops have loaded: where a
  // favourite-stop notification takes you (lib/push, public/opentb-worker.js).
  // An old GTFS id opens the stop that replaced it (lib/stopMoves).
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('stop');
    if (!id || stops.length === 0) return;
    const stop = stops.find((s) => s.stop_id === id);
    window.history.replaceState(null, '', window.location.pathname);
    if (stop) handleSearchPick(stop);
    else {
      fetchStop(id)
        .then((found) => {
          const moved = stops.find((s) => s.stop_id === found.stop_id);
          if (moved) handleSearchPick(moved);
        })
        .catch(() => undefined);
    }
  }, [stops, handleSearchPick]);

  // A new version installing itself reloads the page while it's in the
  // background (lib/appUpdate): the stops open then come back open, the
  // selected one on the map, instead of the rider returning to a bare map.
  const restoreRef = useRef<{ ids: string[]; sel: string } | null | undefined>(undefined);
  if (restoreRef.current === undefined) {
    restoreRef.current = null;
    try {
      const mark = JSON.parse(sessionStorage.getItem(UPDATE_RELOAD_KEY) ?? 'null') as { path?: string; at?: number } | null;
      sessionStorage.removeItem(UPDATE_RELOAD_KEY);
      const open = JSON.parse(sessionStorage.getItem(OPEN_STOPS_KEY) ?? 'null') as { ids?: unknown; sel?: unknown } | null;
      if (mark?.path === window.location.pathname && Date.now() - (mark.at ?? 0) < 120_000
        && Array.isArray(open?.ids) && typeof open.sel === 'string') {
        restoreRef.current = { ids: open.ids.filter((x): x is string => typeof x === 'string'), sel: open.sel };
      }
    } catch { /* nothing to put back */ }
  }
  useEffect(() => {
    const want = restoreRef.current;
    if (!want || stops.length === 0) return;
    restoreRef.current = null;
    const members = want.ids.flatMap((id) => stops.find((s) => s.stop_id === id) ?? []).slice(0, MAX_OPEN_STOPS);
    const sel = members.find((s) => s.stop_id === want.sel);
    if (!sel) return;
    selectStop(sel);
    setOpenStops(members);
  }, [stops, selectStop]);
  useEffect(() => {
    try {
      if (selected) sessionStorage.setItem(OPEN_STOPS_KEY, JSON.stringify({ ids: openList.map((s) => s.stop_id), sel: selected.stop_id }));
      else sessionStorage.removeItem(OPEN_STOPS_KEY);
    } catch { /* not kept */ }
  }, [openList, selected]);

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
    if (adding) stopAdding();
    else if (ticketsOpen) setTicketsOpen(false);
    else if (selectedVehicle) setSelectedVehicle(null);
    else if (selected) setSelected(null);
    else if (selectedOffice) setSelectedOffice(null);
  }, [adding, stopAdding, ticketsOpen, selectedVehicle, selected, selectedOffice]);
  // The phone's back button does the same, and only leaves (or closes
  // the app) once nothing is open.
  useBackCloses(
    adding || selected != null || selectedVehicle != null || selectedOffice != null || ticketsOpen,
    handleMapClick,
  );

  // The ticket button on the map: the ways to buy, in place of any other
  // panel. Pressed again, it closes them.
  const toggleTickets = useCallback(() => {
    setTicketsView('menu');
    setTicketsOpen((open) => !open);
    setSelected(null);
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, []);

  // SMS tickets (lib/smsTicket): the visit to the SMS app is measured
  // from here; a question waiting for the rider (back from the SMS app,
  // or the page opened afresh meanwhile) opens the SMS page to ask it.
  useEffect(() => { watchSmsVisits(); }, []);
  const smsQuestion = useSmsQuestion();
  const ticketsOpenRef = useRef(ticketsOpen);
  ticketsOpenRef.current = ticketsOpen;
  useEffect(() => {
    if (!smsQuestion || ticketsOpenRef.current) return;
    setTicketsView('sms');
    setTicketsOpen(true);
    setSelected(null);
    setSelectedVehicle(null);
    setSelectedOffice(null);
  }, [smsQuestion]);
  // The ticket button shows the time left on the ticket that ends first.
  const smsTickets = useSmsTicketsCount();
  const ticketNow = useNow(smsTickets > 0);
  const runningTicket = useActiveTickets(ticketNow)[0];
  useEffect(() => { useSmsTickets.getState().prune(); }, [ticketNow]);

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
  // A sheet folded to its header leaves the buttons room.
  const raiseButtons = panelOpen && !stopFocus && !sheetMin;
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
          groupIds={groupIds}
          pickingMore={adding}
          onSelect={handleStopSelect}
          openTags={openTags}
          focusVehicle={focusVehicle}
          ticketOffices={visibleOffices}
          selectedOfficeId={selectedOffice?.id ?? null}
          onSelectOffice={handleOfficeSelect}
          onMapClick={handleMapClick}
          userLocation={userLoc}
          flyToUserVersion={userVersion}
          locateTapVersion={tapVersion}
          focusTarget={focusTarget}
          followKey={followKey}
          sheetFolded={sheetMin}
          selectedMode={selectedMode}
          onPickMode={severalOpen ? undefined : handleModePick}
          dataSources={CATALOG_DATA_SOURCES}
          weatherCredit={weatherHours > 0}
          approachingVehicles={approachingVehicles}
          otherApproaches={otherApproaches}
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
            <FavouritesButton stops={stops} selectedId={selected?.stop_id ?? null} onPick={handleSearchPick} onPickGroup={handleGroupPick} />
            {/* Off at 0 hours: not even the forecast is fetched. */}
            {weatherHours > 0 && (
              <WeatherStrip count={weatherHours} visible={weatherFit ?? weatherHours} />
            )}
          </div>
        </TopBar>
        {adding && (
          // "Add stop" waiting for a stop: tap one, or cancel.
          <div
            role="status"
            className="
              absolute top-20 left-1/2 -translate-x-1/2 z-20
              flex items-center gap-2 max-w-[calc(100%-2rem)]
              rounded-full pl-4 pr-1.5 py-1.5
              bg-[color:var(--color-surface)]
              border border-[color:var(--color-primary)]
              shadow-[var(--shadow-pop)]
            "
          >
            <span className="text-[13px] font-semibold text-[color:var(--color-text-1)] truncate">{t('Tap a stop to add it')}</span>
            <button
              type="button"
              onClick={stopAdding}
              className="shrink-0 rounded-full px-3 py-1 text-[13px] font-semibold text-[color:var(--color-text-2)] hover:bg-[color:var(--color-surface-2)]"
            >
              {t('Cancel')}
            </button>
          </div>
        )}
        <VehicleFilterBar
          value={vehicleFilter}
          onChange={setVehicleFilter}
          t={t}
          hideOnMobile={selected != null || selectedVehicle != null || selectedOffice != null || ticketsOpen}
        />
        <button
          type="button"
          onClick={toggleTickets}
          aria-label={runningTicket
            ? t('Tickets: {code} valid for {left}', { code: runningTicket.code, left: shortLeft(runningTicket.until - ticketNow, t) })
            : t('Buy a ticket')}
          aria-pressed={ticketsOpen}
          title={t('Buy a ticket')}
          // Bottom-left, above the filter bar and level with the locate
          // button; above the phone's bottom sheet while a panel is open,
          // as that button does.
          className={`
            absolute left-4 z-10
            h-10 rounded-full
            ${runningTicket ? 'pl-2 pr-3 gap-1.5' : 'w-10'}
            bg-[color:var(--color-canvas-2)]
            border ${runningTicket && runningTicket.until - ticketNow < 10 * 60_000 ? 'border-[color:var(--color-warn)]' : 'border-[color:var(--color-line)]'}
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
          {runningTicket && (
            <span className="text-[13px] font-bold tabular-nums text-[color:var(--color-text-1)]">
              {shortLeft(runningTicket.until - ticketNow, t)}
            </span>
          )}
        </button>
        {canLocate && (
          <button
            onClick={onLocateTap}
            aria-busy={locating || undefined}
            aria-label={userLoc ? t('Centre map on my location') : t('Find my location')}
            // Bottom-right, under the thumb of the hand holding the phone.
            // While a panel is open it rides above the mobile bottom
            // sheet; on md+ the panel sits beside the map, so the offset
            // never changes.
            className={`
              absolute right-4 z-10
              w-12 h-12 rounded-full
              bg-[color:var(--color-surface)]
              border border-[color:var(--color-line)]
              text-[color:var(--color-primary)]
              hover:bg-[color:var(--color-surface-2)]
              aria-busy:cursor-progress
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
        <LocateError error={locateError} />
      </main>

      {(selected || loading || selectedVehicle || selectedOffice || ticketsOpen) && (
        <div
          className={`
            pointer-events-none md:pointer-events-auto
            absolute inset-x-0 bottom-0 z-20 md:z-auto
            max-md:flex max-md:flex-col max-md:justify-end
            ${sheetFull && !sheetMin ? 'max-md:top-0' : ''}
            md:relative md:inset-auto md:bottom-auto md:left-auto md:right-auto md:top-auto
            md:shrink-0 md:h-full
          `}
        >
          {ticketsOpen ? (
            <TicketsPanel
              minimized={sheetMin}
              onMinimizedChange={foldSheet}
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
              initialView={ticketsView}
              onClose={() => { setTicketsOpen(false); setSelectedOffice(null); }}
              onBack={selectedOffice ? () => setTicketsOpen(false) : undefined}
              onPointsOfSale={showPointsOfSale}
            />
          ) : selectedOffice ? (
            <TicketOfficePanel
              minimized={sheetMin}
              onMinimizedChange={foldSheet}
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
              office={selectedOffice}
              onClose={() => setSelectedOffice(null)}
              onBuyTicket={() => setTicketsOpen(true)}
            />
          ) : selectedVehicle ? (
            <VehicleInfoPanel
              minimized={sheetMin}
              onMinimizedChange={foldSheet}
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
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
              expanded={sheetFull}
              onExpandedChange={setSheetFull}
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
              sections={openList.length >= 2
                ? openList.map((stop) => ({ stop, state: arrivalsByStop[stop.stop_id] ?? LOADING_ARRIVALS }))
                : undefined}
              activeId={selected?.stop_id ?? null}
              soloId={soloOn ? selected?.stop_id ?? null : null}
              onActivate={toggleSolo}
              onPickVehicle={pickListedVehicle}
              canPickVehicle={canPickListed}
              onRemove={removeStop}
              onAddStop={room > 0 ? startAdding : undefined}
              siblings={siblingsToAdd.length}
              onAddSiblings={siblingsToAdd.length > 0 ? () => addStops(siblingsToAdd) : undefined}
              full={room <= 0}
              maxStops={MAX_OPEN_STOPS}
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
  // Compact chips, tighter still on phones, so they fit without
  // scrolling down to 360px-wide screens in Romanian. Narrower than that,
  // they scroll sideways and a slider like the weather's shows there's
  // more and moves through them.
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
      // Phones: centred between the map credits (--attr-lift, styles.css)
      // and the ticket button, 3.25rem above its own base line. The bar is
      // 34px tall there, so the gap above and below is half the rest.
      className={`
        absolute left-4 z-10 pointer-events-none
        bottom-[calc(var(--attr-lift,0px)+(max(env(safe-area-inset-bottom),1rem)+18px)/2)]
        md:bottom-[calc(max(env(safe-area-inset-bottom),1rem)+var(--attr-lift,0px))]
        ${hideOnMobile ? 'hidden md:block' : ''}
      `}
    >
      <div className={`
        pointer-events-auto
        inline-flex flex-col
        max-w-[calc(100vw-2rem)]
        bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        ${scrolls ? 'rounded-[20px] pb-1' : 'rounded-full'} p-0.5 md:p-1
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
                  min-h-[28px] px-1.5 md:min-h-[32px] md:px-2.5 py-1 rounded-full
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

// How many SMS tickets are kept (running or just ended): the map's ticket
// button only ticks while there is one.
function useSmsTicketsCount(): number {
  return useSmsTickets((s) => s.tickets.length);
}
