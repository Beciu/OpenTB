import { createContext, memo, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { inkOn } from '../lib/ink';
import { Link } from 'react-router-dom';
import DOMPurify from 'dompurify';
import type { Alert, AlertsResponse, ArrivalLine, Stop, StopArrivalsResponse, UpcomingEntry } from '../types';
import type { StopArrivalsState } from '../lib/stopsArrivals';
import { fetchAlerts, postPlate } from '../api';
import { hasEta, lineKey, shownVehicles, visibleLines } from '../lib/arrivals';
import { groupArrivalLines, lineHref } from '../lib/lineGroups';
import { alertText } from '../lib/alertText';
import { clockTime, etaMinutes, formatDistance, formatEta, formatRelativeDate } from '../format';
import { useT, vehicleClassLabel, useLang, useLocale, type Translate } from '../lib/i18n';
import { useSettings } from '../store';
import { VehicleGlyph } from './VehicleGlyph';
import { spriteSlot } from './vehicleImages';
import { RefreshProgressBar } from './RefreshProgressBar';
import { METRO_LINE_COLOR, MODE_COLOR, isMetroLine, type StopMode, type SurfaceMode } from './mapConfig';
import { modeIconSvg } from './modeIcons';
import { metrorexLogoSvg } from './stopMarkers';
import { FavouriteToggle, StackIcon, stopGroupTitle } from './FavouriteStops';
import { PinIcon } from './StopSearch';
import { AcBadge, acTone } from './AcBadge';
import { Sheet } from './Sheet';
import { StopTimetable, arrivalLineColor, type TimetableStop } from './StopTimetable';
import { openStopTag } from '../lib/openStops';

// The stop's arrivals panel (the "info tab"), laid out after NexTB's: per
// line a coloured pill with its next few arrivals, then a card for each
// vehicle with its ETA, AC and passengers and the vehicle drawn beside.
// Every vehicle states its AC (AcBadge), unknown included.
// Where it differs: the pill wears the line's mode colour and icon (as on
// the map and the Lines tab); the direction and operator sit beside it;
// a line folds away with its chevron; live cards add the distance still
// to go, the plate, the model and a wheelchair sign beside a step-free
// vehicle, on one fixed three-row template; timetable departures are slim
// rows so live vehicles stand out; and a line's STB warning shows under
// its pill.
//
// Several stops can be open together (a change between lines): "Add
// stop" picks another on the map, "Other stops here" adds the rest of
// the station in one tap. The panel then lists each stop's arrivals one
// under the other; the map shows the vehicles of the one tapped last
// ("On the map"), and the star saves the stops as one favourite.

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
  // The stop as the map knows it: its name shows before any answer.
  stop?: Stop | null;
  // Modes serving the stop, for the split ring beside its name.
  stopClasses?: string[];
  regionalBus?: boolean;
  metroLines?: string[];
  loading: boolean;
  error: string | null;
  data: StopArrivalsResponse | null;
  // Folded away by the user: on phones the sheet shrinks to its header,
  // on desktop the panel to a strip at the edge (useSheetDrag).
  minimized?: boolean;
  onMinimizedChange?: (minimized: boolean) => void;
  // Phones: dragged all the way up, the sheet fills the screen and the
  // map no longer shows. Folding it goes back to the usual height first.
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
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
  // Several stops open together (MapPage), each with its own arrivals,
  // listed one under the other. `data`, `loading` and the rest above are
  // the active stop's: the one whose vehicles the map shows.
  sections?: Array<{ stop: Stop; state: StopArrivalsState }>;
  activeId?: string | null;
  // The stop shown alone on the map ("Show on map"), else all are.
  soloId?: string | null;
  onActivate?: (stop: Stop) => void;
  // A live vehicle's picture tapped: the map goes to it (MapPage).
  onPickVehicle?: (line: { id: string | number; name: string }, fleet: string) => void;
  // Whether that vehicle is on the map to be shown; all are when absent.
  canPickVehicle?: (line: { id: string | number; name: string }, fleet: string) => boolean;
  onRemove?: (stopId: string) => void;
  // Picking another stop on the map to open as well.
  onAddStop?: () => void;
  // The station's other stops, all opened in one tap.
  siblings?: number;
  onAddSiblings?: () => void;
  // As many stops are open as there may be (`maxStops`).
  full?: boolean;
  maxStops?: number;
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
    // A split line's branches read as one line (lib/lineGroups).
    const lines = groupArrivalLines(visibleLines(data));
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
  stopId, stop, stopClasses, regionalBus, metroLines, loading, error, data, timetableOnly = false, onClose, dataUpdatedAt, refreshMs, mode, modeColor,
  onClearMode, minimized = false, onMinimizedChange, expanded = false, onExpandedChange,
  sections, activeId, soloId = null, onActivate, onPickVehicle, canPickVehicle, onRemove, onAddStop, siblings = 0, onAddSiblings, full = false, maxStops = 4,
}: Props) {
  const t = useT();
  const noticeByLine = useLineNotices();
  const group = sections && sections.length >= 2 ? sections : null;
  const at = data?.stop ?? stop;
  const stopName = group
    ? stopGroupTitle(group.map((g) => g.stop.stop_name))
    : at?.stop_name || (loading ? t('Loading…') : t('Pick a stop'));
  // The stops' timetable (StopTimetable): the active one first shown,
  // the other open stops a pick away.
  const [timetableOpen, setTimetableOpen] = useState(false);
  const timetableStops: TimetableStop[] = group
    ? group.map((g, i) => ({ stop: g.stop, lines: (g.stop.stop_id === activeId ? data : g.state.data)?.lines ?? [], tag: openStopTag(i) }))
    : data ? [{ stop: data.stop, lines: data.lines }] : [];
  const hasTimetable = timetableStops.some((s) => s.lines.length > 0);
  const pickCtx = useMemo(() => (onPickVehicle ? { go: onPickVehicle, can: canPickVehicle } : null), [onPickVehicle, canPickVehicle]);
  return (
    <PickVehicle.Provider value={pickCtx}>
    {/* On document.body: on phones the panel's wrapper lets touches through
        to the map (pointer-events: none), and the sheet took that on, so
        it wouldn't scroll and a tap on a chip closed the stop. */}
    {timetableOpen && hasTimetable && createPortal(
      <StopTimetable stops={timetableStops} initialStopId={activeId ?? data?.stop.stop_id ?? ''} onClose={() => setTimetableOpen(false)} />,
      document.body,
    )}
    <Sheet
      minimized={minimized}
      onMinimizedChange={onMinimizedChange}
      expanded={expanded}
      onExpandedChange={onExpandedChange}
      title={stopName}
      showLabel={t('Show arrivals')}
      hideLabel={t('Minimise arrivals')}
      headerClassName="px-4 pt-3.5 pb-3 desktop:pt-3 desktop:pb-2.5 items-start gap-3"
      header={(
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {group ? <StackIcon /> : stopClasses && stopClasses.length > 0 && <PinIcon classes={stopClasses} regionalBus={regionalBus} metroLines={metroLines} />}
            <h2 className="text-[20px] desktop:text-[18px] font-bold tracking-tight truncate text-[color:var(--color-text-1)]">
              {stopName}
            </h2>
          </div>
          {group ? (
            <p className="mt-0.5 text-[13px] desktop:text-[12px] text-[color:var(--color-text-2)] truncate">
              {t('{n} stops open together', { n: group.length })}
            </p>
          ) : at && (
            <p className="mt-0.5 text-[13px] desktop:text-[12px] text-[color:var(--color-text-2)] truncate">
              {[at.stop_desc, t('Stop {id}', { id: at.stop_id })].filter(Boolean).join(' · ')}
            </p>
          )}
          {mode && !group && <ModeChip mode={mode} modeColor={modeColor} onClearMode={onClearMode} t={t} />}
        </div>
      )}
      actions={(
        <>
          {hasTimetable && (
            <button
              type="button"
              onClick={() => setTimetableOpen(true)}
              aria-label={t('Timetable')}
              title={t('Timetable')}
              className="
                shrink-0
                w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
                text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
                hover:bg-[color:var(--color-surface)]
                transition-colors
                flex items-center justify-center
              "
            >
              <TimetableIcon />
            </button>
          )}
          {stopId && <FavouriteToggle stopId={stopId} stopIds={group?.map((g) => g.stop.stop_id)} />}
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
        </>
      )}
      headerExtra={dataUpdatedAt != null && data && (
        <RefreshProgressBar dataUpdatedAt={dataUpdatedAt} refreshMs={refreshMs} />
      )}
    >
      <div className="px-3 py-3 space-y-5 desktop:space-y-4">
        {(data?.primary_down || group?.some((g) => g.state.data?.primary_down)) && <BackupNotice t={t} />}
        {(onAddStop || (onAddSiblings && siblings > 0) || (group && full)) && (
          <AddStops onAddStop={onAddStop} siblings={siblings} onAddSiblings={onAddSiblings} full={full} maxStops={maxStops} t={t} />
        )}
        {/* Several stops: their cards together, one under the other, each
            in its own colour and letter (lib/openStops), as tagged on the
            map. Tapping one puts its vehicles on the map. */}
        {group && (
          <ul className="card p-1.5 space-y-1" aria-label={t('{n} stops open together', { n: group.length })}>
            {group.map((g, i) => (
              <li key={g.stop.stop_id}>
                <StopSectionHeader
                  stop={g.stop}
                  tag={openStopTag(i)}
                  active={g.stop.stop_id === soloId}
                  onActivate={() => onActivate?.(g.stop)}
                  onRemove={() => onRemove?.(g.stop.stop_id)}
                  t={t}
                />
              </li>
            ))}
          </ul>
        )}
        {/* One stop or several, each stop's lines sit in a section keyed
            by the stop, so opening a second stop or closing back to one
            keeps the first one's line order and folded lines. With
            several, each section starts with a band in its stop's colour
            (letter, name, where its lines go) and keeps that colour down
            its left edge. */}
        {(group ?? [null]).map((g, i) => {
          const active = !g || g.stop.stop_id === activeId;
          const tag = g ? openStopTag(i) : null;
          const shown = active || !g ? data : g.state.data;
          return (
            <section
              key={g?.stop.stop_id ?? stopId ?? ''}
              data-open-stop={g?.stop.stop_id}
              className={g ? 'space-y-3 border-l-4 pl-2.5 -ml-0.5' : 'space-y-3'}
              style={tag ? { borderColor: tag.color } : undefined}
              aria-label={g?.stop.stop_name}
            >
              {g && tag && <StopBand stop={g.stop} tag={tag} lines={shown?.lines ?? []} active={g.stop.stop_id === soloId} t={t} />}
              {g && active && mode && <ModeChip mode={mode} modeColor={modeColor} onClearMode={onClearMode} t={t} />}
              {active || !g ? (
                <StopLines data={data} loading={loading} error={error} timetableOnly={timetableOnly} mode={mode ?? null} notices={noticeByLine} t={t} />
              ) : (
                <StopLines data={g.state.data} loading={g.state.loading} error={g.state.error} timetableOnly={g.state.timetableOnly} mode={null} notices={noticeByLine} t={t} />
              )}
            </section>
          );
        })}
      </div>
    </Sheet>
    </PickVehicle.Provider>
  );
}

// A live vehicle's picture tapped in the list: the map shows it (MapPage).
const PickVehicle = createContext<{ go: NonNullable<Props['onPickVehicle']>; can?: Props['canPickVehicle'] } | null>(null);

// The stop's letter on its colour (lib/openStops).
function StopLetter({ tag, size = 22 }: { tag: { letter: string; color: string }; size?: number }) {
  return (
    <span
      aria-hidden
      className="shrink-0 grid place-items-center rounded-full font-extrabold"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.55), background: tag.color, color: inkOn(tag.color) }}
    >
      {tag.letter}
    </span>
  );
}

// The band over one stop's arrivals while several are open: its letter
// and name in its colour, and where its lines go from there.
function StopBand({ stop, tag, lines, active, t }: {
  stop: Stop; tag: { letter: string; color: string }; lines: ArrivalLine[]; active: boolean; t: Translate;
}) {
  const heads = [...new Set(lines.map((L) => L.direction_name).filter((d): d is string => !!d))];
  return (
    <div
      className="flex items-center gap-2 rounded-[12px] px-2.5 py-1.5"
      style={{ background: `color-mix(in srgb, ${tag.color} 16%, transparent)` }}
    >
      <StopLetter tag={tag} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold truncate text-[color:var(--color-text-1)]">{stop.stop_name}</span>
        {heads.length > 0 && (
          <span className="block text-[12px] text-[color:var(--color-text-2)] truncate">
            {t('Towards {places}', { places: heads.join(', ') })}
          </span>
        )}
      </span>
      {active && (
        <span className="shrink-0 text-[11px] font-semibold text-[color:var(--color-primary-text)]">{t('On the map')}</span>
      )}
    </div>
  );
}

// About a phone screen of lines.
const FIRST_LINES = 5;

// One stop's arrivals: its lines, or why there are none yet.
function StopLines({ data, loading, error, timetableOnly, mode, notices, t }: {
  data: StopArrivalsResponse | null;
  loading: boolean;
  error: string | null;
  timetableOnly: boolean;
  mode: StopMode | null;
  notices: Map<string, LineNotice>;
  t: Translate;
}) {
  const lines = useStableLines(data, timetableOnly);
  // The first lines show at once; the rest, and every refresh after, are
  // drawn when the phone has a moment, so they never hold up a finger.
  const calm = useDeferredValue(lines);
  const shown = calm.length > 0 ? calm : lines.slice(0, FIRST_LINES);
  // One failed refresh keeps the last arrivals; the error shows only with none.
  const failed = error && (!data || (timetableOnly && lines.length === 0));
  return (
    <>
      {failed && (
        <div className="card p-3">
          <p className="text-[13px] text-[color:var(--color-danger)]">
            {t('Couldn’t load arrivals. {error}', { error })}
          </p>
        </div>
      )}
      {!failed && loading && (data === null || (timetableOnly && lines.length === 0)) && <Skeleton />}
      {!failed && data && timetableOnly && lines.length > 0 && (
        <p role="status" className="flex items-center gap-2 text-[12px] text-[color:var(--color-text-2)]">
          <span aria-hidden className={`w-2 h-2 rounded-full ${error ? 'bg-[color:var(--color-danger)]' : 'bg-[color:var(--color-gold)] animate-pulse'}`} />
          {error ? t('Couldn’t load arrivals. {error}', { error }) : t('Timetable for now: live times are loading…')}
        </p>
      )}
      {!failed && data && !timetableOnly && lines.length === 0 && (
        <div className="card p-4 text-[13px] text-[color:var(--color-text-2)]">
          {mode ? noneOfMode(mode, t) : t('No active service at this stop right now.')}
        </div>
      )}
      {!failed && data &&
        shown.map((L) => <LineBlock key={lineKey(L)} line={L} notice={notices.get(L.name) ?? null} t={t} />)}
    </>
  );
}

// "Trams only": the mode picked from the stop's badges; × shows them all.
function ModeChip({ mode, modeColor, onClearMode, t }: {
  mode: StopMode; modeColor?: string; onClearMode?: () => void; t: Translate;
}) {
  return (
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
  );
}

// info.stb, the live source, is down: the times are its timetable.
function BackupNotice({ t }: { t: Translate }) {
  return (
    <p role="status" className="flex items-center gap-2 rounded-[12px] px-3 py-2 bg-[rgb(244_180_58/0.12)] text-[13px] font-semibold text-[color:var(--color-text-1)]">
      <span className="text-[color:var(--color-warn)]"><WarningIcon /></span>
      {t('info.stb is down. Showing timetables.')}
    </p>
  );
}

// "+ Add stop" and "+ Other stops here (3)" at the top of the panel; a
// note instead once as many stops are open as there may be.
function AddStops({ onAddStop, siblings, onAddSiblings, full, maxStops, t }: {
  onAddStop?: () => void; siblings: number; onAddSiblings?: () => void; full: boolean; maxStops: number; t: Translate;
}) {
  if (full) {
    return (
      <p className="text-[12px] text-[color:var(--color-text-3)]">
        {t('Up to {n} stops can be open at once.', { n: maxStops })}
      </p>
    );
  }
  const chip = `
    inline-flex items-center gap-1.5 rounded-full
    border border-dashed border-[color:var(--color-line)]
    px-3 py-1.5 text-[13px] font-semibold text-[color:var(--color-text-1)]
    hover:bg-[color:var(--color-surface)] hover:border-[color:var(--color-primary)]
    transition-colors
  `;
  return (
    <div className="flex flex-wrap gap-2">
      {onAddStop && (
        <button type="button" onClick={onAddStop} className={chip}>
          <PlusIcon />
          {t('Add stop')}
        </button>
      )}
      {onAddSiblings && siblings > 0 && (
        <button type="button" onClick={onAddSiblings} className={chip}>
          <PlusIcon />
          {t('Other stops here ({n})', { n: siblings })}
        </button>
      )}
    </div>
  );
}

// A stop's card while several are open, in the stack at the top of the
// panel: its letter and colour, tap it to show its vehicles on the map,
// × to close only this stop.
function StopSectionHeader({ stop, tag, active, onActivate, onRemove, t }: {
  stop: Stop; tag: { letter: string; color: string }; active: boolean; onActivate: () => void; onRemove: () => void; t: Translate;
}) {
  return (
    <div
      className="flex items-center gap-1 rounded-[12px] border-2 pl-2 pr-1 py-0.5 transition-colors"
      style={{
        borderColor: active ? tag.color : 'transparent',
        background: `color-mix(in srgb, ${tag.color} ${active ? 18 : 8}%, transparent)`,
      }}
    >
      <button
        type="button"
        onClick={onActivate}
        aria-pressed={active}
        className="min-w-0 flex-1 flex items-center gap-2 py-1 text-left"
      >
        <StopLetter tag={tag} size={24} />
        <PinIcon classes={stop.classes ?? []} regionalBus={stop.regional_bus_only} metroLines={stop.metro_lines} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold truncate text-[color:var(--color-text-1)]">{stop.stop_name}</span>
          <span className="block text-[12px] text-[color:var(--color-text-2)] truncate">
            {[stop.stop_desc, t('Stop {id}', { id: stop.stop_id })].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className={`shrink-0 text-[11px] font-semibold ${active ? 'text-[color:var(--color-primary-text)]' : 'text-[color:var(--color-text-2)]'}`}>
          {active ? t('Show all stops') : t('Show on map')}
        </span>
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('Close {name}', { name: stop.stop_name })}
        title={t('Close {name}', { name: stop.stop_name })}
        className="
          shrink-0 w-9 h-9 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          hover:bg-[color:var(--color-surface-2)]
          flex items-center justify-center transition-colors
        "
      >
        <CloseIcon />
      </button>
    </div>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden
      className="text-[color:var(--color-primary)]">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const LineBlock = memo(function LineBlock({ line, notice, t }: { line: ArrivalLine; notice: LineNotice | null; t: Translate }) {
  const lang = useLang();
  const limit = useSettings((s) => s.vehiclesPerLine);
  const items = shownVehicles(line, limit);
  const times = items.filter(hasEta);
  const [open, setOpen] = useState(true);
  // Metro lines wear their own colours, as on the Lines tab (M1 yellow,
  // M2 blue, M3 red...); surface lines their mode colour.
  const color = arrivalLineColor(line);
  const operator = line.operator && line.operator !== 'stbsa' ? OPERATOR_NAMES[line.operator] ?? line.operator : null;

  // Each direction at the same stop deep-links to its own tour / retour
  // view (a split line's, to its destination); null means the upstream
  // didn't say, so the page opens on both.
  const dirParam = line.group || line.direction == null ? null : line.direction === 0 ? 'tour' : 'retour';
  const href = lineHref(line);

  // "4, 12, 17 min": the next three, as NexTB lists them.
  // Under 30 s it says "Now", as the card does (in Romanian that is "0 min").
  const now = t('Now');
  const mins = times.slice(0, 3).map((u) => (u.arriving_time ?? 0) < 30 && !/\d/.test(now) ? now : String(etaMinutes(u.arriving_time ?? 0, line.class === 'metro')));
  const summary = mins.length ? `${mins.join(', ')}${/\d$/.test(mins[mins.length - 1]) ? ' min' : ''}` : '-';
  // A waiting vehicle is tracked, but its time is the timetable's.
  const firstLive = !!times[0]?.is_live && !times[0].waiting;

  return (
    <section className="flow-root">
      {/* The browser skips lines scrolled out of sight (content-visibility);
          the padding leaves room for the cards' shadows, which it cuts. */}
      <div className="-m-3 p-3 [content-visibility:auto] [contain-intrinsic-size:auto_240px]">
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
              : line.group && line.direction_name
                ? t('Open line {name} ({dir})', { name: line.name, dir: line.direction_name })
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
            {operator && (
              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[color:var(--color-text-3)]">
                <span className="truncate">{t('Operated by {name}', { name: operator })}</span>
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
            : metroTrain(line)
              ? <MetroTrainCard key={`m-${i}-${u.arriving_unix ?? u.arriving_time}`} entry={u} src={metroTrain(line)!} t={t} />
              : <ScheduledRow key={`s-${i}-${u.arriving_unix ?? u.arriving_time}`} entry={u} cls={line.class} t={t} />))}
        </ul>
      )}
      </div>
    </section>
  );
});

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

// A live vehicle, in two columns:
//   left:  ETA · live dot · clock | AC · wheelchair | passengers · distance · "estimated"
//   right: vehicle | model · #fleet | plate
// With the "cardAllDetails" setting on and room for it (a card at least
// 22rem wide, i.e. not a phone), every detail shows, even with no data:
// "Unknown" AC, "?" passengers, a dash for an unknown distance ("At the
// stop" when it's within 30 m), "Unknown model", an
// "Unknown plate" placeholder. On a narrow card, or with the setting off,
// only what the feed actually gives (and isn't 0) shows, and the columns
// close up. The vehicle sits in a fixed-width box; the model wraps rather
// than being cut off.
const VEHICLE_BOX_W = Math.min(GLYPH_SLOT.w, 150);
// Written out in full so Tailwind generates them.
const WIDE_ONLY = {
  flex: 'hidden @min-[22rem]:flex',
  'inline-flex': 'hidden @min-[22rem]:inline-flex',
  inline: 'hidden @min-[22rem]:inline',
} as const;

function VehicleCard({ entry, line, t }: { entry: UpcomingEntry; line: ArrivalLine; t: Translate }) {
  const lang = useLang();
  const pick = useContext(PickVehicle);
  const allDetails = useSettings((s) => s.cardAllDetails);
  // A detail with no data: shown (as a placeholder) only on a wide card
  // with the setting on, hidden otherwise.
  const shown = (empty: boolean, display: keyof typeof WIDE_ONLY) =>
    !empty ? display : allDetails ? WIDE_ONLY[display] : 'hidden';
  // Only a reporting sensor counts: `equipped` + null is "sensor offline".
  const onBoard = line.capabilities.passenger_count && entry.passenger_sensor === 'equipped' && entry.on_board != null
    ? entry.on_board : null;
  const distance = entry.distance_m != null && entry.distance_m > 30 ? localNumber(formatDistance(entry.distance_m), lang) : null;
  // Within 30 m the vehicle is at the stop: said in words, not as a distance.
  const atStop = entry.distance_m != null && entry.distance_m <= 30;
  const timetabled = entry.waiting && entry.arriving_time != null;
  const model = entry.model && entry.model !== 'Unknown' ? entry.model : null;
  const acKnown = acTone(entry.ac) !== 'unknown';
  // Each vehicle's own step-free flag (info.stb tells it per vehicle,
  // backend stepFree); a vehicle not known yet shows no sign.
  const wheelchair = entry.step_free ? (
    <span title={t('Wheelchair accessible')} role="img" aria-label={t('Wheelchair accessible')} className="inline-flex text-[#1565C0]">
      <WheelchairIcon size={12} />
    </span>
  ) : null;
  // The whole card puts its vehicle in the middle of the map.
  // Only a vehicle the map draws (canPick): another line's on the Lines tab isn't.
  const onPick = pick && entry.fleet && (!pick.can || pick.can(line, entry.fleet))
    ? () => pick.go(line, entry.fleet!) : null;
  const pickLabel = entry.fleet ? t('Show #{fleet} on the map', { fleet: entry.fleet }) : undefined;
  // A plate seen once for this vehicle stays shown, so one answer that
  // lacks it doesn't flash the "type the plate" box.
  if (entry.fleet && entry.plate) seenPlates.set(entry.fleet, entry.plate);
  const plate = entry.plate ?? (entry.fleet ? seenPlates.get(entry.fleet) : undefined);
  // Close to the stop with no plate on record: the rider can read it off.
  const askPlate = !!entry.fleet && !plate && !entry.returning && !entry.waiting
    && entry.arriving_time != null && entry.arriving_time <= PLATE_ASK_S;
  return (
    <>
    <li
      className={`@container card px-3 py-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-start ${onPick ? 'cursor-pointer hover:bg-[color:var(--color-surface-2)] transition-colors' : ''}`}
      {...(onPick && {
        role: 'button',
        tabIndex: 0,
        title: pickLabel,
        onClick: onPick,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(); } },
      })}
    >
      <div className="min-w-0 flex flex-col gap-1">
        <div className="h-[30px] flex items-center gap-2 whitespace-nowrap">
          {entry.arriving_time == null ? (
            <span className="whitespace-normal text-[13px] font-bold leading-tight text-[color:var(--color-text-1)]">
              {t('Waiting at the terminus')}
            </span>
          ) : (
            <span className="text-[18px] desktop:text-[17px] font-bold tabular-nums leading-none text-[color:var(--color-text-1)]">
              {t(formatEta(entry.arriving_time, { compact: true }))}
            </span>
          )}
          {/* A waiting vehicle's time is the timetable's, not a live one. */}
          {!timetabled && <LiveDot t={t} />}
          <ClockTime unix={entry.arriving_unix} />
          {timetabled && (
            <span className="text-[11px] font-medium px-1.5 py-px rounded-md bg-[color:var(--color-surface-2)] text-[color:var(--color-text-2)]">{t('Scheduled')}</span>
          )}
        </div>
        {/* Every vehicle can say where it stands on AC, "Unknown" included.
            Wheelchair access sits after it; when the AC row is hidden it
            moves between the passengers and the distance below. */}
        <span className={`${shown(!acKnown, 'flex')} items-center gap-2.5 text-[12px] whitespace-nowrap`}>
          <AcBadge ac={entry.ac} t={t} />
          {wheelchair}
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[color:var(--color-text-2)]">
          <span className={`${shown(!onBoard, 'inline-flex')} items-center gap-1 whitespace-nowrap`} title={onBoard != null ? t('{n} on board', { n: onBoard }) : t('Passengers on board not known')}>
            <PersonIcon /> <span className="tabular-nums">{onBoard ?? '?'}</span>
          </span>
          {wheelchair && (
            <span className={acKnown ? 'hidden' : allDetails ? 'inline-flex @min-[22rem]:hidden' : 'inline-flex'}>{wheelchair}</span>
          )}
          <span className={`${shown(!distance && !atStop, 'inline')} whitespace-nowrap`}>
            {timetabled ? t('Waiting at the terminus') : atStop ? t('At the stop') : distance ? t('{distance} away', { distance }) : '—'}
          </span>
          {entry.eta_source === 'estimate' && (
            <span
              title={t(entry.returning
                ? 'Still finishing the other direction. OpenTB’s estimate: the soonest it can be here.'
                : 'OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.')}
              className="text-[11px] font-medium px-1.5 py-px rounded-md bg-[color:var(--color-surface-2)]"
            >
              {t(entry.returning ? 'on its way back' : 'estimated')}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1 text-right">
        <div className="h-[30px] flex items-center">
          <span className="flex items-center justify-end" style={{ width: VEHICLE_BOX_W }}>
            <VehicleGlyph model={entry.model} fleet={entry.fleet} cls={line.class} bodyPx={GLYPH_BODY_PX} />
          </span>
        </div>
        <div className="flex items-baseline justify-end gap-1.5" style={{ maxWidth: VEHICLE_BOX_W + 30 }}>
          <span className={`${shown(!model, 'inline')} min-w-0 text-[11px] leading-snug text-[color:var(--color-text-3)] break-words`}>
            {model ?? t('Unknown model')}
          </span>
          {entry.fleet && (
            <span className="shrink-0 text-[13px] font-bold tabular-nums text-[color:var(--color-text-1)]" title={t('Fleet number')}>
              #{entry.fleet}
            </span>
          )}
        </div>
        <span className={shown(!plate, 'flex')}>
          {plate
            ? <Plate text={plate} t={t} />
            : (
              <span className="h-[20px] px-2 inline-flex items-center rounded-[4px] border border-dashed border-[color:var(--color-line)] text-[11px] text-[color:var(--color-text-3)]">
                {t('Unknown plate')}
              </span>
            )}
        </span>
      </div>
    </li>
    {askPlate && <PlatePrompt fleet={entry.fleet!} t={t} />}
    </>
  );
}

// Asked within this many seconds of the vehicle reaching the stop.
const PLATE_ASK_S = 180;
// Plates seen in this session, by fleet number (see askPlate).
const seenPlates = new Map<string, string>();
// Plates this device sent, by fleet number, and until when it can change
// them (the server's 10 minutes, backend services/plateReports). Kept in
// storage so the vehicle isn't asked about again after a reload; a device
// is never asked twice about one vehicle.
const SENT_KEY = 'opentb-plates-sent';
type Sent = Record<string, { plate: string; until: number }>;
function readSent(): Sent {
  try { return JSON.parse(localStorage.getItem(SENT_KEY) ?? '{}') as Sent; } catch { return {}; }
}
function saveSent(fleet: string, plate: string, until: number): void {
  try {
    const all = readSent();
    // Forget vehicles answered over 30 days ago.
    for (const [k, v] of Object.entries(all)) if (v.until < Date.now() - 30 * 86_400_000) delete all[k];
    all[fleet] = { plate, until };
    localStorage.setItem(SENT_KEY, JSON.stringify(all));
  } catch { /* storage off: asked again after a reload */ }
}

export function PlatePrompt({ fleet, t, label }: { fleet: string; t: Translate; label?: string }) {
  const [sent, setSent] = useState(() => readSent()[fleet] ?? null);
  const [value, setValue] = useState(sent?.plate ?? '');
  const [editing, setEditing] = useState(!sent);
  const [state, setState] = useState<'idle' | 'sending' | 'bad' | 'failed'>('idle');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!sent || now >= sent.until) return;
    const id = setTimeout(() => setNow(Date.now()), Math.min(sent.until - now, 30_000));
    return () => clearTimeout(id);
  }, [sent, now]);
  // Answered and past the time to change it: nothing more to ask.
  if (sent && now >= sent.until && !editing) return null;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setState('sending');
    const r = await postPlate(fleet, value);
    if (r.ok) {
      const until = r.until ?? Date.now() + 10 * 60_000;
      const plate = r.plate ?? value;
      saveSent(fleet, plate, until);
      setSent({ plate, until });
      setValue(plate);
      setNow(Date.now());
      setEditing(false);
      setState('idle');
    } else if (r.code === 'PLATE_KNOWN' || r.code === 'ALREADY_SENT' || r.code === 'DAILY_LIMIT') {
      saveSent(fleet, value, 0);
      setSent({ plate: value, until: 0 });
      setEditing(false);
    } else setState(r.code === 'BAD_PLATE' ? 'bad' : 'failed');
  };

  if (sent && !editing) {
    const left = Math.max(1, Math.ceil((sent.until - now) / 60_000));
    return (
      <li className="px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        <span className="text-[color:var(--color-ok)]">{t('Thank you! Plate {plate} sent.', { plate: sent.plate })}</span>
        <button type="button" onClick={() => setEditing(true)} className="font-semibold text-[color:var(--color-primary)] hover:underline">
          {t('Change it ({n} min left)', { n: left })}
        </button>
      </li>
    );
  }
  return (
    <li className="px-3.5 py-2 rounded-[12px] border border-dashed border-[color:var(--color-line)]">
      <form onSubmit={send} className="flex flex-wrap items-center gap-2">
        <label htmlFor={`plate-${fleet}`} className="basis-full text-[12px] text-[color:var(--color-text-2)]">
          {label ?? t('We don’t know the plate of #{fleet}. Can you read it when it arrives?', { fleet })}
        </label>
        <input
          id={`plate-${fleet}`}
          value={value}
          onChange={(e) => { setValue(e.target.value.toUpperCase()); if (state !== 'sending') setState('idle'); }}
          placeholder="B-123-ABC"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={12}
          className="flex-1 min-w-0 h-9 px-2.5 rounded-[8px] bg-[color:var(--color-surface-2)] text-[14px] tracking-[0.06em] [font-family:var(--font-mono)] text-[color:var(--color-text-1)]"
        />
        <button
          type="submit"
          disabled={state === 'sending' || !value.trim()}
          className="h-9 px-3.5 rounded-full bg-[color:var(--color-primary)] text-[13px] font-semibold text-[color:var(--color-primary-ink)] disabled:opacity-50"
        >
          {t('Send')}
        </button>
        {(state === 'bad' || state === 'failed') && (
          <span role="alert" className="basis-full text-[12px] text-[color:var(--color-warn)]">
            {t(state === 'bad' ? 'That doesn’t look like a plate. Write it like B-123-ABC.' : 'Not sent. Try again.')}
          </span>
        )}
      </form>
    </li>
  );
}

// A departure from the timetable: no vehicle known yet, so a slim row.
// A vehicle standing at the start of the route for this trip (the
// backend's waiting_fleet). No number: which of the waiting vehicles leaves
// first was right only ~60% of the time (2026-11-05 test), while "one is
// waiting" held for 89 of 90 rows. When it leaves isn't known, so no time.
const WAITING_TEXT: Record<string, string> = {
  tram: 'A tram is waiting at the terminus',
  trolleybus: 'A trolleybus is waiting at the terminus',
};

function ScheduledRow({ entry, cls, t }: { entry: UpcomingEntry; cls: string; t: Translate }) {
  return (
    <li className={`
      flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3.5 py-2 rounded-[12px]
      border border-dashed border-[color:var(--color-line)]
      text-[color:var(--color-text-2)] ${entry.unseen ? 'opacity-60' : ''}
    `}>
      <ClockIcon />
      <span className="text-[14px] font-semibold tabular-nums text-[color:var(--color-text-1)]">
        {t(formatEta(entry.arriving_time, { compact: true }))}
      </span>
      <ClockTime unix={entry.arriving_unix} />
      <span className="ml-auto text-[12px]">{t('Scheduled')}</span>
      {entry.waiting_fleet && (
        <span className="basis-full pl-6 text-[12px] text-[color:var(--color-text-2)]">
          {t(WAITING_TEXT[cls] ?? 'A bus is waiting at the terminus')}
        </span>
      )}
      {entry.unseen && (
        <span className="basis-full pl-6 text-[12px]">
          {t('No vehicle on the way for this time right now')}
        </span>
      )}
    </li>
  );
}

// A metro train from the timetable (the metro has no live positions):
// its time and the six-car Bombardier train in the line's colours,
// drawn for OpenTB (public/metro/m1…m6.png). The whole train would be
// about 11 px tall, so the front of the train shows instead, beside the
// time and as tall as the other vehicles' pictures, fading in from the
// left as if pulling into the station. Phones and computers alike.
const METRO_TRAIN = { w: 1789, h: 58 };
// A metro line without its own colours (a new one) gets the generic grey train.
function metroTrain(line: { name: string; class: string }): string | null {
  const n = /^M([1-6])(?!\d)/i.exec(line.name.trim())?.[1];
  return n ? `/metro/m${n}.png` : line.class === 'metro' ? '/metro/metro.png' : null;
}

function MetroTrainCard({ entry, src, t }: { entry: UpcomingEntry; src: string; t: Translate }) {
  return (
    <li className="card px-3 py-2" title={t('Scheduled')}>
      <div className="h-[30px] flex items-center gap-2 whitespace-nowrap">
        <span className="text-[18px] desktop:text-[17px] font-bold tabular-nums leading-none text-[color:var(--color-text-1)]">
          {t(formatEta(entry.arriving_time, { compact: true, metro: true }))}
        </span>
        <ClockTime unix={entry.arriving_unix} />
        <span
          className="ml-2 min-w-0 flex-1 flex justify-end overflow-hidden"
          style={{ maskImage: 'linear-gradient(to right, transparent, #000 48px)', WebkitMaskImage: 'linear-gradient(to right, transparent, #000 48px)' }}
        >
          <img
            src={src}
            alt={t('Metro train')}
            draggable={false}
            className="shrink-0 max-w-none"
            style={{ height: GLYPH_BODY_PX, width: Math.round((GLYPH_BODY_PX * METRO_TRAIN.w) / METRO_TRAIN.h) }}
          />
        </span>
      </div>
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
  // STB's titles are cut at 65 characters: show the full sentence.
  const { headline, rest } = alertText(a);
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
          <span className={`block text-[13px] leading-snug ${over ? 'font-medium text-[color:var(--color-text-2)]' : 'font-semibold'}`}>
            {headline}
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
          {rest === null && a.message && (
            <div
              className="prose-opentb text-[12px] text-[color:var(--color-text-2)]"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(a.message) }}
            />
          )}
          {rest && <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">{rest}</p>}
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
export function Plate({ text, t }: { text: string; t: Translate }) {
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
  return <span className="text-[12px] tabular-nums text-[color:var(--color-text-3)]">{clockTime(unix)}</span>;
}

function LiveDot({ t }: { t: Translate }) {
  return (
    <span title={t('Live position')} role="img" aria-label={t('Live')} className="relative inline-flex w-3.5 h-3.5 self-center">
      <span className="absolute inset-0 rounded-full bg-[color:var(--color-ok)] opacity-60 animate-ping motion-reduce:animate-none" />
      <span className="relative w-3.5 h-3.5 rounded-full bg-[color:var(--color-ok)]" />
    </span>
  );
}

// "1.9 km" -> "1,9 km" in Romanian.
function localNumber(s: string, lang: string): string {
  return lang === 'ro' ? s.replace('.', ',') : s;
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

function WheelchairIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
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

// The stop's timetable: a calendar page with its rows.
function TimetableIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4M7.5 13.5h3M13.5 13.5h3M7.5 17h3" />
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
