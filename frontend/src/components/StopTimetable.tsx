import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchRouteTimetable, type RouteTimetable } from '../api';
import type { ArrivalLine } from '../types';
import { useBackCloses } from '../lib/backCloses';
import { useLang, useT } from '../lib/i18n';
import { inkOn } from '../lib/ink';
import { lineModeColor } from './mapConfig';

// A stop's timetable for today, from the Timetable button in its arrivals
// panel: every line serving the stop, merged hour by hour, each departure
// marked with its line in the line's colour. The chips at the top narrow
// it to one line (and direction) at a time. Each line's times are its own
// timetable at this stop (GET /routes/:id/timetable, as the line page's
// Timetable shows them).

const TZ = 'Europe/Bucharest';
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
const two = (n: number) => String(n).padStart(2, '0');

function nowMinutes(): number {
  const [h, m] = clockFmt.format(new Date()).split(':').map((x) => parseInt(x, 10));
  return h * 60 + m;
}

// The colour a line wears in the arrivals panel: metro lines their own,
// surface lines their mode's.
export function arrivalLineColor(line: Pick<ArrivalLine, 'class' | 'color'>): string {
  const own = line.color && /^#?[0-9a-f]{6}$/i.test(line.color) && !/^#?(0{6}|f{6})$/i.test(line.color)
    ? `#${line.color.replace('#', '')}` : '#7a8290';
  return line.class === 'metro' ? own : lineModeColor(line.class, line.color) ?? own;
}

const lineKeyOf = (L: ArrivalLine) => `${L.id}:${L.direction ?? 0}`;

type Dep = { key: string; hour: number; minute: number; at: number };

// One line's departures on a running clock: past midnight the minutes go
// on (00:10 after 23:50 is minute 1450), as the hours come in service order.
function departuresOf(key: string, t: RouteTimetable): Dep[] {
  const out: Dep[] = [];
  let day = 0;
  let prev = -1;
  for (const h of t.hours) {
    if (h.hour < prev) day += 1;
    prev = h.hour;
    for (const m of h.minutes) out.push({ key, hour: h.hour, minute: m, at: day * 1440 + h.hour * 60 + m });
  }
  return out;
}

export function StopTimetable({ stopId, stopName, lines, onClose }: {
  stopId: string;
  stopName: string;
  lines: ArrivalLine[];
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  useBackCloses(true, onClose);

  // One entry per line and direction, in the panel's order.
  const serving = useMemo(() => {
    const seen = new Set<string>();
    return lines.filter((L) => {
      const k = lineKeyOf(L);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [lines]);
  const byKey = useMemo(() => new Map(serving.map((L) => [lineKeyOf(L), L])), [serving]);
  // Two directions of one line at one stop (a terminus) show their ends.
  const twoWays = useMemo(() => {
    const n = new Map<string, number>();
    for (const L of serving) n.set(L.name, (n.get(L.name) ?? 0) + 1);
    return n;
  }, [serving]);

  const [only, setOnly] = useState<string | null>(null);
  const [tables, setTables] = useState<Map<string, RouteTimetable | 'failed'>>(new Map());
  useEffect(() => {
    const c = new AbortController();
    setTables(new Map());
    for (const L of serving) {
      const k = lineKeyOf(L);
      fetchRouteTimetable(String(L.id), stopId, L.direction === 1 ? 1 : 0, c.signal)
        .then((tt) => setTables((m) => new Map(m).set(k, tt)))
        .catch(() => { if (!c.signal.aborted) setTables((m) => new Map(m).set(k, 'failed')); });
    }
    return () => c.abort();
  }, [serving, stopId]);

  const [now, setNow] = useState(nowMinutes);
  useEffect(() => {
    const id = setInterval(() => setNow(nowMinutes()), 20_000);
    return () => clearInterval(id);
  }, []);

  const loaded = [...tables.values()].filter((x): x is RouteTimetable => x !== 'failed');
  const loading = tables.size < serving.length;
  const deps = useMemo(() => {
    const out: Dep[] = [];
    for (const [k, tt] of tables) {
      if (tt === 'failed' || (only && k !== only)) continue;
      out.push(...departuresOf(k, tt));
    }
    return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
  }, [tables, only]);

  // In the small hours, while a run past midnight is still going, now is
  // on its clock.
  const lastAt = deps.at(-1)?.at ?? 0;
  const nowAt = now + 1440 <= lastAt ? now + 1440 : now;
  const upcoming = deps.filter((d) => d.at >= nowAt).slice(0, 4);

  const rows = useMemo(() => {
    const out: Array<{ hour: number; day: number; deps: Dep[] }> = [];
    for (const d of deps) {
      const day = Math.floor(d.at / 1440);
      const last = out.at(-1);
      if (last && last.hour === d.hour && last.day === day) last.deps.push(d);
      else out.push({ hour: d.hour, day, deps: [d] });
    }
    return out;
  }, [deps]);

  const nextRow = useRef<HTMLDivElement>(null);
  const firstNextAt = upcoming[0]?.at ?? null;
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || firstNextAt == null) return;
    scrolled.current = true;
    nextRow.current?.scrollIntoView({ block: 'start' });
  }, [firstNextAt]);

  const today = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })
    .format(new Date());
  const label = (L: ArrivalLine) => ((twoWays.get(L.name) ?? 0) > 1 && L.direction_name ? `${L.name} → ${L.direction_name}` : L.name);
  const sources = new Set(loaded.map((x) => x.source));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('{name} timetable', { name: stopName })}
      className="fixed inset-0 z-[3000] flex items-end md:items-center justify-center bg-black/55 md:p-6"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section className="
        opentb-sheet-in w-full md:max-w-lg flex flex-col overflow-hidden
        max-h-[92dvh] md:max-h-[86vh]
        rounded-t-[24px] md:rounded-[24px]
        bg-[color:var(--color-canvas)] shadow-[var(--shadow-pop)]
      ">
        <header className="shrink-0 px-4 pt-4 pb-3 border-b border-[color:var(--color-line-soft)]">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-[20px] font-extrabold leading-tight text-[color:var(--color-text-1)] truncate">{stopName}</h2>
              <p className="mt-0.5 text-[12px] font-medium text-[color:var(--color-text-2)] first-letter:uppercase">
                {t('Timetable')} · {today}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close')}
              className="shrink-0 w-9 h-9 grid place-items-center rounded-full text-[color:var(--color-text-2)] hover:bg-[color:var(--color-surface-2)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          {/* The lines serving the stop: all of them, or one. */}
          <div role="radiogroup" aria-label={t('Lines')} className="mt-3 flex flex-wrap gap-1.5">
            <button
              type="button"
              role="radio"
              aria-checked={only == null}
              onClick={() => setOnly(null)}
              className={`h-8 px-3 rounded-full text-[13px] font-semibold border transition-colors ${only == null
                ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] border-transparent'
                : 'border-[color:var(--color-line)] text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface-2)]'}`}
            >
              {t('All lines')}
            </button>
            {serving.map((L) => {
              const k = lineKeyOf(L);
              const c = arrivalLineColor(L);
              const on = only === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setOnly(on ? null : k)}
                  title={L.direction_name ? `${L.name} → ${L.direction_name}` : L.name}
                  className="h-8 px-2.5 rounded-full text-[13px] font-bold border-2 transition-colors max-w-full truncate"
                  style={on
                    ? { background: c, color: inkOn(c), borderColor: c }
                    : { borderColor: c, color: 'var(--color-text-1)' }}
                >
                  {label(L)}
                </button>
              );
            })}
          </div>
        </header>

        <div className="opentb-scroll flex-1 overflow-y-auto px-4 pt-3 pb-[max(env(safe-area-inset-bottom),1rem)]">
          {/* The next few, across the lines shown */}
          {upcoming.length > 0 && (
            <div className="card px-3 py-2.5 mb-3" aria-live="polite">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[color:var(--color-text-3)]">{t('Next departures')}</p>
              <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
                {upcoming.map((d) => {
                  const L = byKey.get(d.key)!;
                  const c = arrivalLineColor(L);
                  const wait = d.at - nowAt;
                  return (
                    <li key={`${d.key}-${d.at}`} className="flex items-center gap-1.5">
                      <span className="px-1.5 h-[22px] grid place-items-center rounded-[6px] text-[12px] font-bold" style={{ background: c, color: inkOn(c) }}>{L.name}</span>
                      <span className="text-[15px] font-extrabold tabular-nums text-[color:var(--color-text-1)]">
                        {wait <= 0 ? t('now') : wait < 60 ? t('in {n} min', { n: wait }) : `${two(d.hour)}:${two(d.minute)}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {loading && deps.length === 0 && <p className="text-[14px] text-[color:var(--color-text-2)]">{t('Loading…')}</p>}
          {!loading && deps.length === 0 && (
            <p className="card p-4 text-[14px] font-semibold text-[color:var(--color-text-1)]">{t('No timetable for this stop today')}</p>
          )}
          {rows.length > 0 && (
            <div className="card overflow-hidden">
              {rows.map((r, ri) => {
                const past = r.deps.at(-1)!.at < nowAt;
                const holdsNext = firstNextAt != null && r.deps.some((d) => d.at === firstNextAt);
                return (
                  <div
                    key={`${r.day}-${r.hour}`}
                    ref={holdsNext ? nextRow : undefined}
                    className={`scroll-mt-2 flex items-start gap-3 px-3 py-2 ${ri > 0 ? 'border-t border-[color:var(--color-line-soft)]' : ''}`}
                    style={holdsNext ? { background: 'var(--color-primary-soft)' } : undefined}
                  >
                    <span className={`shrink-0 w-8 pt-[3px] text-[18px] font-extrabold tabular-nums leading-none ${past ? 'text-[color:var(--color-text-3)] opacity-60' : 'text-[color:var(--color-text-1)]'}`}>
                      {two(r.hour)}
                    </span>
                    <div className="flex-1 flex flex-wrap gap-1.5">
                      {r.deps.map((d) => {
                        const L = byKey.get(d.key)!;
                        const c = arrivalLineColor(L);
                        const gone = d.at < nowAt;
                        return (
                          <span
                            key={`${d.key}-${d.at}`}
                            aria-label={`${L.name} ${two(d.hour)}:${two(d.minute)}`}
                            className={`h-[26px] pl-1.5 pr-1 inline-flex items-center gap-1 rounded-full text-[13px] font-semibold tabular-nums ${gone ? 'opacity-45' : ''}`}
                            style={{ background: 'var(--color-surface-2)', color: 'var(--color-text-1)', boxShadow: `inset 3px 0 0 ${c}` }}
                          >
                            <span className="pl-0.5">{two(d.minute)}</span>
                            {!only && (
                              <span className="px-1 h-[18px] grid place-items-center rounded-full text-[10px] font-bold" style={{ background: c, color: inkOn(c) }}>
                                {L.name}
                              </span>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {loaded.length > 0 && (
            <p className="mt-2 text-center text-[11px] text-[color:var(--color-text-3)]">
              {[sources.has('info_stb') && t('Timetable from info.stb'), sources.has('gtfs') && t('Official timetable (GTFS)')].filter(Boolean).join(' · ')}
              {tables.size > loaded.length && ` · ${t('Some lines’ timetables couldn’t load')}`}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
