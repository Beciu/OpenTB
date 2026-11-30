import { useEffect, useMemo, useState } from 'react';
import { fetchRouteTimetable, type RouteTimetable } from '../api';
import type { ArrivalLine, Stop } from '../types';
import { useT } from '../lib/i18n';
import { inkOn } from '../lib/ink';
import { lineModeColor } from './mapConfig';
import { StopSelect, TimetableSheet, departuresOf, type Departure } from './LineTimetable';

// A stop's timetable for today, from the Timetable button in its arrivals
// panel, on the line timetable's sheet (TimetableSheet): every line
// serving the stop merged hour by hour, each time marked with its line in
// the line's colour. The chips narrow it to one line (and direction) at a
// time. With several stops open, a picker switches between them, the
// header in each stop's colour. Each line's times are its own timetable at
// this stop (GET /routes/:id/timetable, as the line page's Timetable shows
// them).
//
// The lines are taken once, when the sheet opens: the arrivals refresh
// every few seconds, lines come and go from them, and following them
// crashed the sheet (a time whose line had just left the list).

// The colour a line wears in the arrivals panel: metro lines their own,
// surface lines their mode's.
export function arrivalLineColor(line: Pick<ArrivalLine, 'class' | 'color'>): string {
  const own = line.color && /^#?[0-9a-f]{6}$/i.test(line.color) && !/^#?(0{6}|f{6})$/i.test(line.color)
    ? `#${line.color.replace('#', '')}` : '#7a8290';
  return line.class === 'metro' ? own : lineModeColor(line.class, line.color) ?? own;
}

const lineKeyOf = (L: ArrivalLine) => `${L.id}:${L.direction ?? 0}`;
const STOP_ACCENT = '#33AA44';

export type TimetableStop = { stop: Pick<Stop, 'stop_id' | 'stop_name'>; lines: ArrivalLine[]; tag?: { letter: string; color: string } };

export function StopTimetable({ stops: given, initialStopId, onClose }: {
  stops: TimetableStop[];
  initialStopId: string;
  onClose: () => void;
}) {
  const t = useT();
  // Taken once (see above).
  const [stops] = useState(given);
  const [stopId, setStopId] = useState(stops.some((s) => s.stop.stop_id === initialStopId) ? initialStopId : stops[0]?.stop.stop_id);
  const current = stops.find((s) => s.stop.stop_id === stopId) ?? stops[0];

  // One entry per line and direction, in the panel's order. The arrivals
  // can list one line twice under two ids (same number, same way): its
  // times came out twice.
  const serving = useMemo(() => {
    const seen = new Set<string>();
    return (current?.lines ?? []).filter((L) => {
      const k = `${L.name}|${L.direction_name ?? L.direction ?? 0}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [current]);
  // Two directions of one line at one stop (a terminus) show their ends.
  const twoWays = useMemo(() => {
    const n = new Map<string, number>();
    for (const L of serving) n.set(L.name, (n.get(L.name) ?? 0) + 1);
    return n;
  }, [serving]);
  const label = (L: ArrivalLine) => ((twoWays.get(L.name) ?? 0) > 1 && L.direction_name ? `${L.name} → ${L.direction_name}` : L.name);

  const [only, setOnly] = useState<string | null>(null);
  const [tables, setTables] = useState<Map<string, RouteTimetable | 'failed'>>(new Map());
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!current) return;
    const c = new AbortController();
    setTables(new Map());
    setOnly(null);
    for (const L of serving) {
      const k = lineKeyOf(L);
      fetchRouteTimetable(String(L.id), current.stop.stop_id, L.direction === 1 ? 1 : 0, c.signal)
        .then((tt) => setTables((m) => new Map(m).set(k, tt)))
        .catch(() => { if (!c.signal.aborted) setTables((m) => new Map(m).set(k, 'failed')); });
    }
    return () => c.abort();
  }, [current, serving, attempt]);

  const loaded = [...tables.values()].filter((x): x is RouteTimetable => x !== 'failed');
  const done = tables.size >= serving.length;
  const departures = useMemo(() => {
    const out: Departure[] = [];
    for (const L of serving) {
      const k = lineKeyOf(L);
      const tt = tables.get(k);
      if (!tt || tt === 'failed' || (only && k !== only)) continue;
      out.push(...departuresOf(tt, only ? undefined : { label: L.name, color: arrivalLineColor(L) }));
    }
    // At a line's terminus both its directions give the same times: once each.
    const seen = new Set<string>();
    return out.sort((a, b) => a.at - b.at).filter((d) => {
      const k = `${d.tag?.label}|${d.at}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [serving, tables, only]);
  const sources = new Set(loaded.map((x) => x.source));
  const accent = current?.tag?.color ?? STOP_ACCENT;
  const ink = inkOn(accent);
  const failedAll = done && serving.length > 0 && loaded.length === 0;

  if (!current) return null;
  return (
    <TimetableSheet
      ariaLabel={t('{name} timetable', { name: current.stop.stop_name })}
      accent={accent}
      badge={current.tag?.letter ?? <PinGlyph />}
      title={current.stop.stop_name}
      metro={serving.length > 0 && serving.every((L) => L.class === 'metro')}
      onClose={onClose}
      // Shown once some line's times are in, or all have answered.
      departures={departures.length > 0 || done ? (failedAll ? null : departures) : null}
      failed={failedAll}
      onRetry={() => setAttempt((n) => n + 1)}
      footnote={loaded.length > 0 && (
        <>
          {[sources.has('info_stb') && t('Timetable from info.stb'), sources.has('gtfs') && t('Official timetable (GTFS)')].filter(Boolean).join(' · ')}
          {tables.size > loaded.length && ` · ${t('Some lines’ timetables couldn’t load')}`}
        </>
      )}
      controls={(
        <>
          {stops.length > 1 && (
            <StopSelect
              value={current.stop.stop_id}
              options={stops.map((s) => ({ value: s.stop.stop_id, label: s.tag ? `${s.tag.letter} · ${s.stop.stop_name}` : s.stop.stop_name }))}
              onChange={setStopId}
              t={t}
            />
          )}
          {/* The lines serving the stop: all of them, or one. */}
          <div role="radiogroup" aria-label={t('Lines')} className="mt-2.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              role="radio"
              aria-checked={only == null}
              onClick={() => setOnly(null)}
              className="h-8 px-3 rounded-full text-[13px] font-semibold transition-colors"
              style={only == null ? { background: ink, color: accent } : { background: 'color-mix(in srgb, currentColor 14%, transparent)' }}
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
                    ? { background: c, color: inkOn(c), borderColor: ink }
                    : { background: c, color: inkOn(c), borderColor: 'transparent', opacity: only ? 0.6 : 1 }}
                >
                  {label(L)}
                </button>
              );
            })}
          </div>
        </>
      )}
    />
  );
}

function PinGlyph() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" />
    </svg>
  );
}
