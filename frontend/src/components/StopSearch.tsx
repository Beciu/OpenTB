import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  stationsOf, normalise, searchStations, streetOf,
  type Station, type StationMatch,
} from '../lib/stopSearch';
import { useLang, useT, vehicleClassLabel, type Translate } from '../lib/i18n';
import type { Route, Stop } from '../types';
import { fetchRoutes, fetchVehicleCatalog, type CatalogVehicle } from '../api';
import { fleetQuery, matchVehicles, routeForLine } from '../lib/vehicleSearch';
import { useNavigate } from 'react-router-dom';
import { BUCHAREST_CENTER, MODE_COLOR, PLACE_COLOR, REGIONAL_BUS_COLOR, SURFACE_MODES } from './mapConfig';
import { metroSignSvg } from './stopMarkers';
import { metroLineColors } from './mapConfig';

// Search box for the map. Typing lists stations (every stop of one name
// within walking distance); a station with several stops opens a list of
// them by street, since each serves its own directions. Picking a stop
// selects it on the map. A number finds vehicles too (lib/vehicleSearch):
// picking one opens its line with the vehicle on the map.

// The vehicle catalog and the routes, loaded the first time a number is
// typed and kept for the page's life (the catalog's "running now" is a
// few minutes stale at worst).
let vehicleData: Promise<{ vehicles: CatalogVehicle[]; routes: Route[] }> | null = null;
function loadVehicleData() {
  vehicleData ??= Promise.all([fetchVehicleCatalog(), fetchRoutes()])
    .then(([vehicles, routes]) => ({ vehicles, routes }))
    .catch((e) => { vehicleData = null; throw e; });
  return vehicleData;
}

const COMPASS: Record<'en' | 'ro', string[]> = {
  en: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
  ro: ['N', 'NE', 'E', 'SE', 'S', 'SV', 'V', 'NV'],
};

// "11 km S": where a station lies from the city centre, for telling
// apart same-name stations the feed gives no street for.
function fromCentre(st: Station, lang: 'en' | 'ro'): { km: number; dir: string } {
  const [[s, w], [n, e]] = st.bounds;
  const [lat0, lon0] = BUCHAREST_CENTER as [number, number];
  const k = Math.PI / 180;
  const x = (((w + e) / 2) - lon0) * Math.cos(lat0 * k);
  const y = ((s + n) / 2) - lat0;
  const km = Math.round(Math.hypot(x, y) * k * 6371);
  const sector = Math.round(((Math.atan2(x, y) / k + 360) % 360) / 45) % 8;
  return { km, dir: COMPASS[lang][sector] };
}

const RECENT_KEY = 'opentb-recent-stops';
const RECENT_MAX = 6;

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function writeRecent(ids: string[]): void {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); } catch { /* private mode: no history */ }
}

type Props = {
  stops: Stop[];
  // Ranks nearer stations first among equally good matches.
  near: { lat: number; lon: number } | null;
  onPickStop: (stop: Stop) => void;
  onPreviewStation: (station: Station) => void;
  onOpenChange?: (open: boolean) => void;
  // No room for the full bar: while closed it is a round button like the
  // favourites star, opening to full width when tapped.
  compact?: boolean;
};

type Row =
  | { kind: 'vehicle'; vehicle: CatalogVehicle; route: Route | undefined }
  | { kind: 'station'; match: StationMatch }
  | { kind: 'stop'; stop: Stop; station: Station | undefined; recent?: boolean };

export function StopSearch({ stops, near, onPickStop, onPreviewStation, onOpenChange, compact = false }: Props) {
  const t = useT();
  const lang = useLang();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // The station whose stops are listed, after it was picked from results.
  const [station, setStation] = useState<Station | null>(null);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const navigate = useNavigate();
  const fleet = fleetQuery(query);
  const [vehicleList, setVehicleList] = useState<{ vehicles: CatalogVehicle[]; routes: Route[] } | null>(null);
  useEffect(() => {
    if (!fleet || vehicleList) return;
    let live = true;
    loadVehicleData().then((d) => { if (live) setVehicleList(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [fleet, vehicleList]);
  const vehicleRows: Row[] = useMemo(
    () => (fleet && vehicleList && !station
      ? matchVehicles(vehicleList.vehicles, fleet).map((vehicle) => ({
        kind: 'vehicle' as const, vehicle, route: routeForLine(vehicleList.routes, vehicle.line),
      }))
      : []),
    [fleet, vehicleList, station],
  );

  const stations = useMemo(() => (open ? stationsOf(stops) : []), [open, stops]);
  const stationOfStop = useMemo(() => {
    const m = new Map<string, Station>();
    for (const st of stations) for (const s of st.stops) m.set(s.stop_id, st);
    return m;
  }, [stations]);
  const stopById = useMemo(() => new Map(stops.map((s) => [s.stop_id, s])), [stops]);

  const matches = useMemo(
    () => (query.trim() ? searchStations(stations, query, { near }) : []),
    // Not on `near`: it moves with every GPS fix, and re-ranking while
    // someone is choosing would shuffle the list under their finger.
    [stations, query],
  );

  const rows: Row[] = useMemo(() => {
    if (station) return station.stops.map((stop) => ({ kind: 'stop' as const, stop, station }));
    if (!query.trim()) {
      return recent
        .map((id) => stopById.get(id))
        .filter((s): s is Stop => !!s)
        .map((stop) => ({ kind: 'stop' as const, stop, station: stationOfStop.get(stop.stop_id), recent: true }));
    }
    return [...vehicleRows, ...matches.map((match) => ({ kind: 'station' as const, match }))];
  }, [station, query, recent, matches, stopById, stationOfStop, vehicleRows]);

  useEffect(() => { setActive(0); }, [query, station]);
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);

  // The round button opens the bar; its input then takes the keyboard.
  const focusOnOpen = useRef(false);
  useEffect(() => {
    if (open && focusOnOpen.current) { focusOnOpen.current = false; inputRef.current?.focus(); }
  }, [open]);

  // Close when a tap or click lands outside the box.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
        setStation(null);
      }
    };
    // Escape works even after the box lost focus (picking a station
    // drops the keyboard): back from a station's stops, then closed.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.target === inputRef.current) return;
      if (station) setStation(null);
      else setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, station]);

  const pickStop = (stop: Stop) => {
    onPickStop(stop);
    const next = [stop.stop_id, ...recent.filter((id) => id !== stop.stop_id)].slice(0, RECENT_MAX);
    setRecent(next);
    writeRecent(next);
    setOpen(false);
    setStation(null);
    inputRef.current?.blur();
  };

  const pickStation = (st: Station) => {
    if (st.stops.length === 1) { pickStop(st.stops[0]); return; }
    setStation(st);
    onPreviewStation(st);
    // Drops the phone keyboard so the list of stops and the map show.
    inputRef.current?.blur();
  };

  // A vehicle: its line, with the vehicle picked on the map
  // (LineDetailPage's ?vehicle=).
  const pickVehicle = (v: CatalogVehicle, route: Route | undefined) => {
    if (!route) return;
    setOpen(false);
    inputRef.current?.blur();
    navigate(`/lines/${encodeURIComponent(route.route_id)}?vehicle=${encodeURIComponent(v.fleet)}`);
  };

  const pickRow = (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === 'vehicle') pickVehicle(row.vehicle, row.route);
    else if (row.kind === 'station') pickStation(row.match.station);
    else pickStop(row.stop);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickRow(rows[Math.min(active, rows.length - 1)]);
    } else if (e.key === 'Escape') {
      if (station) setStation(null);
      else { setOpen(false); inputRef.current?.blur(); }
    }
  };

  const suggestion = query.trim() && !fleet && matches.length > 0 && !matches[0].exact ? matches[0].station.name : null;
  // The sentence around the suggested name, which is styled on its own.
  const didYouMean = t('Did you mean {name}?').split('{name}');
  const showList = open && (rows.length > 0 || query.trim() !== '');
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const whereOf = (st: Station) => {
    if (st.street) return st.street;
    const { km, dir } = fromCentre(st, lang);
    return t('{km} km {dir} of the centre', { km, dir });
  };
  // Names listed more than once ("C.f.r. Centura" twice, far apart) are
  // told apart by street.
  const sameName = useMemo(() => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const m of matches) (seen.has(m.station.name) ? twice : seen).add(m.station.name);
    return twice;
  }, [matches]);
  const classes = (list: string[]) => list.map((c) => vehicleClassLabel(lang, c)).join(', ');

  if (compact && !open) {
    return (
      <div ref={boxRef} className="relative pointer-events-auto shrink-0">
        <button
          type="button"
          onClick={() => { focusOnOpen.current = true; setOpen(true); }}
          aria-label={t('Search stops and vehicles')}
          title={t('Search for a stop or vehicle')}
          className="
            relative w-10 h-10 rounded-full
            bg-[color:var(--color-canvas-2)]
            border border-[color:var(--color-line)]
            hover:bg-[color:var(--color-surface-2)]
            shadow-[var(--shadow-pop)]
            flex items-center justify-center
            transition-colors
          "
        >
          <SearchIcon />
          {/* Something is typed in the closed bar. */}
          {query && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[color:var(--color-primary)]" />}
        </button>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative pointer-events-auto flex-1 min-w-0 md:flex-none md:w-[360px]">
      {/* A tap anywhere in the pill focuses the input: squeezed beside the
          star and the weather on a phone, the input itself is a sliver,
          and its placeholder is hidden rather than cut off. */}
      <div onClick={() => inputRef.current?.focus()} className="
        @container cursor-text
        flex items-center gap-2 min-h-[40px] px-3
        bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)]
        focus-within:border-[color:var(--color-primary)]
        rounded-full
        shadow-[var(--shadow-pop)]
        transition-colors
      ">
        <SearchIcon />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && rows[active] ? optionId(active) : undefined}
          aria-label={t('Search stops and vehicles')}
          placeholder={t('Search for a stop')}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setStation(null); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className="
            flex-1 min-w-0 bg-transparent outline-none
            text-[14px] text-[color:var(--color-text-1)]
            placeholder:text-[color:var(--color-text-3)]
            @max-[10rem]:placeholder:text-transparent
            [&::-webkit-search-cancel-button]:appearance-none
          "
        />
        {query && (
          <button
            type="button"
            onClick={() => { setQuery(''); setStation(null); inputRef.current?.focus(); }}
            aria-label={t('Clear')}
            className="shrink-0 p-1 text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)]"
          >
            <CloseIcon />
          </button>
        )}
      </div>

      {showList && (
        <div className="
          absolute left-0 right-0 top-full mt-2
          bg-[color:var(--color-surface)]
          border border-[color:var(--color-line)]
          rounded-[16px]
          shadow-[var(--shadow-pop)]
          overflow-hidden
        ">
          {station && (
            <div className="flex items-center gap-2 px-2 py-2 border-b border-[color:var(--color-line-soft)]">
              <button
                type="button"
                onClick={() => { setStation(null); inputRef.current?.focus(); }}
                aria-label={t('Back to results')}
                className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-[color:var(--color-text-2)] hover:bg-[color:var(--color-surface-2)]"
              >
                <BackIcon />
              </button>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[color:var(--color-text-1)] truncate">{station.name}</div>
                <div className="text-[12px] text-[color:var(--color-text-3)]">{t('Pick the stop for your direction')}</div>
              </div>
            </div>
          )}
          {!station && suggestion && (
            <button
              type="button"
              onClick={() => { setQuery(suggestion); inputRef.current?.focus(); }}
              className="w-full text-left px-4 py-2 text-[12px] text-[color:var(--color-text-2)] border-b border-[color:var(--color-line-soft)] hover:bg-[color:var(--color-surface-2)]"
            >
              {didYouMean[0]}
              <span className="font-semibold text-[color:var(--color-primary)]">{suggestion}</span>
              {didYouMean[1]}
            </button>
          )}
          {!station && !query.trim() && rows.length > 0 && (
            <div className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">
              {t('Recent stops')}
            </div>
          )}
          <ul
            id={listId}
            role="listbox"
            aria-label={t('Search stops and vehicles')}
            className="opentb-scroll max-h-[min(50dvh,26rem)] overflow-y-auto py-1"
          >
            {rows.map((row, i) => (
              <li
                key={row.kind === 'vehicle' ? `vehicle:${row.vehicle.fleet}` : row.kind === 'station' ? row.match.station.key : row.stop.stop_id}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                aria-disabled={row.kind === 'vehicle' && !row.route ? true : undefined}
                onPointerEnter={() => setActive(i)}
                onClick={() => pickRow(row)}
                className={`
                  flex items-center gap-3 px-4 py-2.5 cursor-pointer
                  ${i === active ? 'bg-[color:var(--color-surface-2)]' : ''}
                `}
              >
                {row.kind === 'vehicle' ? (
                  <VehicleRow vehicle={row.vehicle} route={row.route} t={t} lang={lang} />
                ) : row.kind === 'station' ? (
                  <StationRow
                    match={row.match}
                    where={sameName.has(row.match.station.name) ? whereOf(row.match.station) : null}
                    t={t}
                    classes={classes}
                  />
                ) : (
                  <StopRow stop={row.stop} station={row.station} recent={row.recent} inList={!!station} t={t} classes={classes} />
                )}
              </li>
            ))}
          </ul>
          {!station && query.trim() && rows.length === 0 && (
            <div className="px-4 py-3 text-[13px] text-[color:var(--color-text-2)]">
              {fleet ? t('No stop or vehicle matches “{q}”', { q: query.trim() }) : t('No stop matches “{q}”', { q: query.trim() })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StationRow({ match, where, t, classes }: {
  match: StationMatch;
  // Set when another result has the same name: what tells them apart.
  where: string | null;
  t: Translate;
  classes: (c: string[]) => string;
}) {
  const st = match.station;
  const detail = [classes(st.classes)];
  if (!st.inCity && st.locality) detail.push(st.locality);
  if (where && st.stops.length > 1) detail.push(where);
  detail.push(st.stops.length > 1 ? t('{n} stops', { n: st.stops.length }) : streetOf(st.stops[0]));
  return (
    <>
      <PinIcon classes={st.classes} regionalBus={st.regionalBus} metroLines={st.metroLines} />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] text-[color:var(--color-text-1)] truncate">
          <Highlighted name={st.name} matched={match.matchedWords} />
        </div>
        <div className="text-[12px] text-[color:var(--color-text-3)] truncate">{detail.filter(Boolean).join(' · ')}</div>
      </div>
      {st.stops.length > 1 && <ChevronIcon />}
    </>
  );
}

// A vehicle found by its number: type and model, and its line, running
// now or where it was last seen. Without a line OpenTB knows, it opens
// nothing.
function VehicleRow({ vehicle: v, route, t, lang }: { vehicle: CatalogVehicle; route: Route | undefined; t: Translate; lang: 'en' | 'ro' }) {
  const colour = v.class in MODE_COLOR ? MODE_COLOR[v.class as keyof typeof MODE_COLOR] : 'var(--color-text-3)';
  const where = !v.line ? t('Not seen on a line yet')
    : v.live ? t('Running now on line {line}', { line: v.line })
    : t('Last seen on line {line}', { line: v.line });
  const detail = [v.class !== 'unknown' ? vehicleClassLabel(lang, v.class) : '', v.model ?? ''];
  return (
    <>
      <span aria-hidden className="shrink-0 w-3 h-3 rounded-[3px]" style={{ background: colour }} />
      <div className={`min-w-0 flex-1 ${route ? '' : 'opacity-60'}`}>
        <div className="text-[14px] text-[color:var(--color-text-1)] truncate">
          <strong className="font-semibold">{t('Vehicle {fleet}', { fleet: v.fleet })}</strong>
          {detail.some(Boolean) && <span className="text-[color:var(--color-text-2)]"> · {detail.filter(Boolean).join(' · ')}</span>}
        </div>
        <div className={`text-[12px] truncate ${v.live ? 'text-[color:var(--color-primary)]' : 'text-[color:var(--color-text-3)]'}`}>{where}</div>
      </div>
    </>
  );
}

function StopRow({ stop, station, recent, inList, t, classes }: {
  stop: Stop;
  station: Station | undefined;
  recent?: boolean;
  // Listed under its station: the name is in the header, so lead with
  // the street, which is what tells the stops apart.
  inList: boolean;
  t: Translate;
  classes: (c: string[]) => string;
}) {
  const street = streetOf(stop);
  const title = inList ? street || stop.stop_name : station?.name ?? stop.stop_name;
  const detail = inList
    ? [classes(stop.classes ?? []), t('Stop {id}', { id: stop.stop_id })]
    : [street, classes(stop.classes ?? [])];
  return (
    <>
      {recent ? <ClockIcon /> : <PinIcon classes={stop.classes ?? []} regionalBus={stop.regional_bus_only} metroLines={stop.metro_lines} />}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] text-[color:var(--color-text-1)] truncate">{title}</div>
        <div className="text-[12px] text-[color:var(--color-text-3)] truncate">{detail.filter(Boolean).join(' · ')}</div>
      </div>
    </>
  );
}

// Bold the words of the name that matched the query.
function Highlighted({ name, matched }: { name: string; matched: Set<number> }) {
  const parts: ReactNode[] = [];
  let token = 0;
  name.split(/(\s+)/).forEach((part, i) => {
    const n = part.trim() ? normalise(part).length : 0;
    let hit = false;
    for (let k = 0; k < n; k++) if (matched.has(token + k)) hit = true;
    token += n;
    parts.push(hit ? <strong key={i} className="font-semibold">{part}</strong> : part);
  });
  return <>{parts}</>;
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      className="shrink-0 text-[color:var(--color-text-3)]" aria-hidden>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="shrink-0 text-[color:var(--color-text-3)]" aria-hidden>
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

// Drawn like the places on the map: metro as the station-entrance M in
// its lines' colours, surface stops ringed in the colours of the modes
// serving them (buses purple where only regional lines call). Also used
// by the favourites list and the arrivals panel.
export function PinIcon({ classes, regionalBus = false, metroLines }: { classes: string[]; regionalBus?: boolean; metroLines?: string[] }) {
  const lines = (metroLines ?? []).join(',');
  const metroPin = useMemo(() => metroSignSvg(16, metroLineColors(lines ? lines.split(',') : [])), [lines]);
  if (classes.includes('metro')) {
    return <span aria-hidden className="shrink-0 -mx-0.5 flex" dangerouslySetInnerHTML={{ __html: metroPin }} />;
  }
  const colors = SURFACE_MODES.filter((m) => classes.includes(m))
    .map((m) => (m === 'bus' && regionalBus ? REGIONAL_BUS_COLOR : MODE_COLOR[m]));
  const ring = colors.length === 0 ? PLACE_COLOR.surface
    : colors.length === 1 ? colors[0]
    // Same split as the map: first share upper-left, clockwise from there.
    : `conic-gradient(from ${colors.length === 2 ? -135 : -180 / colors.length}deg, ${colors
      .map((c, i) => `${c} ${(i * 360) / colors.length}deg ${((i + 1) * 360) / colors.length}deg`).join(', ')})`;
  return (
    <span aria-hidden className="shrink-0 w-3 h-3 rounded-full p-[2.5px]" style={{ background: ring }}>
      <span className="block w-full h-full rounded-full bg-[#ECEEF2]" />
    </span>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden
      className="shrink-0 text-[color:var(--color-text-3)]">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}
