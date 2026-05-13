import { Link } from 'react-router-dom';
import type { ArrivalLine, StopArrivalsResponse, UpcomingEntry } from '../types';
import { formatEta } from '../format';
import { useSettings } from '../store';
import { VehicleGlyph } from './VehicleGlyph';
import { LineTag } from './LineTag';
import { RefreshProgressBar } from './RefreshProgressBar';

type Props = {
  loading: boolean;
  error: string | null;
  data: StopArrivalsResponse | null;
  onClose: () => void;
  // Epoch-ms of the most recent successful data refresh; the progress
  // bar restarts whenever this changes.
  dataUpdatedAt: number | null;
  // How long until the next refresh after dataUpdatedAt — drives the
  // progress bar's animation duration.
  refreshMs: number;
};

// Show the skeleton only on the FIRST load (no data yet). The polling
// refresh shouldn't replace the panel's content with a loading state
// every 45s — that flashes the user's view distractingly. Subsequent
// loads update silently in the background.

export function ArrivalsPanel({ loading, error, data, onClose, dataUpdatedAt, refreshMs }: Props) {
  return (
    <aside
      className="
        natb-scroll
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
          px-4 py-3 desktop:py-2 pb-[14px] desktop:pb-[12px]
          flex items-start justify-between gap-3
          relative
        "
      >
        <div className="min-w-0">
          <p className="text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">Arrivals</p>
          <h2 className="text-[18px] desktop:text-[16px] font-semibold tracking-tight truncate text-[color:var(--color-text-1)]">
            {data?.stop.stop_name || (loading ? 'Loading…' : 'Pick a stop')}
          </h2>
          {data?.stop.stop_desc && (
            <p className="mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-2)] truncate">
              {data.stop.stop_desc}
            </p>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="
            shrink-0 -mr-1
            w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
            text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
            hover:bg-[color:var(--color-surface)]
            transition-colors
            flex items-center justify-center
          "
        >
          <CloseIcon />
        </button>
        {dataUpdatedAt != null && data && (
          <RefreshProgressBar dataUpdatedAt={dataUpdatedAt} refreshMs={refreshMs} />
        )}
      </header>

      <div className="px-4 py-3 desktop:py-2 space-y-2.5 desktop:space-y-2">
        {error && (
          <div className="card p-3">
            <p className="text-[13px] text-[color:var(--color-danger)]">
              Couldn’t load arrivals. {error}
            </p>
          </div>
        )}
        {!error && loading && data === null && <Skeleton />}
        {!error && data && data.lines.length === 0 && (
          <div className="card p-4 text-[13px] text-[color:var(--color-text-2)]">
            No active service at this stop right now.
          </div>
        )}
        {!error && data &&
          data.lines.map((L, i) => (
            <LineRow key={`${L.id}|${L.direction ?? i}`} line={L} />
          ))}
      </div>
    </aside>
  );
}

function LineRow({ line }: { line: ArrivalLine }) {
  const limit = useSettings((s) => s.vehiclesPerLine);
  const items = line.vehicles_upcoming.slice(0, limit);
  const head = items[0];
  const empty = items.length === 0;

  // Build the line-detail href so each direction at the same stop deep-
  // links to the matching tour / retour view. `line.direction` is the
  // info.stb-native 0|1; null means the upstream didn't disambiguate,
  // so we drop the param and let LineDetailPage open in 'both' mode.
  const dirParam =
    line.direction === 0 ? 'tour'
    : line.direction === 1 ? 'retour'
    : null;
  const href = `/lines/${encodeURIComponent(line.id)}${dirParam ? `?dir=${dirParam}` : ''}`;

  return (
    <section className="card overflow-hidden">
      <Link
        to={href}
        // The header doubles as the route-detail entry point. Each stop
        // may surface both tour and retour as separate rows, so the
        // direction encoded in the URL is what makes the two rows
        // navigate to distinct views.
        className="
          flex items-center gap-3 px-3 py-2.5
          hover:bg-[color:var(--color-surface)]
          focus-visible:outline-none focus-visible:bg-[color:var(--color-surface)]
          transition-colors
        "
        aria-label={`Open line ${line.name}${dirParam ? ` (${dirParam})` : ''}`}
      >
        <LineTag name={line.name} color={line.color} size="md" />
        <DirectionLabel name={line.direction_name} fallback={line.class} color={line.color} />
        <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
          <span
            className={`
              text-[15px] font-bold tabular-nums
              ${empty
                ? 'text-[color:var(--color-text-3)]'
                : 'text-[color:var(--color-gold)]'}
            `}
          >
            {empty ? '–' : formatEta(head.arriving_time, { compact: true })}
          </span>
          {head && <SourceBadge isLive={head.is_live} liveCapable={line.capabilities.live_eta} />}
        </div>
      </Link>

      {!empty && (
        <ul className="border-t border-[color:var(--color-line-soft)] divide-y divide-[color:var(--color-line-soft)]">
          {items.map((u, i) => (
            <ArrivalRow
              key={`${u.fleet ?? 's'}-${i}-${u.arriving_time}`}
              entry={u}
              line={line}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ArrivalRow({ entry, line }: { entry: UpcomingEntry; line: ArrivalLine }) {
  const acChip = line.capabilities.ac_tracking ? renderAcChip(entry.ac) : null;
  // Show the count only when the sensor is actually present AND reporting.
  // `equipped` + null is "sensor offline" — too noisy to surface in the
  // compact arrival row.
  const showOnBoard =
    line.capabilities.passenger_count &&
    entry.passenger_sensor === 'equipped' &&
    entry.on_board != null;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <VehicleGlyph
        model={entry.model}
        cls={line.class}
        className="h-7 w-11 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[13px] font-medium truncate text-[color:var(--color-text-1)]">
            {entry.model || (entry.is_live ? 'Live' : 'Scheduled')}
          </span>
          {entry.fleet && (
            <span className="text-[11px] text-[color:var(--color-text-3)]">#{entry.fleet}</span>
          )}
        </div>
        {(acChip || showOnBoard) && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
            {acChip}
            {showOnBoard && (
              <Chip tone="info">{entry.on_board} on board</Chip>
            )}
          </div>
        )}
      </div>
      <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
        <span className="text-[13px] font-bold tabular-nums text-[color:var(--color-text-1)]">
          {formatEta(entry.arriving_time, { compact: true })}
        </span>
        <SourceBadge isLive={entry.is_live} liveCapable={line.capabilities.live_eta} />
      </div>
    </li>
  );
}

// Destination indicator: small SVG arrow tinted with the line's brand
// colour + a "to" cap + the headsign. Falls back to the class label
// (italicised, muted) when the upstream didn't give us a headsign.
function DirectionLabel({
  name,
  fallback,
  color,
}: {
  name: string | null;
  fallback: string;
  color: string;
}) {
  if (!name) {
    return (
      <div className="flex-1 min-w-0 truncate text-[12px] italic text-[color:var(--color-text-3)]">
        {capitalize(fallback)}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 flex-1 min-w-0 text-[12px]">
      <DirectionArrow color={resolveColor(color)} />
      <span className="font-medium text-[color:var(--color-text-1)] truncate">
        {name}
      </span>
    </div>
  );
}

function DirectionArrow({ color }: { color: string }) {
  return (
    <svg
      width="13" height="13" viewBox="0 0 16 16"
      className="shrink-0"
      fill="none"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function resolveColor(c: string | null | undefined): string {
  if (!c) return '#7a8290';
  const s = c.startsWith('#') ? c : `#${c}`;
  if (/^#(0+|f+)$/i.test(s.replace(/^#/, ''))) return '#7a8290';
  return s;
}

// "live" pill = AVL-derived ETA. "schedule" pill = derived from timetable
// (either info.stb.ro fallback or our own GTFS computation). We omit the
// pill entirely when the line's class can't have live ETAs at all (metros)
// — the user already understands that's a schedule.
function SourceBadge({ isLive, liveCapable }: { isLive: boolean; liveCapable: boolean }) {
  if (!liveCapable) return null;
  if (isLive) {
    return (
      <span
        title="Live position"
        className="inline-block w-1.5 h-1.5 rounded-full bg-[color:var(--color-ok)]"
        aria-hidden
      />
    );
  }
  return (
    <span
      title="Schedule"
      className="inline-block w-1.5 h-1.5 rounded-full bg-[color:var(--color-text-3)]"
      aria-hidden
    />
  );
}

// Compact AC indicator. Five states collapse onto four chips — `unknown`
// is omitted entirely since absence of a chip already communicates "no
// signal." Reported states are visually distinct from spec-only states
// (gold tone) so users can tell a community confirmation apart from the
// presumed-working default.
function renderAcChip(ac: UpcomingEntry['ac']) {
  switch (ac) {
    case 'equipped':            return <Chip tone="ok">AC</Chip>;
    case 'reported_functional': return <Chip tone="gold">AC confirmed</Chip>;
    case 'reported_broken':     return <Chip tone="danger">AC broken</Chip>;
    case 'not_equipped':        return <Chip tone="muted">No AC</Chip>;
    case 'unknown':
    case undefined:
    default:                    return null;
  }
}

type ChipTone = 'muted' | 'gold' | 'ok' | 'danger' | 'info' | 'plate';

function Chip({
  children,
  tone = 'muted',
  mono = false,
}: {
  children: React.ReactNode;
  tone?: ChipTone;
  mono?: boolean;
}) {
  const styles: Record<ChipTone, { bg: string; fg: string }> = {
    muted:  { bg: 'var(--color-surface-2)', fg: 'var(--color-text-2)' },
    gold:   { bg: 'rgb(244 180 58 / 0.15)', fg: 'var(--color-gold)' },
    ok:     { bg: 'rgb(74 222 128 / 0.14)', fg: 'var(--color-ok)' },
    danger: { bg: 'rgb(239 107 90 / 0.16)', fg: 'var(--color-danger)' },
    info:   { bg: 'rgb(93 211 250 / 0.14)', fg: 'var(--color-info)' },
    plate:  { bg: 'var(--color-surface-2)', fg: 'var(--color-text-2)' },
  };
  const s = styles[tone];
  return (
    <span
      className={`inline-flex items-center px-1.5 py-px rounded-md text-[11px] font-medium ${
        mono ? "[font-family:var(--font-mono)]" : ''
      }`}
      style={{ backgroundColor: s.bg, color: s.fg }}
    >
      {children}
    </span>
  );
}

function Skeleton() {
  return (
    <div className="space-y-2.5 animate-pulse">
      {[1, 2, 3].map((i) => (
        <div key={i} className="card p-3">
          <div className="flex items-center gap-3">
            <div className="h-7 w-11 rounded-md bg-[color:var(--color-surface-2)]" />
            <div className="h-3 w-32 bg-[color:var(--color-surface-2)] rounded" />
            <div className="ml-auto h-4 w-12 bg-[color:var(--color-surface-2)] rounded" />
          </div>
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

function capitalize(s: string): string {
  if (!s) return s;
  return s[0].toUpperCase() + s.slice(1);
}
