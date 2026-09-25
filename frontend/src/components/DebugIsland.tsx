// Small floating badge that surfaces "where the data on this page came
// from" (info.stb vs GTFS). Renders only when `debugMode` is enabled in
// settings. Useful for diagnosing fallback behaviour — e.g. when the
// polyline comparator hasn't warmed yet for a metro route and we're
// quietly serving GTFS shapes/stops.

import { useSettings } from '../store';
import { useT } from '../lib/i18n';

type Source = 'info_stb' | 'gtfs' | 'mobi' | 'unknown';

export type DebugFact = {
  label: string;
  source: Source;
  // Optional extra detail (e.g. "3 entries" or "live + schedule").
  note?: string;
};

function dotColor(s: Source): string {
  switch (s) {
    case 'info_stb': return 'var(--color-ok)';     // green: live upstream
    case 'mobi':     return 'var(--color-ok)';     // green: live upstream
    case 'gtfs':     return 'var(--color-warn)';   // amber: fallback / static
    case 'unknown':  return 'var(--color-text-3)'; // grey: unspecified
  }
}

function sourceLabel(s: Source): string {
  switch (s) {
    case 'info_stb': return 'info.stb';
    case 'mobi':     return 'mo-bi';
    case 'gtfs':     return 'GTFS';
    case 'unknown':  return 'unknown';
  }
}

export function DebugIsland({ facts }: { facts: DebugFact[] }) {
  const t = useT();
  const debugMode = useSettings((s) => s.debugMode);
  if (!debugMode || facts.length === 0) return null;

  return (
    <div
      className="
        pointer-events-auto
        absolute right-3 z-[1000]
        bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)]
        rounded-xl
        shadow-[var(--shadow-pop)]
        px-3 py-2
        text-[11px]
        max-w-[260px]
      "
      style={{ top: '0.75rem' }}
      role="status"
      aria-label={t('Data source debug overlay')}
    >
      <p className="text-[10px] uppercase tracking-wider font-bold text-[color:var(--color-text-3)] mb-1">
        {t('Debug · data source')}
      </p>
      <ul className="space-y-1">
        {facts.map((f, i) => (
          <li key={i} className="flex items-center gap-2 whitespace-nowrap">
            <span
              className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: dotColor(f.source) }}
              aria-hidden
            />
            <span className="text-[color:var(--color-text-2)]">{t(f.label)}:</span>
            <span className="font-semibold text-[color:var(--color-text-1)]">
              {t(sourceLabel(f.source))}
            </span>
            {f.note && (
              <span className="text-[color:var(--color-text-3)]">· {t(f.note)}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
