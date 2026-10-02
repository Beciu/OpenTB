import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import DOMPurify from 'dompurify';
import type { Alert, AlertsResponse, ArrivalLine, StopArrivalsResponse, UpcomingEntry } from '../types';
import { fetchAlerts } from '../api';
import { hasEta, lineKey, visibleLines } from '../lib/arrivals';
import { formatDistance, formatEta, formatRelativeDate } from '../format';
import { useT, vehicleClassLabel, useLang, useLocale, type Translate } from '../lib/i18n';
import { useSettings } from '../store';
import { VehicleGlyph } from './VehicleGlyph';
import { spriteSlot } from './vehicleImages';
import { RefreshProgressBar } from './RefreshProgressBar';
import { METRO_LINE_COLOR, MODE_COLOR, isMetroLine, lineModeColor, type StopMode, type SurfaceMode } from './mapConfig';
import { modeIconSvg } from './modeIcons';
import { metrorexLogoSvg } from './stopMarkers';
import { FavouriteToggle } from './FavouriteStops';
import { PinIcon } from './StopSearch';
import { AcBadge } from './AcBadge';

// The stop's arrivals panel (the "info tab"), laid out after NexTB's: per
// line a coloured pill with its next few arrivals, then a card for each
// vehicle with its ETA, AC and passengers and the vehicle drawn beside.
// Every vehicle states its AC (AcBadge), unknown included.
// Where it differs: the pill wears the line's mode colour and icon (as on
// the map and the Lines tab); the direction, operator and wheelchair
// access sit beside it; a line folds away with its chevron; live cards
// add the distance still to go, the plate and the model; timetable
// departures are slim rows so live vehicles stand out; and a line's
// alerts from the last day show under its pill.

// The mode picked from the stop's badges on the map, as the panel says it.
const ONLY_MODE: Record<SurfaceMode, string> = {
  tram: 'Trams only',
  trolleybus: 'Trolleybuses only',
  bus: 'Buses only',
};
const NONE_OF_MODE: Record<SurfaceMode, string> = {
  tram: 'No trams approaching right now.',
  trolleybus: 'No trolleybuses approaching right now.',
  bus: 'No buses approaching right now.',
};
// A metro line picked from a station's badges.
const onlyMode = (mode: StopMode, t: Translate) =>
  (isMetroLine(mode) ? t('{line} only', { line: mode }) : t(ONLY_MODE[mode]));
const noneOfMode = (mode: StopMode, t: Translate) =>
  (isMetroLine(mode) ? t('No {line} trains approaching right now.', { line: mode }) : t(NONE_OF_MODE[mode]));

// Operators other than STB get named on their lines.
const OPERATOR_NAMES: Record<string, string> = {
  metrorex: 'Metrorex',
  stvsa: 'STV Voluntari',
  stcm: 'STCM',
  regioserv: 'Regio Serv',
};

// A line's card shows its incident (a disruption: blocked, diverted,
// suspended) for as long as it lasts, then the "alertHours" setting
// more once STB says the line is back to normal, marked as over. A new
// incident replaces it at once. Other notices (route changes for
// events, new lines) show for alertHours after they were posted. At 0
// the cards show none.
const HOUR_MS = 60 * 60 * 1000;
const ALERTS_REFRESH_MS = 5 * 60 * 1000;

// Every card's vehicle sits in the same slot, bottom-aligned, so bodies
// line up at an equal height whatever the model.
const GLYPH_BODY_PX = 22;
const GLYPH_SLOT = spriteSlot(GLYPH_BODY_PX);

type Props = {
  // The selected stop; its star in the header saves it as a favourite.
  stopId?: string;
  // Modes serving the stop, for the split ring beside its name.
  stopClasses?: string[];
  regionalBus?: boolean;
  metroLines?: string[];
  loading: boolean;
  error: string | null;
  data: StopArrivalsResponse | null;
  // `data` is only the timetable so far; the live times are loading.
  timetableOnly?: boolean;
  onClose: () => void;
  // Epoch-ms of the most recent successful data refresh; the progress
  // bar restarts whenever this changes.
  dataUpdatedAt: number | null;
  // How long until the next refresh after dataUpdatedAt — drives the
  // progress bar's animation duration.
  refreshMs: number;
  // Set when a mode was picked from the stop's badges on the map; `data`
  // is already narrowed to it. The chip's × shows every mode again.
  mode?: StopMode | null;
  // The mode's colour at this stop (purple for regional buses).
  modeColor?: string;
  onClearMode?: () => void;
};

// The order lines are placed in when first shown (user's rule): lines
// with GPS vehicles first, those with more live vehicles among the ones
// the panel shows (the "vehicles per line" setting) ahead, timetable-only
// lines last. Ties keep the backend's order, soonest arrival first.
// With the setting at 2 and 101 showing two live buses, 311 one and 619
// only its timetable: 101, 311, 619.
//
// After that the order is static: blocks keep their place on every
// refresh, so they don't jump about as arrivals change. Lines that show
// up later are placed by the same rule after the others; a new stop
// starts over. Lines with nothing upcoming are left out (lib/arrivals).
// The timetable shown while the live times load has no GPS vehicles to
// rank by, so its order is not kept: the live reply places the lines.
function useStableLines(data: StopArrivalsResponse | null, timetableOnly: boolean): ArrivalLine[] {
  const limit = useSettings((s) => s.vehiclesPerLine);
  const orderRef = useRef<{ stopId: string; keys: string[] } | null>(null);
  return useMemo(() => {
    if (!data) return [];
    const lines = visibleLines(data);
    const prev = orderRef.current?.stopId === data.stop.stop_id ? orderRef.current.keys : [];
    const byKey = new Map(lines.map((L) => [lineKey(L), L]));
    const liveShown = (L: ArrivalLine) =>
      L.vehicles_upcoming.filter(hasEta).slice(0, limit).filter((u) => u.is_live).length;
    // Array.prototype.sort is stable, so equal counts keep backend order.
    const fresh = lines
      .filter((L) => !prev.includes(lineKey(L)))
      .map((L) => ({ L, n: liveShown(L) }))
      .sort((a, b) => b.n - a.n)
      .map(({ L }) => L);
    const ordered = [
      ...prev.flatMap((k) => byKey.get(k) ?? []),
      ...fresh,
    ];
    if (!timetableOnly) {
      orderRef.current = {
        stopId: data.stop.stop_id,
        keys: [...prev, ...ordered.map(lineKey).filter((k) => !prev.includes(k))],
      };
    }
    return ordered;
  }, [data, limit, timetableOnly]);
}

// What a line's card says about STB's alerts: its incident, ongoing
// (`resolvedAt` null) or over within the alertHours setting, else its
// newest other notice of the last alertHours. `more` counts the line's
// other alerts, all listed on the line page.
type LineNotice = { alert: Alert; resolution: Alert | null; resolvedAt: number | null; more: number };

function useLineNotices(): Map<string, LineNotice> {
  const alertHours = useSettings((s) => s.alertHours);
  const [data, setData] = useState<AlertsResponse | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () => fetchAlerts()
      .then((a) => !cancelled && setData(a))
      .catch(() => undefined);
    load();
    const id = setInterval(load, ALERTS_REFRESH_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, []);
  return useMemo(() => {
    const m = new Map<string, LineNotice>();
    if (!data || alertHours === 0) return m;
    const now = Date.now();
    const keepMs = alertHours * HOUR_MS;
    const byId = new Map((data.notifications ?? []).map((a) => [a.id, a]));
    const byLine = new Map<string, Alert[]>();
    for (const a of data.notifications ?? []) {
      for (const l of a.lines ?? []) {
        const list = byLine.get(l.name) ?? [];
        if (!list.includes(a)) list.push(a);
        byLine.set(l.name, list);
      }
    }
    for (const [name, list] of byLine) {
      let shown: Omit<LineNotice, 'more'> | null = null;
      const inc = data.line_incidents?.[name];
      const alert = inc ? byId.get(inc.alert_id) : undefined;
      if (inc && alert) {
        if (inc.resolved_at == null) {
          shown = { alert, resolution: null, resolvedAt: null };
        } else if (now - inc.resolved_at < keepMs) {
          shown = { alert, resolution: byId.get(inc.resolution_id ?? -1) ?? null, resolvedAt: inc.resolved_at };
        }
      }
      if (!shown) {
        // No incident to tell about: the newest other notice, if recent.
        const other = list
          .filter((a) => a.deviation_state !== 'likely' && a.deviation_state !== 'unlikely')
          .filter((a) => (a.created_at ?? 0) >= now - keepMs)
          .sort((x, y) => (y.created_at ?? 0) - (x.created_at ?? 0))[0];
        if (other) shown = { alert: other, resolution: null, resolvedAt: null };
      }
      if (!shown) continue;
      const used = [shown.alert, shown.resolution].filter(Boolean).length;
      m.set(name, { ...shown, more: Math.max(0, list.length - used) });
    }
    return m;
  }, [data, alertHours]);
}

export function ArrivalsPanel({
  stopId, stopClasses, regionalBus, metroLines, loading, error, data, timetableOnly = false, onClose, dataUpdatedAt, refreshMs, mode, modeColor,
  onClearMode,
}: Props) {
  const t = useT();
  const lines = useStableLines(data, timetableOnly);
  const noticeByLine = useLineNotices();
  return (
    <aside
      className="
        opentb-scroll
        pointer-events-auto z-10
        bg-[color:var(--color-canvas-2)]
        border-t border-[color:var(--color-line)] md:border-t-0 md:border-l
        text-[color:var(--color-text-1)]
        w-full md:w-[420px] md:h-full
        max-h-[60dvh] md:max-h-none
        overflow-y-auto overscroll-contain
        rounded-t-2xl md:rounded-none
        shadow-[0_-12px_32px_-8px_rgba(0,0,0,0.6)] md:shadow-none
        pb-[env(safe-area-inset-bottom)] md:pb-0
      "
    >
      <header
        className="
          sticky top-0 z-10
          bg-[color:var(--color-canvas-2)]
          border-b border-[color:var(--color-line-soft)]
          px-4 pt-3.5 pb-3 desktop:pt-3 desktop:pb-2.5
          flex items-start justify-between gap-3
          relative
        "
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {stopClasses && stopClasses.length > 0 && <PinIcon classes={stopClasses} regionalBus={regionalBus} metroLines={metroLines} />}
            <h2 className="text-[20px] desktop:text-[18px] font-bold tracking-tight truncate text-[color:var(--color-text-1)]">
              {data?.stop.stop_name || (loading ? t('Loading…') : t('Pick a stop'))}
            </h2>
          </div>
          {data && (
            <p className="mt-0.5 text-[13px] desktop:text-[12px] text-[color:var(--color-text-2)] truncate">
              {[data.stop.stop_desc, t('Stop {id}', { id: data.stop.stop_id })].filter(Boolean).join(' · ')}
            </p>
          )}
          {mode && (
            <span
              className="mt-2 inline-flex items-center gap-1 rounded-full pl-2.5 pr-1 py-0.5 text-[12px] font-semibold text-white"
              style={{ background: modeColor ?? (isMetroLine(mode) ? METRO_LINE_COLOR[mode] : MODE_COLOR[mode]), color: inkOn(modeColor ?? '#000') }}
            >
              {onlyMode(mode, t)}
              {onClearMode && (
                <button
                  type="button"
                  onClick={onClearMode}
                  aria-label={t('Show all vehicle types')}
                  className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-black/20"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              )}
            </span>
          )}
        </div>
        <div className="shrink-0 -mr-1 flex items-center">
          {stopId && <FavouriteToggle stopId={stopId} />}
          <button
            onClick={onClose}
            aria-label={t('Close')}
            className="
              shrink-0
              w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
              text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
              hover:bg-[color:var(--color-surface)]
              transition-colors
              flex items-center justify-center
            "
          >
            <CloseIcon />
          </button>
        </div>
        {dataUpdatedAt != null && data && (
          <RefreshProgressBar dataUpdatedAt={dataUpdatedAt} refreshMs={refreshMs} />
        )}
      </header>

      <div className="px-3 py-3 space-y-5 desktop:space-y-4">
        {error && (
          <div className="card p-3">
            <p className="text-[13px] text-[color:var(--color-danger)]">
              {t('Couldn’t load arrivals. {error}', { error })}
            </p>
          </div>
        )}
        {!error && loading && (data === null || (timetableOnly && lines.length === 0)) && <Skeleton />}
        {!error && data && timetableOnly && lines.length > 0 && (
          <p role="status" className="flex items-center gap-2 text-[12px] text-[color:var(--color-text-2)]">
            <span aria-hidden className="w-2 h-2 rounded-full bg-[color:var(--color-gold)] animate-pulse" />
            {t('Timetable for now: live times are loading…')}
          </p>
        )}
        {!error && data && !timetableOnly && lines.length === 0 && (
          <div className="card p-4 text-[13px] text-[color:var(--color-text-2)]">
            {mode ? noneOfMode(mode, t) : t('No active service at this stop right now.')}
          </div>
        )}
        {!error && data &&
          lines.map((L) => <LineBlock key={lineKey(L)} line={L} notice={noticeByLine.get(L.name) ?? null} t={t} />)}
      </div>
    </aside>
  );
}

function LineBlock({ line, notice, t }: { line: ArrivalLine; notice: LineNotice | null; t: Translate }) {
  const lang = useLang();
  const limit = useSettings((s) => s.vehiclesPerLine);
  const items = line.vehicles_upcoming.filter(hasEta).slice(0, limit);
  const [open, setOpen] = useState(true);
  // Metro lines wear their own colours, as on the Lines tab (M1 yellow,
  // M2 blue, M3 red...); surface lines their mode colour.
  const color = line.class === 'metro'
    ? resolveColor(line.color)
    : lineModeColor(line.class, line.color) ?? resolveColor(line.color);
  const operator = line.operator && line.operator !== 'stbsa' ? OPERATOR_NAMES[line.operator] ?? line.operator : null;

  // Each direction at the same stop deep-links to its own tour / retour
  // view; null means the upstream didn't say, so the page opens on both.
  const dirParam = line.direction === 0 ? 'tour' : line.direction === 1 ? 'retour' : null;
  const href = `/lines/${encodeURIComponent(line.id)}${dirParam ? `?dir=${dirParam}` : ''}`;

  // "4, 12, 17 min": the next three, as NexTB lists them.
  const mins = items.slice(0, 3).map((u) => Math.max(0, Math.round((u.arriving_time ?? 0) / 60)));
  const summary = mins.length ? `${mins.join(', ')} min` : '-';
  const firstLive = items[0]?.is_live ?? false;

  return (
    <section>
      <div className="flex items-center gap-1">
        <Link
          to={href}
          className="
            flex items-center gap-3 flex-1 min-w-0 rounded-[14px] -m-1 p-1
            hover:bg-[color:var(--color-surface)]
            focus-visible:outline-none focus-visible:bg-[color:var(--color-surface)]
            transition-colors
          "
          aria-label={
            dirParam
              ? t('Open line {name} ({dir})', { name: line.name, dir: t(dirParam === 'tour' ? 'Tour' : 'Retour') })
              : t('Open line {name}', { name: line.name })
          }
        >
          <LinePill name={line.name} cls={line.class} color={color} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 min-w-0">
              <DirectionArrow color={color} />
              <span className={`truncate text-[14px] font-semibold ${line.direction_name ? 'text-[color:var(--color-text-1)]' : 'italic text-[color:var(--color-text-3)]'}`}>
                {line.direction_name ?? vehicleClassLabel(lang, line.class)}
              </span>
            </span>
            {(operator || line.has_disability) && (
              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[color:var(--color-text-3)]">
                {line.has_disability && (
                  <span title={t('Wheelchair accessible')} className="inline-flex"><WheelchairIcon /></span>
                )}
                {operator && <span className="truncate">{t('Operated by {name}', { name: operator })}</span>}
              </span>
            )}
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? t('Hide vehicles') : t('Show vehicles')}
          className="
            shrink-0 h-10 pl-2 pr-1 rounded-full
            hover:bg-[color:var(--color-surface)]
            flex items-center gap-1
            transition-colors
          "
        >
          <span className={`text-[14px] font-bold tabular-nums whitespace-nowrap ${firstLive ? 'text-[color:var(--color-gold)]' : 'text-[color:var(--color-text-2)]'}`}>
            {summary}
          </span>
          <ChevronIcon open={open} />
        </button>
      </div>

      {notice && <LineAlerts notice={notice} href={href} t={t} />}

      {open && items.length > 0 && (
        <ul className="mt-2.5 space-y-2">
          {items.map((u, i) => (u.is_live
            ? <VehicleCard key={`${u.fleet ?? 'l'}-${i}`} entry={u} line={line} t={t} />
            : <ScheduledRow key={`s-${i}-${u.arriving_unix ?? u.arriving_time}`} entry={u} t={t} />))}
        </ul>
      )}
    </section>
  );
}

// The line's number on a pill in its colour, with the mode's icon. Light
// colours (M1 yellow, M5 orange) get dark text and icon so they stay
// readable.
function LinePill({ name, cls, color }: { name: string; cls: string; color: string }) {
  const icon = cls === 'tram' || cls === 'trolleybus' || cls === 'bus' ? modeIconSvg(cls, color, 18) : null;
  return (
    <span
      className="shrink-0 min-w-[84px] h-10 px-3 rounded-[12px] inline-flex items-center justify-center gap-1.5 text-[18px] font-bold tracking-tight"
      style={{ background: color, color: inkOn(color) }}
    >
      {icon && <span aria-hidden className="flex -ml-0.5" dangerouslySetInnerHTML={{ __html: icon }} />}
      {cls === 'metro' && <MetroIcon />}
      {name}
    </span>
  );
}

// The Metrorex logo, on a white chip: straight on the pill, its red V
// vanishes into the M3 red and its colours fight the M1 yellow.
const METROREX_LOGO = metrorexLogoSvg(30);
function MetroIcon() {
  return (
    <span
      aria-hidden
      className="shrink-0 -ml-1 h-[22px] px-1 rounded-[7px] bg-white flex items-center"
      dangerouslySetInnerHTML={{ __html: METROREX_LOGO }}
    />
  );
}

// A live vehicle: ETA with its clock time, AC, passengers and how far it
// still has to go on the left; the vehicle, its model and fleet number
// on the right; the plate under the ETA.
function VehicleCard({ entry, line, t }: { entry: UpcomingEntry; line: ArrivalLine; t: Translate }) {
  const lang = useLang();
  // Only a reporting sensor: `equipped` + null is "sensor offline".
  const onBoard = line.capabilities.passenger_count && entry.passenger_sensor === 'equipped' && entry.on_board != null
    ? entry.on_board : null;
  const distance = entry.distance_m != null && entry.distance_m > 30 ? localNumber(formatDistance(entry.distance_m), lang) : null;
  return (
    <li className="card pl-3.5 pr-3 py-3 flex gap-3">
      <div className="min-w-0 flex-1 flex flex-col gap-1.5">
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-[18px] desktop:text-[17px] font-bold tabular-nums leading-none text-[color:var(--color-text-1)]">
            {t(formatEta(entry.arriving_time, { compact: true }))}
          </span>
          <LiveDot t={t} />
          <ClockTime unix={entry.arriving_unix} />
          {entry.eta_source === 'estimate' && (
            <span
              title={t('OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.')}
              className="text-[11px] font-medium px-1.5 py-px rounded-md bg-[color:var(--color-surface-2)] text-[color:var(--color-text-2)]"
            >
              {t('estimated')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
          {/* Every vehicle says where it stands on AC, "Unknown" included. */}
          <AcBadge ac={entry.ac} t={t} />
          {onBoard != null && (
            <span className="inline-flex items-center gap-1 text-[color:var(--color-text-2)]" title={t('{n} on board', { n: onBoard })}>
              <PersonIcon /> <span className="tabular-nums">{onBoard}</span>
            </span>
          )}
          {distance && (
            <span className="text-[color:var(--color-text-2)]">{t('{distance} away', { distance })}</span>
          )}
        </div>
        {entry.plate && <Plate text={entry.plate} t={t} />}
      </div>
      <div className="shrink-0 w-[46%] max-w-[176px] flex flex-col items-end gap-1">
        <div className="w-full flex items-end justify-end" style={{ height: GLYPH_SLOT.h }}>
          <VehicleGlyph model={entry.model} fleet={entry.fleet} cls={line.class} bodyPx={GLYPH_BODY_PX} />
        </div>
        <div className="flex items-baseline gap-1.5 min-w-0 max-w-full">
          {entry.model && entry.model !== 'Unknown' && (
            <span className="text-[11px] text-[color:var(--color-text-3)] truncate">{entry.model}</span>
          )}
          {entry.fleet && (
            <span className="shrink-0 text-[13px] font-bold tabular-nums text-[color:var(--color-text-1)]" title={t('Fleet number')}>
              #{entry.fleet}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

// A departure from the timetable: no vehicle known yet, so a slim row.
function ScheduledRow({ entry, t }: { entry: UpcomingEntry; t: Translate }) {
  return (
    <li className="
      flex items-center gap-2.5 px-3.5 py-2 rounded-[12px]
      border border-dashed border-[color:var(--color-line)]
      text-[color:var(--color-text-2)]
    ">
      <ClockIcon />
      <span className="text-[14px] font-semibold tabular-nums text-[color:var(--color-text-1)]">
        {t(formatEta(entry.arriving_time, { compact: true }))}
      </span>
      <ClockTime unix={entry.arriving_unix} />
      <span className="ml-auto text-[12px]">{t('Scheduled')}</span>
    </li>
  );
}

// The line's notice (useLineNotices): its title, unfolding to its text;
// the line's other alerts are linked on its page. An incident that is
// over turns green and says since when the line runs normally.
function LineAlerts({ notice, href, t }: { notice: LineNotice; href: string; t: Translate }) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const { alert: a, resolution, resolvedAt, more } = notice;
  const over = resolvedAt != null;
  return (
    <div className={`mt-2 rounded-[12px] text-[color:var(--color-text-1)] ${over ? 'bg-[rgb(74_222_128/0.10)]' : 'bg-[rgb(244_180_58/0.12)]'}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full text-left flex items-start gap-2 px-3 py-2"
      >
        <span className={`mt-0.5 ${over ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-warn)]'}`}>
          {over ? <ResolvedIcon /> : <WarningIcon />}
        </span>
        <span className="flex-1 min-w-0">
          <span className={`block text-[13px] leading-snug ${over ? 'font-medium text-[color:var(--color-text-2)]' : 'font-semibold'} ${open ? '' : 'line-clamp-2'}`}>
            {a.title}
          </span>
          {over && (
            <span className="block mt-0.5 text-[12px] font-semibold text-[color:var(--color-ok)]">
              {t('Back to normal since {time}', { time: endedAt(resolvedAt, locale) })}
            </span>
          )}
        </span>
        <span className="mt-0.5 text-[color:var(--color-text-3)]"><ChevronIcon open={open} small /></span>
      </button>
      {open && (
        <div className="px-3 pb-2.5 pl-9">
          {resolution?.message && (
            <div
              className="prose-opentb mb-2 text-[12px] text-[color:var(--color-text-1)]"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(resolution.message) }}
            />
          )}
          {a.message && (
            <div
              className="prose-opentb text-[12px] text-[color:var(--color-text-2)]"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(a.message) }}
            />
          )}
          <p className="mt-1.5 text-[11px] text-[color:var(--color-text-3)]">
            {formatRelativeDate(a.created_at, locale)}
            {more > 0 && (
              <>
                {' · '}
                <Link to={href} className="underline hover:text-[color:var(--color-text-1)]">
                  {t('{n} more on the line page', { n: more })}
                </Link>
              </>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

// "13:50", or "Wed 22:40" when that was not today (Bucharest time).
function endedAt(ms: number, locale: string): string {
  const tz = 'Europe/Bucharest';
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: tz });
  const today = day(new Date(ms)) === day(new Date());
  return new Date(ms).toLocaleString(locale, {
    ...(today ? {} : { weekday: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
    timeZone: tz,
  });
}

// A Romanian registration plate: white, the blue EU band with RO.
function Plate({ text, t }: { text: string; t: Translate }) {
  return (
    <span
      title={t('Registration plate')}
      className="self-start inline-flex items-stretch h-[20px] rounded-[4px] overflow-hidden border border-[#1b1f27]/60 bg-white text-[#111] shadow-sm"
    >
      <span className="w-[12px] bg-[#003399] text-[#FFCC00] text-[6px] font-bold leading-none flex flex-col items-center justify-end pb-[2px]">RO</span>
      <span className="px-1.5 flex items-center text-[11.5px] font-bold tracking-[0.06em] [font-family:var(--font-mono)]">{text}</span>
    </span>
  );
}

function ClockTime({ unix }: { unix: number | null | undefined }) {
  if (unix == null) return null;
  const d = new Date(unix * 1000);
  const hhmm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });
  return <span className="text-[12px] tabular-nums text-[color:var(--color-text-3)]">{hhmm}</span>;
}

function LiveDot({ t }: { t: Translate }) {
  return (
    <span title={t('Live position')} role="img" aria-label={t('Live')} className="relative inline-flex w-2 h-2 self-center">
      <span className="absolute inset-0 rounded-full bg-[color:var(--color-ok)] opacity-60 animate-ping motion-reduce:animate-none" />
      <span className="relative w-2 h-2 rounded-full bg-[color:var(--color-ok)]" />
    </span>
  );
}

// Dark ink on light backgrounds, white on the rest (WCAG relative
// luminance; 0.4 keeps white on the mode reds, greens and blues).
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1C2027' : '#FFFFFF';
}

// "1.9 km" -> "1,9 km" in Romanian.
function localNumber(s: string, lang: string): string {
  return lang === 'ro' ? s.replace('.', ',') : s;
}

function resolveColor(c: string | null | undefined): string {
  if (!c) return '#7a8290';
  const s = c.startsWith('#') ? c : `#${c}`;
  if (/^#(0+|f+)$/i.test(s.replace(/^#/, ''))) return '#7a8290';
  return s;
}

function DirectionArrow({ color }: { color: string }) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" className="shrink-0" fill="none"
      stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function ChevronIcon({ open, small = false }: { open: boolean; small?: boolean }) {
  const s = small ? 14 : 18;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden
      className={`shrink-0 text-[color:var(--color-text-2)] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0">
      <circle cx="12" cy="4.5" r="2.5" />
      <path d="M9 8.5h6a1.5 1.5 0 0 1 1.5 1.5v5.2a1 1 0 0 1-2 0V11h-.6v10a1.2 1.2 0 0 1-2.4 0v-5.5h-1V21a1.2 1.2 0 0 1-2.4 0V11h-.6v4.2a1 1 0 0 1-2 0V10A1.5 1.5 0 0 1 9 8.5Z" />
    </svg>
  );
}

function WheelchairIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <circle cx="10" cy="4" r="1.6" fill="currentColor" stroke="none" />
      <path d="M10 7.5v6h5l2.5 5.5M10 10h4.5" />
      <path d="M7.2 11.2a5 5 0 1 0 7.3 6.2" />
    </svg>
  );
}

function ResolvedIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.8 2.8L16 10" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9.5v4M12 17h.01" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden className="shrink-0 text-[color:var(--color-text-3)]">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

function Skeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      {[1, 2].map((i) => (
        <div key={i}>
          <div className="flex items-center gap-3">
            <div className="h-10 w-[84px] rounded-[12px] bg-[color:var(--color-surface-2)]" />
            <div className="h-3 w-32 bg-[color:var(--color-surface-2)] rounded" />
            <div className="ml-auto h-4 w-16 bg-[color:var(--color-surface-2)] rounded" />
          </div>
          <div className="mt-2.5 card h-[84px]" />
        </div>
      ))}
    </div>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
