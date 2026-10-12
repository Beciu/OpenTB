import { useEffect, useState } from 'react';
import { fetchAcReportList } from '../api';
import type { AcReportList as List } from '../types';
import { useBackCloses } from '../lib/backCloses';
import { useLang, useT, vehicleClassLabel } from '../lib/i18n';

// The reports behind one of the AC tab's counters, newest first: those
// sent from this device ('device'), or every report made on this server
// ('server'), each with the name of the device it came from. Anyone using
// the server can open either; device names never leave the server.
export function AcReportList({ which, title, onClose }: {
  which: 'device' | 'server';
  title: string;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const [data, setData] = useState<List | null>(null);
  const [failed, setFailed] = useState(false);
  // The phone's back button closes the list, not the app.
  useBackCloses(true, onClose);

  useEffect(() => {
    const c = new AbortController();
    fetchAcReportList(which, c.signal).then(setData).catch(() => !c.signal.aborted && setFailed(true));
    return () => c.abort();
  }, [which]);

  const when = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[3000] flex flex-col bg-[color:var(--color-canvas)]"
    >
      <header className="
        shrink-0 flex items-start gap-3 px-4 pb-3
        pt-[max(env(safe-area-inset-top),0.75rem)]
        bg-[color:var(--color-canvas-2)] border-b border-[color:var(--color-line-soft)]
      ">
        <div className="min-w-0 flex-1">
          <h2 className="text-[18px] font-bold leading-tight text-[color:var(--color-text-1)]">{title}</h2>
          <p className="mt-0.5 text-[12px] text-[color:var(--color-text-3)]">
            {data == null
              ? (failed ? t('Couldn’t load the reports') : t('Loading…'))
              : data.total > data.reports.length
                ? t('The newest {n} of {total}', { n: data.reports.length.toLocaleString(lang), total: data.total.toLocaleString(lang) })
                : t(data.total === 1 ? '{n} report' : '{n} reports', { n: data.total })}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('Close')}
          className="
            shrink-0 w-9 h-9 grid place-items-center rounded-full
            bg-[color:var(--color-surface)] hover:bg-[color:var(--color-surface-2)]
            border border-[color:var(--color-line)] text-[color:var(--color-text-2)]
          "
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div className="opentb-scroll flex-1 overflow-y-auto px-4 py-3 pb-[max(env(safe-area-inset-bottom),1rem)]">
        {data && data.reports.length === 0 && (
          <p className="mt-6 text-center text-[13px] text-[color:var(--color-text-3)]">{t('No reports yet')}</p>
        )}
        {data && data.reports.length > 0 && (
          <ul className="max-w-xl mx-auto flex flex-col gap-2">
            {data.reports.map((r, i) => {
              const broken = r.status === 'broken';
              const kind = [r.class !== 'unknown' ? vehicleClassLabel(lang, r.class) : null, r.model].filter(Boolean).join(' · ');
              const from = r.device == null || r.device === 'before-device-tracking' ? t('before device names') : r.device;
              return (
                <li key={`${r.reported_at}-${r.vehicle}-${i}`} className="card px-3 py-2.5 flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-[color:var(--color-text-1)] tabular-nums">
                      {t('Vehicle {fleet}', { fleet: r.vehicle })}
                    </p>
                    <p className="text-[12px] text-[color:var(--color-text-3)]">
                      {[kind, when.format(new Date(r.reported_at))].filter(Boolean).join(' · ')}
                    </p>
                    {/* The server's list says who: the device it came from. */}
                    {which === 'server' && (
                      <p className="text-[12px] font-semibold text-[color:var(--color-text-2)] break-words">{from}</p>
                    )}
                  </div>
                  <span
                    className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold"
                    style={{
                      color: broken ? 'var(--color-danger)' : 'var(--color-ok)',
                      background: `color-mix(in srgb, ${broken ? 'var(--color-danger)' : 'var(--color-ok)'} 14%, transparent)`,
                    }}
                  >
                    {broken ? t('AC broken') : t('AC working')}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
