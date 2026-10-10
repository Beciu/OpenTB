import { tapThenAct } from '../lib/mapTap';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import { MapContainer, TileLayer, Polyline, useMap, useMapEvents } from 'react-leaflet';
import DOMPurify from 'dompurify';
import {
  fetchAlerts,
  fetchRoute,
  fetchRouteShape,
  fetchRouteStopsByDirection,
  fetchRouteVehicles,
  fetchStopArrivals,
} from '../api';
import type {
  Alert,
  DeviationStatus,
  LatLon,
  Route,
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
import { alertText } from '../lib/alertText';
import { ArrivalsPanel } from '../components/ArrivalsPanel';
import { useVehicleMarkers } from '../components/useVehicleMarkers';
import { Wordmark } from '../components/Wordmark';
import { LineTag } from '../components/LineTag';
import { DeviationTag } from '../components/DeviationTag';
import { VehicleInfoPanel } from '../components/VehicleInfoPanel';
import { BUCHAREST_CENTER, BUCHAREST_MAX_BOUNDS, MAP_TILE, PLACE_COLOR, lineModeColor } from '../components/mapConfig';
import { FastZoom } from '../components/FastZoom';
import { OneFingerZoom } from '../components/OneFingerZoom';
import { MapAutoInvalidate } from '../components/MapAutoInvalidate';
import { DebugIsland, type DebugFact } from '../components/DebugIsland';
import { DataSourceAttribution, type TransitSource } from '../components/DataSourceAttribution';

// Map vehicles and the stop panel refresh together, every 10 s.
const REFRESH_MS = 10_000;
// The direction trace runs the whole line in this long, whatever its
// length, then rests TRACE_PAUSE_MS before starting over.
const TRACE_MS = 3_500;
const TRACE_PAUSE_MS = 1_200;

type Direction = 'tour' | 'retour' | 'both';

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
  const [searchParams] = useSearchParams();
  const t = useT();
  const locale = useLocale();
  const urlDir = searchParams.get('dir');
  const directionFromUrl: Direction =
    urlDir === 'tour' || urlDir === 'retour' ? urlDir : 'both';
  const arrivalsSource = useSettings((s) => s.arrivalsSource);
  const arrivalsHorizonSec = useSettings((s) => s.arrivalsHorizonSec);

  // SVG renderer with a fat pre-paint margin so vector layers don't go
  // blank mid-drag (see MapContainer below). useMemo so we get one
  // instance per mounted page — passing a fresh renderer each render
  // would leave the previous one bound to the map without a refcount.
  const mapRenderer = useMemo(() => L.svg({ padding: 2 }), []);

  const [route, setRoute] = useState<Route | null>(null);
  const [shape, setShape] = useState<RouteShapeResponse | null>(null);
  const [routeStopsByDir, setRouteStopsByDir] = useState<{ source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] } | null>(null);
  const [vehicles, setVehicles] = useState<RouteVehicle[] | null>(null);
  const [vehiclesSource, setVehiclesSource] = useState<'info_stb' | 'mobi' | null>(null);
  const [vehiclesUpdatedAt, setVehiclesUpdatedAt] = useState<number | null>(null);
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
  const [selectedStop, setSelectedStop] = useState<Stop | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<RouteVehicle | null>(null);
  const [arrivals, setArrivals] = useState<StopArrivalsResponse | null>(null);
  const [arrivalsLoading, setArrivalsLoading] = useState(false);
  const [arrivalsError, setArrivalsError] = useState<string | null>(null);
  const [arrivalsUpdatedAt, setArrivalsUpdatedAt] = useState<number | null>(null);

  // Initial route + shape + alerts fetch
  useEffect(() => {
    if (!routeId) return;
    let cancelled = false;
    fetchRoute(routeId)
      .then((r) => !cancelled && setRoute(r))
      .catch((e: Error) => !cancelled && setError(e.message));
    fetchRouteShape(routeId)
      .then((s) => !cancelled && setShape(s))
      .catch((e: Error) => !cancelled && setError(e.message));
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

  // Stops along the route
  useEffect(() => {
    if (!routeId) return;
    let cancelled = false;
    fetchRouteStopsByDirection(routeId)
      .then((d) => !cancelled && setRouteStopsByDir(d))
      .catch(() => !cancelled && setRouteStopsByDir({ source: 'gtfs', tour: [], retour: [] }));
    return () => { cancelled = true; };
  }, [routeId]);

  // Keep the selected vehicle's metadata in sync with the live poll so
  // the info panel reflects fresh passenger count / AC / position
  // each tick (and the refresh bar's countdown corresponds to data that
  // actually changes). If the vehicle drops off the upstream list,
  // leave the last snapshot in place rather than blanking the panel.
  useEffect(() => {
    if (!selectedVehicle || !vehicles) return;
    const fresh = vehicles.find((v) => v.id === selectedVehicle.id);
    if (fresh && fresh !== selectedVehicle) setSelectedVehicle(fresh);
  }, [vehicles, selectedVehicle]);

  // Clear right-panel selections when direction toggles
  useEffect(() => {
    setSelectedStop(null);
    setSelectedVehicle(null);
  }, [direction]);

  // One 10 s cycle drives both the map's vehicles and the selected stop's
  // arrivals, so the map and the side panel (and its refresh bar) update
  // in the same moment, as in InfoTB. Selecting a stop restarts the cycle:
  // both are fetched right away and the next refresh lands REFRESH_MS
  // after that response. Vehicles are skipped when the class has no live
  // data (metro/rail).
  const arrivalsAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!routeId || !route) return;
    const liveVehicles = route.capabilities.live_vehicles;
    if (!liveVehicles) {
      setVehicles(null);
      setVehiclesSource(null);
    }
    // New stop (or none) — drop stale arrivals so the loading skeleton
    // replaces the previous stop's data during the new fetch.
    setArrivals(null); setArrivalsError(null); setArrivalsUpdatedAt(null);
    setArrivalsLoading(false);
    if (!liveVehicles && !selectedStop) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const c = new AbortController();
      arrivalsAbortRef.current = c;
      if (selectedStop) { setArrivalsLoading(true); setArrivalsError(null); }
      const [veh, arr] = await Promise.allSettled([
        liveVehicles ? fetchRouteVehicles(routeId) : Promise.resolve(null),
        selectedStop
          ? fetchStopArrivals(String(selectedStop.stop_id), {
              source: arrivalsSource,
              horizonSec: arrivalsHorizonSec,
              signal: c.signal,
            })
          : Promise.resolve(null),
      ]);
      if (cancelled) return;
      const now = Date.now();
      // A failed vehicle poll keeps the previous positions.
      if (veh.status === 'fulfilled' && veh.value) {
        setVehicles(veh.value.vehicles ?? []);
        setVehiclesSource(veh.value.source ?? null);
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
      timer = setTimeout(tick, REFRESH_MS);
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      arrivalsAbortRef.current?.abort();
    };
  }, [routeId, route, selectedStop, arrivalsSource, arrivalsHorizonSec]);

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

  // Concatenated for FitBounds + subtitle math; not rendered as one
  // polyline (we render the two halves separately for animation colour).
  const visibleShape = useMemo<LatLon[]>(() => {
    if (direction === 'tour') return tourShape;
    if (direction === 'retour') return retourShape;
    return [...tourShape, ...retourShape];
  }, [direction, tourShape, retourShape]);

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
    if (direction === 'tour') return routeStopsByDir.tour;
    if (direction === 'retour') return routeStopsByDir.retour;
    const seen = new Set<string>();
    const merged: Stop[] = [];
    for (const s of [...routeStopsByDir.tour, ...routeStopsByDir.retour]) {
      // ~1 m precision is enough to call two stops "the same location"
      // without false-positiving on genuinely close stops elsewhere.
      const key = `${s.stop_lat.toFixed(5)},${s.stop_lon.toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(s);
    }
    return merged;
  }, [routeStopsByDir, direction]);

  // Stable refs — RouteStops + VehicleMarkers run their build effect on
  // [..., onSelect] deps. If the function reference changed every render,
  // markers would rebuild on every state change and lose their selection
  // style (which is applied by a separate effect keyed only on selectedId).
  const onSelectStop = useCallback((s: Stop) => {
    setSelectedStop(s); setSelectedVehicle(null);
  }, []);
  const onSelectVehicle = useCallback((v: RouteVehicle) => {
    setSelectedVehicle(v); setSelectedStop(null);
  }, []);
  const closePanel = () => { setSelectedStop(null); setSelectedVehicle(null); };

  const liveCapable = route?.capabilities.live_vehicles ?? false;
  const subtitle = route
    ? liveCapable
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
            {route && (
              <LineBell routeId={route.route_id} name={route.route_short_name} onBlocked={setBellNote} variant="header" />
            )}
            </>
          }
        />
        {bellNote && (
          <p role="status" className="px-4 pt-2 text-[12px] text-[color:var(--color-danger)]">{bellNote}</p>
        )}

        <DirectionToggle
          value={direction}
          onChange={setDirection}
          disabled={!shape}
          tourLabel={routeStopsByDir?.tour.at(-1)?.stop_name}
          retourLabel={routeStopsByDir?.retour.at(-1)?.stop_name}
          t={t}
        />

        <div className="relative flex-1 min-h-0">
          {error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[color:var(--color-canvas)]">
              <div className="card p-5 text-center max-w-xs">
                <p className="text-[14px] font-semibold text-[color:var(--color-danger)]">{t('Couldn’t load route')}</p>
                <p className="mt-1 text-[12px] text-[color:var(--color-text-2)]">{error}</p>
              </div>
            </div>
          )}
          {!shape && !error && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-[color:var(--color-canvas)]">
              <p className="text-[13px] text-[color:var(--color-text-2)]">{t('Fetching route shape…')}</p>
            </div>
          )}
          <FloatingWordmark />
          <DebugIsland facts={debugFacts} />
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
            {showTour && tourShape.length > 0 && (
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
            {showRetour && retourShape.length > 0 && (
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
            {direction === 'both' ? (
              tourShape.length > 0 && retourShape.length > 0 && (
                <CombinedAnimatedPolyline
                  tour={tourShape}
                  retour={retourShape}
                  renderer={mapRenderer}
                />
              )
            ) : (
              <>
                {direction === 'tour' && tourShape.length > 0 && (
                  <AnimatedPolyline shape={tourShape} direction="tour" renderer={mapRenderer} />
                )}
                {direction === 'retour' && retourShape.length > 0 && (
                  <AnimatedPolyline shape={retourShape} direction="retour" renderer={mapRenderer} />
                )}
              </>
            )}
            {visibleShape.length > 0 && (
              <FitBounds shape={visibleShape} />
            )}
            <MapClick onClick={closePanel} />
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
          </MapContainer>

        </div>

        <AlertsBar
          alerts={filteredAlerts}
          routeName={route?.route_short_name ?? ''}
          deviationStatus={route?.deviation_status ?? null}
          t={t}
          locale={locale}
        />
      </main>

      {(selectedStop || selectedVehicle) && (
        <div
          className="
            pointer-events-none md:pointer-events-auto
            absolute inset-x-0 bottom-0
            md:relative md:inset-auto md:bottom-auto md:left-auto md:right-auto md:top-auto
            md:shrink-0 md:h-full
          "
        >
          {selectedStop && (
            <ArrivalsPanel
              loading={arrivalsLoading}
              error={arrivalsError}
              data={arrivals}
              onClose={closePanel}
              dataUpdatedAt={arrivalsUpdatedAt}
              refreshMs={REFRESH_MS}
            />
          )}
          {selectedVehicle && (
            <VehicleInfoPanel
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
    'transition-colors flex items-center gap-1.5 max-w-[140px]';
  const btnActive =
    'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]';
  const btnIdle =
    'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]';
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
        relative inline-flex items-center
        bg-[color:var(--color-surface)] border border-[color:var(--color-line)]
        rounded-full p-1
      ">
        <button
          onClick={() => onChange('both')}
          className={`${btnBase} ${value === 'both' ? btnActive : btnIdle}`}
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

/* ---------- Animated trace polyline ---------- */

// Imperative, bypassing react-leaflet: one L.polyline whose points are
// replaced with `setLatLngs` on every animation frame, in step with
// Leaflet's own update cycle. Driving it through React state let a
// commit land between Leaflet's zoom-start CSS transform and its
// post-zoom reprojection ("wrong place, then snap").
//
// The trace grows by distance, not by vertex, so it keeps an even pace
// through curves (dense vertices) and straights (sparse ones), and it
// takes TRACE_MS end to end on any line.
function AnimatedPolyline({
  shape, direction, renderer,
}: {
  shape: LatLon[]; direction: Direction; renderer: L.Renderer;
}) {
  const map = useMap();

  useEffect(() => {
    if (shape.length < 2) return;
    const color = direction === 'tour' ? '#33AA44' : '#5DD3FA';
    const poly = L.polyline([], {
      color,
      weight: 4,
      opacity: 1,
      renderer,
      // Match the same pane as the static gray polyline (overlayPane).
      // The stops live in their own pane above this. Same non-scaling
      // stroke class so the trace keeps a constant pixel width through
      // zoom (no width pump from the CSS scale).
      className: 'opentb-route-line',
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
// Colour is a "fusion" teal that blends the tour green with the
// retour cyan, distinct from either.
function CombinedAnimatedPolyline({
  tour, retour, renderer,
}: {
  tour: LatLon[]; retour: LatLon[]; renderer: L.Renderer;
}) {
  const map = useMap();

  useEffect(() => {
    if (tour.length < 2 && retour.length < 2) return;
    const opts: L.PolylineOptions = {
      color: '#48BE9F',
      weight: 4,
      opacity: 1,
      renderer,
      className: 'opentb-route-line',
    };
    const tourPoly = L.polyline([], opts).addTo(map);
    const retourPoly = L.polyline([], opts).addTo(map);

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

// Drives a trace: `draw(ms)` runs every animation frame with the time
// since the cycle began and returns false once the cycle is drawn; then,
// after TRACE_PAUSE_MS, `reset()` clears it and the cycle starts over.
// The clock stands still during a zoom (Leaflet reprojects at zoomend)
// and while the tab is hidden, so the trace picks up where it was.
// Returns the stop function.
function runTrace(map: L.Map, draw: (ms: number) => boolean, reset: () => void): () => void {
  let elapsed = 0;
  let last: number | null = null;
  let zooming = false;
  let raf = 0;
  let pause: ReturnType<typeof setTimeout> | null = null;
  const onZoomStart = () => { zooming = true; };
  const onZoomEnd = () => { zooming = false; };
  map.on('zoomstart', onZoomStart);
  map.on('zoomend', onZoomEnd);

  const frame = (now: number) => {
    // Cap the step so a frame after a hidden tab doesn't jump ahead.
    const dt = last == null ? 0 : Math.min(now - last, 100);
    last = now;
    if (zooming) { raf = requestAnimationFrame(frame); return; }
    elapsed += dt;
    if (draw(elapsed)) { raf = requestAnimationFrame(frame); return; }
    pause = setTimeout(() => {
      pause = null;
      reset();
      elapsed = 0;
      last = null;
      raf = requestAnimationFrame(frame);
    }, TRACE_PAUSE_MS);
  };
  raf = requestAnimationFrame(frame);

  return () => {
    map.off('zoomstart', onZoomStart);
    map.off('zoomend', onZoomEnd);
    cancelAnimationFrame(raf);
    if (pause) clearTimeout(pause);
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
      padding: [40, 40], animate: true,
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
function lineStopColor(cls: string | undefined, routeColor: string | undefined): string {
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
      m.bindTooltip(s.stop_name || '', {
        direction: 'top',
        offset: [0, -8],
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

// Default = 12 px light circle ringed in the route's colour, selected =
// 18 px filled with that colour. Sized so the click target is the marker icon itself; the
// border doubles as a thin outline. iconAnchor centers the dot exactly
// on the stop's lat/lng. The styling could live in styles.css but
// keeping it inline avoids a class swap on each setIcon call.
function stopIcon(selected: boolean, color: string): L.DivIcon {
  const size = selected ? 18 : 12;
  const border = selected ? 3 : 2;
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
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M19 12H5M11 6l-6 6 6 6" />
    </svg>
  );
}

function BothDirectionsIcon() {
  return (
    <svg width="16" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 12h18M7 6l-4 6 4 6M17 6l4 6-4 6" />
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
