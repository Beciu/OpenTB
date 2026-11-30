import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fetchRouteTimetable, type RouteTimetable } from '../api';
import type { Stop } from '../types';
import { useBackCloses } from '../lib/backCloses';
import { useLang, useT, type Translate } from '../lib/i18n';
import { inkOn } from '../lib/ink';

// A line's timetable at one stop, today, from the line page's Timetable
// button: the next departure up top with a countdown, then the day in
// parts (morning, daytime, evening, night), one row per hour, its minutes
// as pills. Gone times fade, the next one is filled in the line's colour.
// info.stb's own timetable for its lines, GTFS for the rest
// (GET /routes/:id/timetable). The sheet itself (TimetableSheet) is shared
// with a stop's timetable (StopTimetable), where each pill also names its
// line.

export type TimetableDirection = {
  // A split line's branches each have their own route id.
  routeId: string;
  dir: 0 | 1;
  terminus: string;
  stops: Stop[];
};

// One departure on a running clock: past midnight the minutes go on
// (00:10 after 23:50 is minute 1450). `tag` names its line on a stop's
// timetable.
export type Departure = { hour: number; minute: number; at: number; tag?: { label: string; color: string } };

const TZ = 'Europe/Bucharest';
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

// Minutes since local midnight, now.
function nowMinutes(): number {
  const [h, m] = clockFmt.format(new Date()).split(':').map((x) => parseInt(x, 10));
  return h * 60 + m;
}

const two = (n: number) => String(n).padStart(2, '0');
const clock = (d: Departure) => `${two(d.hour)}:${two(d.minute)}`;

// A timetable's departures, the hours in service order.
export function departuresOf(t: RouteTimetable | null, tag?: Departure['tag']): Departure[] {
  const out: Departure[] = [];
  let day = 0;
  let prev = -1;
  for (const h of t?.hours ?? []) {
    if (h.hour < prev) day += 1;
    prev = h.hour;
    for (const m of h.minutes) out.push({ hour: h.hour, minute: m, at: day * 1440 + h.hour * 60 + m, tag });
  }
  return out;
}

type Part = 'morning' | 'day' | 'evening' | 'night';
const partOf = (h: number): Part => (h < 5 || h >= 22 ? 'night' : h < 10 ? 'morning' : h < 16 ? 'day' : 'evening');

export function LineTimetable({ name, accent, directions, initialDir, initialStopId, metro = false, onClose }: {
  name: string;
  accent: string;
  directions: TimetableDirection[];
  initialDir: number;
  initialStopId: string | null;
  // The metro is exempt from the one-minute-less rule (format.ts etaMinutes).
  metro?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const ink = inkOn(accent);

  const [dirIdx, setDirIdx] = useState(Math.min(Math.max(initialDir, 0), directions.length - 1));
  const direction = directions[dirIdx];
  const [stopId, setStopId] = useState<string | null>(
    initialStopId && direction?.stops.some((s) => s.stop_id === initialStopId) ? initialStopId : direction?.stops[0]?.stop_id ?? null,
  );
  const stop = direction?.stops.find((s) => s.stop_id === stopId) ?? null;
  // The line page may name a better start after opening (the phone's
  // first fix: its nearest stop). Taken until the rider picks anything.
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || !initialStopId) return;
    const i = Math.min(Math.max(initialDir, 0), directions.length - 1);
    if (!directions[i]?.stops.some((s) => s.stop_id === initialStopId)) return;
    setDirIdx(i);
    setStopId(initialStopId);
  }, [initialDir, initialStopId, directions]);

  // Another direction keeps the same stop when it calls there too (by
  // name: each side of the street has its own id), else its first stop.
  const pickDirection = (i: number) => {
    const next = directions[i];
    if (!next) return;
    picked.current = true;
    const same = stop && next.stops.find((s) => s.stop_name === stop.stop_name);
    setDirIdx(i);
    setStopId((same ?? next.stops[0])?.stop_id ?? null);
  };

  const [data, setData] = useState<RouteTimetable | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!direction || !stopId) return;
    const c = new AbortController();
    setData(null);
    setFailed(false);
    fetchRouteTimetable(direction.routeId, stopId, direction.dir, c.signal)
      .then(setData)
      .catch(() => !c.signal.aborted && setFailed(true));
    return () => c.abort();
  }, [direction, stopId, attempt]);

  const departures = useMemo(() => (data ? departuresOf(data) : null), [data]);

  return (
    <TimetableSheet
      ariaLabel={t('Line {name} timetable', { name })}
      accent={accent}
      badge={name}
      metro={metro}
      onClose={onClose}
      departures={departures}
      failed={failed}
      onRetry={() => setAttempt((n) => n + 1)}
      footnote={data && (
        <>
          {data.source === 'info_stb' ? t('Timetable from info.stb') : t('Official timetable (GTFS)')}
          {data.degraded && ` · ${t('from an earlier day: info.stb isn’t answering')}`}
        </>
      )}
      controls={(
        <>
          {directions.length > 1 && (
            <div role="radiogroup" aria-label={t('Direction')} className="mt-3 flex gap-1.5 p-1 rounded-full" style={{ background: 'color-mix(in srgb, currentColor 14%, transparent)' }}>
              {directions.map((d, i) => (
                <button
                  key={`${d.routeId}-${d.dir}`}
                  type="button"
                  role="radio"
                  aria-checked={i === dirIdx}
                  onClick={() => pickDirection(i)}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-full text-[12px] font-semibold truncate transition-colors"
                  style={i === dirIdx ? { background: ink, color: accent } : undefined}
                >
                  → {d.terminus}
                </button>
              ))}
            </div>
          )}
          <StopSelect
            value={stopId}
            options={(direction?.stops ?? []).map((s, i) => ({ value: s.stop_id, label: `${i + 1}. ${s.stop_name}` }))}
            onChange={(id) => { picked.current = true; setStopId(id); }}
            t={t}
          />
        </>
      )}
    />
  );
}

// The stop picker in a timetable's header.
export function StopSelect({ value, options, onChange, t }: {
  value: string | null;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  t: Translate;
}) {
  return (
    <label className="mt-2.5 flex items-center gap-2 rounded-[12px] px-3 py-2" style={{ background: 'color-mix(in srgb, currentColor 14%, transparent)' }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="shrink-0 opacity-90">
        <path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" />
      </svg>
      <span className="sr-only">{t('Stop')}</span>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-[14px] font-semibold outline-none cursor-pointer"
        style={{ color: 'inherit' }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} style={{ color: '#1B1F27' }}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

// The timetable sheet: the header in `accent` (badge, title, today's date,
// then `controls`), the next departure overlapping it, then the day hour
// by hour. `departures` null = still loading.
export function TimetableSheet({ ariaLabel, accent, badge, title, onClose, controls, departures, failed, onRetry, footnote, metro = false }: {
  ariaLabel: string;
  accent: string;
  badge: ReactNode;
  title?: string;
  onClose: () => void;
  controls?: ReactNode;
  departures: Departure[] | null;
  failed: boolean;
  onRetry?: () => void;
  footnote?: ReactNode;
  // Metro times keep the rounded wait (format.ts etaMinutes).
  metro?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  useBackCloses(true, onClose);
  const ink = inkOn(accent);
  const deps = departures ?? [];

  // The countdown moves on by itself.
  const [now, setNow] = useState(nowMinutes);
  useEffect(() => {
    const id = setInterval(() => setNow(nowMinutes()), 20_000);
    return () => clearInterval(id);
  }, []);

  // In the small hours, while a run that went past midnight is still
  // going, now is on its clock (01:10 is minute 1510 of a night line).
  const lastAt = deps.at(-1)?.at ?? 0;
  const nowAt = now + 1440 <= lastAt ? now + 1440 : now;
  const nextIdx = deps.findIndex((d) => d.at >= nowAt);
  const next = nextIdx >= 0 ? deps[nextIdx] : null;
  const after = nextIdx >= 0 ? deps.slice(nextIdx + 1, nextIdx + 3) : [];

  // Rows grouped by part of the day, with how often it runs then.
  const sections = useMemo(() => {
    const out: Array<{ part: Part; rows: Array<{ hour: number; deps: Departure[] }>; every: number | null }> = [];
    for (const d of deps) {
      const part = partOf(d.hour);
      let s = out.at(-1);
      if (!s || s.part !== part) { s = { part, rows: [], every: null }; out.push(s); }
      const row = s.rows.at(-1);
      if (row && row.hour === d.hour && row.deps[0].at > d.at - 60) row.deps.push(d);
      else s.rows.push({ hour: d.hour, deps: [d] });
    }
    for (const s of out) {
      const at = s.rows.flatMap((r) => r.deps.map((d) => d.at));
      const gaps = at.slice(1).map((x, i) => x - at[i]).sort((a, b) => a - b);
      s.every = gaps.length > 0 ? Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)])) : null;
    }
    return out;
  }, [deps]);

  // Opens on the hour that is running now.
  const nextRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    nextRow.current?.scrollIntoView({ block: 'start' });
  }, [departures]);

  const today = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date());
  const wait = next ? next.at - nowAt : null;
  const tagged = deps.some((d) => d.tag);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className="fixed inset-0 z-[3000] flex items-end md:items-center justify-center bg-black/55 md:p-6"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ ['--tt-accent' as string]: accent }}
    >
      <section className="
        opentb-sheet-in w-full md:max-w-lg flex flex-col overflow-hidden
        max-h-[92dvh] md:max-h-[86vh]
        rounded-t-[24px] md:rounded-[24px]
        bg-[color:var(--color-canvas)] shadow-[var(--shadow-pop)]
      ">
        {/* Header in the accent colour */}
        <header
          className="relative shrink-0 px-4 pt-4 pb-14"
          style={{
            color: ink,
            background: `radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, ${accent} 70%, #ffffff) 0%, transparent 55%), linear-gradient(160deg, ${accent} 0%, color-mix(in srgb, ${accent} 72%, #000000) 100%)`,
          }}
        >
          <div className="flex items-start gap-3">
            <span
              className="shrink-0 min-w-[52px] h-[52px] px-2 grid place-items-center rounded-[14px] text-[22px] font-black tracking-tight"
              style={{ background: 'color-mix(in srgb, currentColor 16%, transparent)', border: '1.5px solid color-mix(in srgb, currentColor 35%, transparent)' }}
            >
              {badge}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[20px] font-extrabold leading-tight truncate">{title ?? t('Timetable')}</h2>
              <p className="mt-0.5 text-[12px] font-medium opacity-85 first-letter:uppercase">
                {title ? `${t('Timetable')} · ${today}` : today}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              className="shrink-0 w-9 h-9 grid place-items-center rounded-full hover:brightness-110"
              style={{ background: 'color-mix(in srgb, currentColor 16%, transparent)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          {controls}
        </header>

        {/* The next departure, overlapping the header */}
        <div className="relative z-10 -mt-10 mx-4 card px-4 py-3 flex items-center gap-3">
          <span className="shrink-0 w-11 h-11 grid place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${accent} 16%, transparent)`, color: accent }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
            </svg>
          </span>
          <div className="min-w-0 flex-1" aria-live="polite">
            {!departures && !failed && <p className="text-[14px] text-[color:var(--color-text-2)]">{t('Loading…')}</p>}
            {failed && !departures && <p className="text-[14px] text-[color:var(--color-danger)]">{t('Couldn’t load the timetable')}</p>}
            {departures && deps.length === 0 && (
              <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">{t('No timetable for this stop today')}</p>
            )}
            {next && wait != null && (
              <>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[color:var(--color-text-3)]">{t('Next departure')}</p>
                <p className="leading-tight flex items-center flex-wrap gap-x-2">
                  {next.tag && <LineTag tag={next.tag} big />}
                  <span className="text-[24px] font-extrabold tabular-nums text-[color:var(--color-text-1)]">
                    {wait <= 0 ? t('now') : wait < 60 ? t('in {n} min', { n: metro ? wait : wait - 1 }) : clock(next)}
                  </span>
                  {wait > 0 && wait < 60 && (
                    <span className="text-[14px] font-semibold tabular-nums text-[color:var(--color-text-2)]">{t('at {time}', { time: clock(next) })}</span>
                  )}
                </p>
                {after.length > 0 && (
                  <p className="text-[12px] tabular-nums text-[color:var(--color-text-3)]">
                    {t('then {times}', { times: after.map((d) => (d.tag ? `${d.tag.label} ${clock(d)}` : clock(d))).join(' · ') })}
                  </p>
                )}
              </>
            )}
            {departures && !next && deps.length > 0 && (
              <>
                <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">{t('No more departures today')}</p>
                <p className="text-[12px] tabular-nums text-[color:var(--color-text-3)]">
                  {t('Today it ran {first}–{last}', { first: clock(deps[0]), last: clock(deps.at(-1)!) })}
                </p>
              </>
            )}
          </div>
          {failed && onRetry && (
            <button type="button" onClick={onRetry} className="btn-secondary shrink-0 px-3 py-1.5 text-[12px]">
              {t('Try again')}
            </button>
          )}
          {deps.length > 0 && (
            <span className="shrink-0 text-right text-[11px] leading-tight text-[color:var(--color-text-3)]">
              <span className="block text-[18px] font-bold tabular-nums text-[color:var(--color-text-2)]">{deps.length}</span>
              {t('today')}
            </span>
          )}
        </div>

        {/* The day, hour by hour */}
        <div className="opentb-scroll mt-3 flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),1rem)]">
          {!departures && !failed && <Skeleton />}
          {sections.map((s, si) => (
            <div key={si} className="mb-3">
              <div className="sticky top-0 z-[1] -mx-4 px-4 py-1.5 flex items-center gap-2 bg-[color:var(--color-canvas)]">
                <PartIcon part={s.part} accent={accent} />
                <span className="text-[12px] font-bold uppercase tracking-wider text-[color:var(--color-text-2)]">{partLabel(s.part, t)}</span>
                <span className="flex-1 h-px bg-[color:var(--color-line-soft)]" />
                {s.every != null && (
                  <span className="text-[11px] font-semibold tabular-nums text-[color:var(--color-text-3)]">{t('every ~{n} min', { n: s.every })}</span>
                )}
              </div>
              <div className="card overflow-hidden">
                {s.rows.map((r, ri) => {
                  const past = r.deps.at(-1)!.at < nowAt;
                  const holdsNext = next != null && r.deps.some((d) => d === next);
                  return (
                    <div
                      key={ri}
                      ref={holdsNext ? nextRow : undefined}
                      className={`relative scroll-mt-11 flex items-start gap-3 px-3 py-2 ${ri > 0 ? 'border-t border-[color:var(--color-line-soft)]' : ''}`}
                      style={holdsNext ? { background: `color-mix(in srgb, ${accent} 9%, transparent)` } : undefined}
                    >
                      {holdsNext && <span aria-hidden className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full" style={{ background: accent }} />}
                      <span
                        className={`shrink-0 w-9 pt-[3px] text-[18px] font-extrabold tabular-nums leading-none ${past ? 'text-[color:var(--color-text-3)] opacity-60' : 'text-[color:var(--color-text-1)]'}`}
                      >
                        {two(r.hour)}
                      </span>
                      <div className="flex-1 flex flex-wrap gap-1.5">
                        {r.deps.map((d, di) => {
                          const isNext = d === next;
                          const gone = d.at < nowAt;
                          const fill = d.tag?.color ?? accent;
                          return (
                            <span
                              key={di}
                              aria-label={d.tag ? `${d.tag.label} ${clock(d)}` : clock(d)}
                              className={`
                                min-w-[34px] h-[26px] px-1.5 inline-flex items-center justify-center gap-1 rounded-full
                                text-[13px] font-semibold tabular-nums
                                ${isNext ? 'opentb-next-ring font-extrabold' : ''}
                                ${gone ? 'text-[color:var(--color-text-3)] opacity-50' : ''}
                              `}
                              style={isNext
                                ? { background: fill, color: inkOn(fill) }
                                : gone
                                  ? undefined
                                  : { background: 'var(--color-surface-2)', color: 'var(--color-text-1)', boxShadow: d.tag ? `inset 3px 0 0 ${d.tag.color}` : undefined }}
                            >
                              {two(d.minute)}
                              {tagged && d.tag && !isNext && <LineTag tag={d.tag} />}
                              {tagged && d.tag && isNext && <span className="text-[10px] font-bold">{d.tag.label}</span>}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {footnote && (
            <p className="mt-1 text-center text-[11px] text-[color:var(--color-text-3)]">{footnote}</p>
          )}
        </div>
      </section>
    </div>
  );
}

// A line's name on its colour, beside a time on a stop's timetable.
function LineTag({ tag, big = false }: { tag: { label: string; color: string }; big?: boolean }) {
  return (
    <span
      className={`grid place-items-center rounded-full font-bold ${big ? 'px-2 h-[26px] text-[14px] rounded-[8px]' : 'px-1 h-[18px] text-[10px]'}`}
      style={{ background: tag.color, color: inkOn(tag.color) }}
    >
      {tag.label}
    </span>
  );
}

function partLabel(p: Part, t: Translate): string {
  return p === 'morning' ? t('Morning') : p === 'day' ? t('Daytime') : p === 'evening' ? t('Evening') : t('Night');
}

function PartIcon({ part, accent }: { part: Part; accent: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: accent, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (part === 'night') return <svg {...common}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></svg>;
  if (part === 'day') return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
  // Sunrise (morning) and sunset (evening): the sun on the horizon.
  return (
    <svg {...common}>
      <path d="M17 18a5 5 0 0 0-10 0M12 9V3M4.2 10.2l1.4 1.4M1 18h2M21 18h2M18.4 11.6l1.4-1.4M23 22H1" />
      <path d={part === 'morning' ? 'M9 6l3-3 3 3' : 'M9 4l3 3 3-3'} />
    </svg>
  );
}

function Skeleton() {
  return (
    <div className="card p-3 space-y-3" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex gap-3">
          <span className="w-8 h-5 rounded bg-[color:var(--color-surface-2)] animate-pulse" />
          <span className="flex-1 h-5 rounded-full bg-[color:var(--color-surface-2)] animate-pulse" />
        </div>
      ))}
    </div>
  );
}
