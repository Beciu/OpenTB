import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView } from '../components/MapView';
import type { TransitSource } from '../components/DataSourceAttribution';
import { approachingVehicleKey, type ApproachingVehicle } from '../components/ApproachingVehiclesLayer';
import { ArrivalsPanel } from '../components/ArrivalsPanel';
import { VehicleInfoPanel } from '../components/VehicleInfoPanel';
import { Wordmark } from '../components/Wordmark';
import { fetchRouteShape, fetchStopArrivals, fetchStops } from '../api';
import { useSettings } from '../store';
import type { RouteShapeResponse, Stop, StopArrivalsResponse, VehicleClass } from '../types';

type VehicleFilter = 'all' | VehicleClass;
const FILTER_OPTIONS: Array<{ value: VehicleFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'metro', label: 'Metro' },
  { value: 'tram', label: 'Tram' },
  { value: 'trolleybus', label: 'Trolley' },
  { value: 'bus', label: 'Bus' },
];

// Polls match info.stb's AVL cadence; the per-line vehicle fetch is
// the only thing that actually leaves the backend.
const ARRIVALS_REFRESH_MS = 10_000;

// Module-level so MapView's React.memo doesn't see a fresh array each render.
const CATALOG_DATA_SOURCES: TransitSource[] = ['info.stb', 'mo-bi', 'GTFS'];

export function MapPage() {
  const arrivalsSource = useSettings((s) => s.arrivalsSource);
  const arrivalsHorizonSec = useSettings((s) => s.arrivalsHorizonSec);
  const mapVehiclesPerLine = useSettings((s) => s.mapVehiclesPerLine);
  const [stops, setStops] = useState<Stop[]>([]);
  const [vehicleFilter, setVehicleFilter] = useState<VehicleFilter>('all');
  const [selected, setSelected] = useState<Stop | null>(null);
  // Mutually exclusive with the stop arrivals panel — clicking a vehicle
  // replaces the arrivals panel, closing it brings the arrivals back.
  const [selectedVehicle, setSelectedVehicle] = useState<ApproachingVehicle | null>(null);
  const [arrivals, setArrivals] = useState<StopArrivalsResponse | null>(null);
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
  const setUserLoc = (p: { lat: number; lon: number } | null) => {
    if (p == null) { setUserLat(null); setUserLon(null); return; }
    setUserLat(p.lat); setUserLon(p.lon);
  };
  const [userVersion, setUserVersion] = useState(0);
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

  // Filter stops by the selected vehicle class. 'all' is a passthrough;
  // for a specific class we keep only stops whose `classes` array
  // includes it. Stops without `classes` (older backend response) fall
  // through as "unknown" — show them on 'all' but hide on any specific
  // filter, since we can't claim they serve that vehicle type.
  const visibleStops = useMemo(() => {
    if (vehicleFilter === 'all') return stops;
    return stops.filter((s) => s.classes?.includes(vehicleFilter));
  }, [stops, vehicleFilter]);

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
  }, [geoSupported]);

  const requestLocation = () => {
    if (!geoSupported) return;
    setLocating(true);

    const onSuccess = (p: GeolocationPosition) => {
      setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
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
      setDataUpdatedAt(null);
      return;
    }
    // Drop stale data so the panel skeletons rather than showing the
    // previous stop's arrivals during the in-flight fetch.
    setArrivals(null);
    setArrivalsError(null);
    setDataUpdatedAt(null);

    // setTimeout chain anchored to response time, so the bar's full
    // drain is honoured before the next tick fires. The next tick
    // fires the moment the bar empties (refresh = bar end).
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (cancelled) return;
      const c = new AbortController();
      controllerRef.current = c;
      setLoading(true); setArrivalsError(null);
      try {
        const data = await fetchStopArrivals(String(selected.stop_id), {
          source: arrivalsSource,
          horizonSec: arrivalsHorizonSec,
          // Live entries get lat/lon so we can render approaching
          // vehicles on the map. The side panel ignores them.
          withPositions: true,
          // 'all' = no filter; anything else restricts both the panel
          // and the per-line upstream vehicle fetches server-side.
          classes: vehicleFilter === 'all' ? undefined : [vehicleFilter],
          signal: c.signal,
        });
        if (!c.signal.aborted && !cancelled) {
          setArrivals(data);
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

  // Shape cache shared with StopApproachPolylines. Lives here so it
  // survives stop re-clicks and is fetched once per page mount.
  const shapeCacheRef = useRef<Map<string, RouteShapeResponse | null>>(new Map());
  const [shapesVersion, setShapesVersion] = useState(0);
  useEffect(() => {
    if (!arrivals || mapVehiclesPerLine === 0) return;
    const ids = new Set<string>();
    for (const line of arrivals.lines) ids.add(String(line.id));
    const controllers: AbortController[] = [];
    let cancelled = false;
    for (const id of ids) {
      if (shapeCacheRef.current.has(id)) continue;
      const ctrl = new AbortController();
      controllers.push(ctrl);
      fetchRouteShape(id, ctrl.signal)
        .then((res) => {
          if (cancelled) return;
          shapeCacheRef.current.set(id, res);
          setShapesVersion((v) => v + 1);
        })
        .catch(() => {
          if (cancelled) return;
          shapeCacheRef.current.set(id, null);
          setShapesVersion((v) => v + 1);
        });
    }
    return () => {
      cancelled = true;
      for (const c of controllers) c.abort();
    };
  }, [arrivals, mapVehiclesPerLine]);
  const getShape = useCallback(
    (routeId: string): RouteShapeResponse | null => shapeCacheRef.current.get(routeId) ?? null,
    [],
  );

  // Cap per line by `mapVehiclesPerLine`; live entries come pre-sorted
  // ETA-ascending from the backend so taking the first N keeps the
  // closest. Past-stop vehicles intentionally stay in the list — they
  // disappear once the upstream drops them.
  const approachingVehicles = useMemo<ApproachingVehicle[]>(() => {
    if (!arrivals || mapVehiclesPerLine === 0) return [];
    const out: ApproachingVehicle[] = [];
    for (const line of arrivals.lines) {
      // direction=0 (tour) is the default for unspecified; drives the
      // marker flip on retour and which polyline half to project on.
      const dir: 0 | 1 = line.direction === 1 ? 1 : 0;
      let taken = 0;
      for (const e of line.vehicles_upcoming) {
        if (taken >= mapVehiclesPerLine) break;
        if (!e.is_live || e.lat == null || e.lon == null || !e.fleet) continue;
        out.push({
          fleet: e.fleet,
          lat: e.lat,
          lon: e.lon,
          route_id: String(line.id),
          route_name: line.name,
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
  }, [arrivals, mapVehiclesPerLine]);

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
    if (!selected) return;
    if (vehicleFilter === 'all') return;
    if (!selected.classes?.includes(vehicleFilter)) {
      setSelected(null);
    }
  }, [vehicleFilter, selected]);

  const handleStopSelect = useCallback((stop: Stop) => {
    setSelected(stop);
    setSelectedVehicle(null);
  }, []);

  // Memoised so MapView's React.memo doesn't see fresh refs each render.
  const selectedStopLatLon = useMemo(
    () => (selected ? { lat: selected.stop_lat, lon: selected.stop_lon } : null),
    [selected],
  );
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
          userLocation={userLoc}
          flyToUserVersion={userVersion}
          dataSources={CATALOG_DATA_SOURCES}
          approachingVehicles={approachingVehicles}
          onApproachingVehicleSelect={handleVehicleSelect}
          selectedApproachingVehicleKey={selectedVehicleKey}
          selectedStopLatLon={selectedStopLatLon}
          getShape={getShape}
          shapesVersion={shapesVersion}
        />
        <FloatingHeader />
        <VehicleFilterBar
          value={vehicleFilter}
          onChange={setVehicleFilter}
          hideOnMobile={selected != null || selectedVehicle != null}
        />
        {geoSupported && !geoUnavailable && !selected && !loading && (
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
            aria-label={userLoc ? 'Centre map on my location' : 'Find my location'}
            className="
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
            "
            // Stack above the filter pill at the bottom-left corner.
            style={{ bottom: 'calc(max(env(safe-area-inset-bottom), 1rem) + 3.25rem)' }}
          >
            <CrosshairIcon spinning={locating} />
          </button>
        )}
      </main>

      {(selected || loading || selectedVehicle) && (
        <div
          className="
            pointer-events-none md:pointer-events-auto
            absolute inset-x-0 bottom-0
            md:relative md:inset-auto md:bottom-auto md:left-auto md:right-auto md:top-auto
            md:shrink-0 md:h-full
          "
        >
          {selectedVehicle ? (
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
              loading={loading}
              error={arrivalsError}
              data={arrivals}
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
  value, onChange, hideOnMobile,
}: {
  value: VehicleFilter;
  onChange: (v: VehicleFilter) => void;
  // Mobile-only hide. On phones the panel slides up from the bottom
  // and would otherwise stack on top of this pill.
  hideOnMobile?: boolean;
}) {
  return (
    <div
      className={`absolute z-10 pointer-events-none ${hideOnMobile ? 'hidden md:block' : ''}`}
      style={{
        bottom: 'max(env(safe-area-inset-bottom), 1rem)',
        left: '1rem',
      }}
    >
      <div className="
        pointer-events-auto
        inline-flex items-center
        bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        rounded-full p-1
        shadow-[var(--shadow-pop)]
      ">
        {FILTER_OPTIONS.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              onClick={() => onChange(opt.value)}
              className={`
                min-h-[32px] px-3 py-1 rounded-full
                text-[12px] font-semibold
                transition-colors
                ${active
                  ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]'
                  : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]'}
              `}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function FloatingHeader() {
  return (
    <div
      className="
        pointer-events-none absolute left-3 z-10
      "
      style={{ top: 'max(env(safe-area-inset-top), 0.75rem)' }}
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
