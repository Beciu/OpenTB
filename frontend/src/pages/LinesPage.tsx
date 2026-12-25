import { startTransition, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchRoutes, knownRoutes } from '../api';
import type { Route, VehicleClass } from '../types';
import { PageHeader } from '../components/PageHeader';
import { LineBell } from '../components/LineBell';
import { useT, type Translate } from '../lib/i18n';
import { oneEntryPerLine } from '../lib/lineGroups';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const TYPE_LABEL: Record<VehicleClass, string> = {
  metro:      'Metro',
  rail:       'Rail',
  tram:       'Trams',
  trolleybus: 'Trolleybuses',
  bus:        'Buses',
  unknown:    'Other',
};

// Render order — metro first, then surface modes, "other" last.
const TYPE_ORDER: VehicleClass[] = ['metro', 'rail', 'tram', 'trolleybus', 'bus', 'unknown'];

// More than a tall phone shows.
const FIRST_TILES = 60;

export function LinesPage() {
  const t = useT();
  const [all, setAll] = useState<Route[] | null>(() => knownRoutes() ?? null);
  const routes = useMemo(() => all && oneEntryPerLine(all), [all]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Why a bell tap couldn't follow a line (notifications blocked).
  const [bellNote, setBellNote] = useState<string | null>(null);
  useEffect(() => {
    if (!bellNote) return;
    const id = setTimeout(() => setBellNote(null), 6000);
    return () => clearTimeout(id);
  }, [bellNote]);
  const debounced = useDebounced(query, 200);

  useEffect(() => {
    let cancelled = false;
    fetchRoutes()
      .then((d) => !cancelled && setAll(d))
      .catch((e: Error) => !cancelled && !knownRoutes() && setError(e.message));
    return () => { cancelled = true; };
  }, []);

  // The first screenful is drawn at once, the other tiles right after it.
  const [whole, setWhole] = useState(false);
  useEffect(() => { if (routes) startTransition(() => setWhole(true)); }, [routes]);

  const filtered = useMemo(() => {
    if (!routes) return [] as Route[];
    const q = debounced.trim().toLowerCase();
    const matched = q
      ? routes.filter((r) => r.route_short_name.toLowerCase().includes(q))
      : routes;
    return [...matched].sort(natSort);
  }, [routes, debounced]);

  const grouped = useMemo(() => {
    const g: Record<VehicleClass, Route[]> = {
      metro: [], rail: [], tram: [], trolleybus: [], bus: [], unknown: [],
    };
    for (const r of filtered) g[r.class].push(r);
    let room = whole ? Infinity : FIRST_TILES;
    const shown = TYPE_ORDER.map((cls) => {
      const entries = g[cls].slice(0, Math.max(0, room));
      room -= g[cls].length;
      return { cls, entries, count: g[cls].length };
    });
    return shown.filter((s) => s.entries.length > 0);
  }, [filtered, whole]);

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader
        title={t('Lines')}
        subtitle={
          routes
            ? t('{n} routes, search by number', { n: routes.length })
            : t('Loading…')
        }
      />

      <div className="px-4 pt-4 max-w-3xl mx-auto">
        <SearchField value={query} onChange={setQuery} t={t} />
        {bellNote && (
          <p role="status" className="mt-2 text-[12px] text-[color:var(--color-danger)]">{bellNote}</p>
        )}
      </div>

      <div className="max-w-3xl mx-auto px-4">
        {error && (
          <p className="mt-4 text-[13px] text-[color:var(--color-danger)]">
            {t('Failed to load lines. {error}', { error })}
          </p>
        )}
        {!error && !routes && <Skeleton />}
        {!error && routes && filtered.length === 0 && (
          <div className="mt-6 card p-5 text-center">
            <p className="text-[14px] text-[color:var(--color-text-1)]">{t('No matching lines')}</p>
            <p className="mt-1 text-[12px] text-[color:var(--color-text-3)]">
              {t('Try a different number or clear the search.')}
            </p>
          </div>
        )}

        {grouped.map(({ cls, entries, count }) => {
          return (
            <section key={cls} className="mt-6">
              <header className="flex items-center gap-3 mb-2">
                <h2 className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
                  {t(TYPE_LABEL[cls])}
                </h2>
                <span className="text-[12px] text-[color:var(--color-text-3)]">
                  {count}
                </span>
              </header>
              {/* flex-wrap rather than grid so tiles auto-size to content.
                  Short names (like "1" or "M2") stay compact at min-width
                  72px; longer names get a wider tile with the text on a
                  single line. A split line (M5) is one tile
                  (lib/lineGroups). */}
              <ul className="flex flex-wrap gap-2">
                {entries.map((r) => (
                  <li key={r.route_id} className="relative">
                    <Link
                      to={`/lines/${encodeURIComponent(r.route_id)}`}
                      className="
                        group block
                        relative
                        bg-[color:var(--color-surface)]
                        hover:bg-[color:var(--color-surface-2)]
                        border border-[color:var(--color-line)]
                        rounded-[12px]
                        min-w-[72px]
                        px-4 py-3
                        flex flex-col items-center justify-center
                        transition-colors
                        shadow-[var(--shadow-card)]
                      "
                    >
                      <span
                        aria-hidden
                        className="absolute left-2 right-2 top-0 h-1 rounded-b-full"
                        style={{ background: hashColor(r.route_color) }}
                      />
                      <span className="mt-1 text-[18px] font-bold tracking-tight whitespace-nowrap text-[color:var(--color-text-1)]">
                        {r.route_short_name}
                      </span>
                    </Link>
                    <LineBell routeId={r.route_id} name={r.route_short_name} onBlocked={setBellNote} alsoIds={r.group?.members?.map((m) => m.route_id)} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function SearchField({ value, onChange, t }: { value: string; onChange: (v: string) => void; t: Translate }) {
  return (
    <div className="
      flex items-center gap-2
      bg-[color:var(--color-surface)]
      border border-[color:var(--color-line)]
      focus-within:border-[color:var(--color-primary)]
      rounded-[12px]
      px-3
      transition-colors
    ">
      <SearchIcon />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('Search line number')}
        aria-label={t('Search line number')}
        className="
          flex-1 bg-transparent outline-none
          py-2.5
          text-[14px] text-[color:var(--color-text-1)]
          placeholder:text-[color:var(--color-text-3)]
        "
      />
      {value && (
        <button
          onClick={() => onChange('')}
          aria-label={t('Clear')}
          className="text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)] py-1"
        >
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(72px,1fr))] gap-2 animate-pulse">
      {Array.from({ length: 24 }).map((_, i) => (
        <div key={i} className="h-16 rounded-[12px] bg-[color:var(--color-surface)] border border-[color:var(--color-line)]" />
      ))}
    </div>
  );
}

function hashColor(c: string): string {
  if (!c) return '#3a4250';
  const s = c.startsWith('#') ? c : `#${c}`;
  if (/^#(0+|f+)$/i.test(s.replace(/^#/, ''))) return '#3a4250';
  return s;
}

function natSort(a: Route, b: Route): number {
  const an = parseInt(a.route_short_name, 10);
  const bn = parseInt(b.route_short_name, 10);
  if (!Number.isNaN(an) && !Number.isNaN(bn)) return an - bn;
  return a.route_short_name.localeCompare(b.route_short_name);
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      className="text-[color:var(--color-text-3)]" aria-hidden>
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
