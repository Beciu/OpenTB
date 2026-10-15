import { useEffect, useMemo, useRef, useState } from 'react';
import { inkOn } from '../lib/ink';
import { Link } from 'react-router-dom';
import DOMPurify from 'dompurify';
import type { Alert, AlertsResponse, ArrivalLine, Stop, StopArrivalsResponse, UpcomingEntry } from '../types';
import type { StopArrivalsState } from '../lib/stopsArrivals';
import { fetchAlerts } from '../api';
import { hasEta, lineKey, visibleLines } from '../lib/arrivals';
import { groupArrivalLines, lineHref } from '../lib/lineGroups';
import { alertText } from '../lib/alertText';
import { formatDistance, formatEta, formatRelativeDate } from '../format';
import { useT, vehicleClassLabel, useLang, useLocale, type Translate } from '../lib/i18n';
import { useSettings } from '../store';
import { VehicleGlyph } from './VehicleGlyph';
import { spriteSlot } from './vehicleImages';
import { RefreshProgressBar } from './RefreshProgressBar';
import { METRO_LINE_COLOR, MODE_COLOR, isMetroLine, lineModeColor, type StopMode, type SurfaceMode } from './mapConfig';
import { modeIconSvg } from './modeIcons';
import { metrorexLogoSvg } from './stopMarkers';
import { FavouriteToggle, StackIcon, stopGroupTitle } from './FavouriteStops';
import { PinIcon } from './StopSearch';
import { AcBadge, acTone } from './AcBadge';

// The stop's arrivals panel (the "info tab"), laid out after NexTB's: per
// line a coloured pill with its next few arrivals, then a card for each
// vehicle with its ETA, AC and passengers and the vehicle drawn beside.
// Every vehicle states its AC (AcBadge), unknown included.
// Where it differs: the pill wears the line's mode colour and icon (as on
// the map and the Lines tab); the direction and operator sit beside it;
// a line folds away with its chevron; live cards add the distance still
// to go, the plate, the model and a wheelchair sign beside the vehicle
// on accessible lines, on one fixed three-row template; timetable departures are slim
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
  onActivate?: (stop: Stop) => void;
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

// How far a drag has to go before it folds or unfolds the panel, px.
const SHEET_SNAP_PX = 56;
// The phone sheet's open height, as its max-h-[60dvh].
const SHEET_OPEN_FRACTION = 0.6;
// How long the let-go sheet takes to slide to its height, ms.
const GLIDE_MS = 220;
const isPhone = () => window.innerWidth < 768;

// The phone sheet's three heights: folded to its header, open (60% of
// the screen), and full (all the room above the tab bar, no map).
type SheetStop = 'folded' | 'open' | 'full';

// Folding the arrivals panel by hand, as in InfoTB: on phones drag the
// sheet's header down to leave only the header, up (or tap the handle)
// to bring it back, and further up to fill the screen; on release it
// settles at the nearest of the three heights. On desktop drag the
// header right with the mouse to fold the panel into a strip, click the
// strip (or drag it left) to bring it back. While dragging, the sheet
// follows the finger or mouse.
function useSheetDrag(
  minimized: boolean,
  onChange: ((m: boolean) => void) | undefined,
  expanded: boolean,
  onExpand: ((e: boolean) => void) | undefined,
) {
  const asideRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const start = useRef<{ x: number; y: number; h: number; id: number; moved: boolean; phone: boolean; handle: boolean } | null>(null);
  // Live drag: the sheet's height on phones, its sideways shift on desktop.
  // `glide`: let go, the sheet slides to the height it settles at.
  const [live, setLive] = useState<{ height?: number; shift?: number; glide?: boolean } | null>(null);
  const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (glideTimer.current) clearTimeout(glideTimer.current); }, []);

  // The heights the phone sheet settles at. Full is the area the sheet
  // floats in (MapPage's map column, above the tab bar).
  const heights = () => {
    const area = asideRef.current?.parentElement?.parentElement?.getBoundingClientRect().height ?? window.innerHeight;
    return {
      folded: headerRef.current?.getBoundingClientRect().height ?? 72,
      open: Math.min(area, window.innerHeight * SHEET_OPEN_FRACTION),
      full: area,
    };
  };
  const settle = (to: SheetStop) => {
    onExpand?.(to === 'full');
    onChange?.(to === 'folded');
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (!onChange || e.button !== 0) return;
    const el = e.target as Element;
    // Buttons and links inside the header keep their clicks.
    if (el.closest('button, a') && !el.closest('[data-sheet-handle]')) return;
    const aside = asideRef.current;
    if (!aside) return;
    start.current = {
      x: e.clientX, y: e.clientY, h: aside.getBoundingClientRect().height, id: e.pointerId,
      moved: false, phone: isPhone(), handle: !!el.closest('[data-sheet-handle]'),
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 6) return;
    s.moved = true;
    if (s.phone) {
      const { folded, full } = heights();
      setLive({ height: Math.max(folded, Math.min(onExpand ? full : heights().open, s.h - dy)) });
    } else if (!minimized) {
      setLive({ shift: Math.max(0, dx) });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || e.pointerId !== s.id) return;
    start.current = null;
    if (!onChange) { setLive(null); return; }
    if (!(s.phone && s.moved)) setLive(null);
    if (!s.moved) {
      // A tap: the handle (or a folded panel's header) toggles; on a
      // full sheet it goes back to the usual height.
      if (expanded && s.handle) settle('open');
      else if (s.handle || minimized) onChange(!minimized);
      return;
    }
    if (s.phone) {
      // The nearest height to where the finger let go, once the drag
      // has gone far enough to count (else back where it was), and the
      // sheet slides there from under the finger.
      const dy = e.clientY - s.y;
      const h = s.h - dy;
      const at = heights();
      const stops: SheetStop[] = onExpand ? ['folded', 'open', 'full'] : ['folded', 'open'];
      const was: SheetStop = minimized ? 'folded' : expanded ? 'full' : 'open';
      const to = Math.abs(dy) < SHEET_SNAP_PX / 2
        ? was
        : stops.reduce((a, b) => (Math.abs(at[b] - h) < Math.abs(at[a] - h) ? b : a));
      // Open is as tall as its content, up to 60% of the screen.
      const content = asideRef.current?.scrollHeight ?? at.open;
      const target = to === 'folded' ? at.folded : to === 'full' ? at.full : Math.min(content, at.open);
      setLive({ height: target, glide: true });
      if (to !== was) settle(to);
      if (glideTimer.current) clearTimeout(glideTimer.current);
      glideTimer.current = setTimeout(() => setLive(null), GLIDE_MS);
      return;
    }
    const along = s.x - e.clientX;
    // Phones: up opens, down folds. Desktop: left opens, right folds.
    if (minimized && along > SHEET_SNAP_PX / 2) onChange(false);
    else if (!minimized && along < -SHEET_SNAP_PX) onChange(true);
  };
  const handlers = { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
  return { asideRef, headerRef, live, handlers };
}

export function ArrivalsPanel({
  stopId, stopClasses, regionalBus, metroLines, loading, error, data, timetableOnly = false, onClose, dataUpdatedAt, refreshMs, mode, modeColor,
  onClearMode, minimized = false, onMinimizedChange, expanded = false, onExpandedChange,
  sections, activeId, onActivate, onRemove, onAddStop, siblings = 0, onAddSiblings, full = false, maxStops = 4,
}: Props) {
  const t = useT();
  const noticeByLine = useLineNotices();
  const { asideRef, headerRef, live, handlers } = useSheetDrag(minimized, onMinimizedChange, expanded, onExpandedChange);
  // Full screen only while open on a phone (md: ignores it).
  const fullScreen = expanded && !minimized;
  const group = sections && sections.length >= 2 ? sections : null;
  const stopName = group
    ? stopGroupTitle(group.map((g) => g.stop.stop_name))
    : data?.stop.stop_name || (loading ? t('Loading…') : t('Pick a stop'));
  // While dragging, the content shows so it slides into view.
  const folded = minimized && !live;
  return (
    <aside
      ref={asideRef}
      style={live?.height != null
        ? { height: live.height, maxHeight: 'none', overflow: 'hidden' }
        : live?.shift != null ? { transform: `translateX(${live.shift}px)` } : undefined}
      className={`
        opentb-scroll
        pointer-events-auto z-10
        bg-[color:var(--color-canvas-2)]
        border-t border-[color:var(--color-line)] md:border-t-0 md:border-l
        text-[color:var(--color-text-1)]
        w-full ${minimized ? 'md:w-[52px]' : 'md:w-[420px]'} md:h-full
        ${fullScreen ? 'max-md:h-full max-md:max-h-none max-md:rounded-none max-md:pt-[env(safe-area-inset-top)]' : 'max-h-[60dvh] rounded-t-2xl'} md:max-h-none
        ${folded ? 'overflow-hidden' : 'overflow-y-auto'} overscroll-contain
        md:rounded-none
        shadow-[0_-12px_32px_-8px_rgba(0,0,0,0.6)] md:shadow-none
        pb-[env(safe-area-inset-bottom)] md:pb-0
        ${live?.glide ? 'transition-[height] duration-200 ease-out' : live ? '' : 'transition-[width,transform] duration-200'}
      `}
    >
      {minimized && (
        // Desktop: the folded panel is a strip; click or drag it left.
        <button
          type="button"
          {...handlers}
          onClick={() => onMinimizedChange?.(false)}
          aria-label={t('Show arrivals')}
          title={t('Show arrivals')}
          className="
            hidden md:flex h-full w-full flex-col items-center gap-3 pt-4
            hover:bg-[color:var(--color-surface)] transition-colors cursor-pointer
          "
        >
          <SideChevron dir="left" />
          <span className="[writing-mode:vertical-rl] text-[14px] font-semibold text-[color:var(--color-text-1)] truncate max-h-[70%]">
            {stopName}
          </span>
        </button>
      )}
      <header
        ref={headerRef}
        {...handlers}
        className={`
          sticky top-0 z-10
          bg-[color:var(--color-canvas-2)]
          ${folded ? '' : 'border-b'} border-[color:var(--color-line-soft)]
          px-4 pt-3.5 pb-3 desktop:pt-3 desktop:pb-2.5
          ${minimized ? 'flex md:hidden' : 'flex'} items-start justify-between gap-3
          relative
          max-md:touch-none select-none md:cursor-grab md:active:cursor-grabbing
        `}
      >
        {onMinimizedChange && (
          // Phones: the grab handle. Tapping it folds or unfolds too.
          <span
            data-sheet-handle
            role="button"
            tabIndex={0}
            aria-label={minimized ? t('Show arrivals') : t('Minimise arrivals')}
            aria-expanded={!minimized}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMinimizedChange(!minimized); } }}
            className="md:hidden absolute left-1/2 -translate-x-1/2 top-0 w-16 h-4 flex items-center justify-center cursor-grab"
          >
            <span className="block w-10 h-1.5 rounded-full bg-[color:var(--color-line)]" />
          </span>
        )}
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
          ) : data && (
            <p className="mt-0.5 text-[13px] desktop:text-[12px] text-[color:var(--color-text-2)] truncate">
              {[data.stop.stop_desc, t('Stop {id}', { id: data.stop.stop_id })].filter(Boolean).join(' · ')}
            </p>
          )}
          {mode && !group && <ModeChip mode={mode} modeColor={modeColor} onClearMode={onClearMode} t={t} />}
        </div>
        <div className="shrink-0 -mr-1 flex items-center">
          {onMinimizedChange && (
            <button
              type="button"
              onClick={() => onMinimizedChange(true)}
              aria-label={t('Minimise arrivals')}
              title={t('Minimise arrivals')}
              className="
                hidden md:flex shrink-0 w-9 h-9 rounded-full
                text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
                hover:bg-[color:var(--color-surface)] transition-colors
                items-center justify-center
              "
            >
              <SideChevron dir="right" />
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
        </div>
        {dataUpdatedAt != null && data && (
          <RefreshProgressBar dataUpdatedAt={dataUpdatedAt} refreshMs={refreshMs} />
        )}
      </header>

      <div className={`px-3 py-3 space-y-5 desktop:space-y-4 ${folded ? 'hidden' : ''}`}>
        {(data?.primary_down || group?.some((g) => g.state.data?.primary_down)) && <BackupNotice t={t} />}
        {(onAddStop || (onAddSiblings && siblings > 0) || (group && full)) && (
          <AddStops onAddStop={onAddStop} siblings={siblings} onAddSiblings={onAddSiblings} full={full} maxStops={maxStops} t={t} />
        )}
        {group ? group.map(({ stop, state }) => {
          const active = stop.stop_id === activeId;
          return (
            <section key={stop.stop_id} data-open-stop={stop.stop_id} className="space-y-3" aria-label={stop.stop_name}>
              <StopSectionHeader
                stop={stop}
                active={active}
                onActivate={() => onActivate?.(stop)}
                onRemove={() => onRemove?.(stop.stop_id)}
                t={t}
              />
              {active && mode && <ModeChip mode={mode} modeColor={modeColor} onClearMode={onClearMode} t={t} />}
              {active ? (
                <StopLines data={data} loading={loading} error={error} timetableOnly={timetableOnly} mode={mode ?? null} notices={noticeByLine} t={t} />
              ) : (
                <StopLines data={state.data} loading={state.loading} error={state.error} timetableOnly={state.timetableOnly} mode={null} notices={noticeByLine} t={t} />
              )}
            </section>
          );
        }) : (
          <StopLines data={data} loading={loading} error={error} timetableOnly={timetableOnly} mode={mode ?? null} notices={noticeByLine} t={t} />
        )}
      </div>
    </aside>
  );
}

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
  return (
    <>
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
        lines.map((L) => <LineBlock key={lineKey(L)} line={L} notice={notices.get(L.name) ?? null} t={t} />)}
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

// A stop's own header while several are open: tap it to show its
// vehicles on the map, × to close only this stop.
function StopSectionHeader({ stop, active, onActivate, onRemove, t }: {
  stop: Stop; active: boolean; onActivate: () => void; onRemove: () => void; t: Translate;
}) {
  return (
    <div
      className={`
        flex items-center gap-1 rounded-[14px] border pl-3 pr-1 py-1
        ${active
          ? 'border-[color:var(--color-primary)] bg-[color:var(--color-surface)]'
          : 'border-[color:var(--color-line)]'}
      `}
    >
      <button
        type="button"
        onClick={onActivate}
        aria-pressed={active}
        className="min-w-0 flex-1 flex items-center gap-2 py-1 text-left"
      >
        <PinIcon classes={stop.classes ?? []} regionalBus={stop.regional_bus_only} metroLines={stop.metro_lines} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold truncate text-[color:var(--color-text-1)]">{stop.stop_name}</span>
          <span className="block text-[12px] text-[color:var(--color-text-2)] truncate">
            {[stop.stop_desc, t('Stop {id}', { id: stop.stop_id })].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className={`shrink-0 text-[11px] font-semibold ${active ? 'text-[color:var(--color-primary)]' : 'text-[color:var(--color-text-3)]'}`}>
          {active ? t('On the map') : t('Show on map')}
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
  // view (a split line's, to its destination); null means the upstream
  // didn't say, so the page opens on both.
  const dirParam = line.group || line.direction == null ? null : line.direction === 0 ? 'tour' : 'retour';
  const href = lineHref(line);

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
            : metroTrain(line.name)
              ? <MetroTrainCard key={`m-${i}-${u.arriving_unix ?? u.arriving_time}`} entry={u} src={metroTrain(line.name)!} t={t} />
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
  const model = entry.model && entry.model !== 'Unknown' ? entry.model : null;
  const acKnown = acTone(entry.ac) !== 'unknown';
  // Wheelchair access is STB's per-line flag (info.stb has none per
  // vehicle), so every vehicle of an accessible line wears it.
  const wheelchair = line.has_disability ? (
    <span title={t('Wheelchair accessible')} role="img" aria-label={t('Wheelchair accessible')} className="inline-flex text-[#1565C0]">
      <WheelchairIcon size={12} />
    </span>
  ) : null;
  return (
    <li className="@container card px-3 py-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-start">
      <div className="min-w-0 flex flex-col gap-1">
        <div className="h-[30px] flex items-center gap-2 whitespace-nowrap">
          <span className="text-[18px] desktop:text-[17px] font-bold tabular-nums leading-none text-[color:var(--color-text-1)]">
            {t(formatEta(entry.arriving_time, { compact: true }))}
          </span>
          <LiveDot t={t} />
          <ClockTime unix={entry.arriving_unix} />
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
            {atStop ? t('At the stop') : distance ? t('{distance} away', { distance }) : '—'}
          </span>
          {entry.eta_source === 'estimate' && (
            <span
              title={t('OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.')}
              className="text-[11px] font-medium px-1.5 py-px rounded-md bg-[color:var(--color-surface-2)]"
            >
              {t('estimated')}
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
        <span className={shown(!entry.plate, 'flex')}>
          {entry.plate
            ? <Plate text={entry.plate} t={t} />
            : (
              <span className="h-[20px] px-2 inline-flex items-center rounded-[4px] border border-dashed border-[color:var(--color-line)] text-[11px] text-[color:var(--color-text-3)]">
                {t('Unknown plate')}
              </span>
            )}
        </span>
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

// A metro train from the timetable (the metro has no live positions):
// its time and the six-car Bombardier train in the line's colours,
// drawn for OpenTB (public/metro/m1…m6.png). Beside the map (md and up)
// the whole train shows, under the time, as wide as the card. On a
// phone that would be about 11 px tall, so there the front of the train
// shows instead, as tall as the other vehicles' pictures, fading in from
// the left as if pulling into the station.
const METRO_TRAIN = { w: 1789, h: 58 };
function metroTrain(lineName: string): string | null {
  const n = /^M([1-6])(?!\d)/i.exec(lineName.trim())?.[1];
  return n ? `/metro/m${n}.png` : null;
}

function MetroTrainCard({ entry, src, t }: { entry: UpcomingEntry; src: string; t: Translate }) {
  return (
    <li className="card px-3 py-2" title={t('Scheduled')}>
      <div className="h-[30px] flex items-center gap-2 whitespace-nowrap">
        <span className="text-[18px] desktop:text-[17px] font-bold tabular-nums leading-none text-[color:var(--color-text-1)]">
          {t(formatEta(entry.arriving_time, { compact: true }))}
        </span>
        <ClockTime unix={entry.arriving_unix} />
        <span
          aria-hidden
          className="md:hidden ml-2 min-w-0 flex-1 flex justify-end overflow-hidden"
          style={{ maskImage: 'linear-gradient(to right, transparent, #000 48px)', WebkitMaskImage: 'linear-gradient(to right, transparent, #000 48px)' }}
        >
          <img
            src={src}
            alt=""
            draggable={false}
            className="shrink-0 max-w-none"
            style={{ height: GLYPH_BODY_PX, width: Math.round((GLYPH_BODY_PX * METRO_TRAIN.w) / METRO_TRAIN.h) }}
          />
        </span>
      </div>
      <img
        src={src}
        alt={t('Metro train')}
        draggable={false}
        className="hidden md:block w-full h-auto mt-1.5 mb-0.5"
        style={{ aspectRatio: `${METRO_TRAIN.w} / ${METRO_TRAIN.h}` }}
      />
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

// Points the way the desktop panel folds (right) or unfolds (left).
function SideChevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d={dir === 'right' ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} />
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
