import { useEffect, useState } from 'react';
import { fetchUnknownVehicles, type UnknownRun } from '../api';
import { useLang, useT } from '../lib/i18n';

// Settings → Vehicles with no model (admins): fleet numbers seen live that
// data/vehicles.csv and data/ranges.csv don't cover, in runs of nearby
// numbers, newest batch first (backend fleetRegistry.unknownModelRuns).

const MAX_LINES = 8;

export function UnknownVehicles() {
  const t = useT();
  const lang = useLang();
  const [runs, setRuns] = useState<UnknownRun[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    fetchUnknownVehicles(ac.signal).then((r) => setRuns(r.runs)).catch(() => !ac.signal.aborted && setFailed(true));
    return () => ac.abort();
  }, []);
  const day = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Bucharest' });

  if (!runs) {
    return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{failed ? t('Only for devices on the server’s own network.') : t('Loading…')}</p>;
  }
  return (
    <div className="space-y-3">
      <p className="px-1 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
        {t('Fleet numbers seen live that have no model, grouped by nearby numbers. The newest are first. Add a range to data/ranges.csv to give them a model and AC information.')}
      </p>
      {runs.length === 0
        ? <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{t('Every vehicle seen has a model.')}</p>
        : (
          <ul className="space-y-2">
            {runs.map((r) => (
              <li key={r.from} className="card px-4 py-3 space-y-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[15px] font-semibold tabular-nums text-[color:var(--color-text-1)]">{r.from === r.to ? r.from : `${r.from}–${r.to}`}</span>
                  <span className="text-[13px] text-[color:var(--color-text-2)]">{r.count === 1 ? t('1 vehicle') : t('{n} vehicles', { n: r.count })}</span>
                </p>
                {r.lines.length > 0 && (
                  <p className="text-[13px] text-[color:var(--color-text-2)]">
                    {t('Lines: {lines}', { lines: r.lines.slice(0, MAX_LINES).join(', ') + (r.lines.length > MAX_LINES ? ` +${r.lines.length - MAX_LINES}` : '') })}
                  </p>
                )}
                <p className="text-[12px] text-[color:var(--color-text-3)]">
                  {t('First seen {first} · last seen {last}', { first: day.format(new Date(r.first_seen)), last: day.format(new Date(r.last_seen)) })}
                </p>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
