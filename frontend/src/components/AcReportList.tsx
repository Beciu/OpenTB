import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { blockAcReporter, deleteAcReport, fetchAcReportList, unblockAcReporter } from '../api';
import type { AcReportList as List, AcReportListItem } from '../types';
import { useIsAdmin } from '../lib/admin';
import { useBackCloses } from '../lib/backCloses';
import { useLang, useT, vehicleClassLabel } from '../lib/i18n';
import type { ClimateKind } from '../lib/climate';

// The reports behind one of the AC tab's counters, newest first: those
// sent from this device ('device'), or every report made on this server
// ('server'), each with the name of the device it came from. Anyone using
// the server can open either; device names never leave the server.
// On the server's list an admin can also delete a report, and stop the
// device it came from reporting: for a while or for good (it still uses
// the app; backend services/acBlocks).
// kind: AC or heating reports (lib/climate).
export function AcReportList({ which, kind, title, onClose }: {
  which: 'device' | 'server';
  kind: ClimateKind;
  title: string;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const [data, setData] = useState<List | null>(null);
  const [failed, setFailed] = useState(false);
  const admin = useIsAdmin() && which === 'server';
  // The report whose admin actions are open, and the one a delete waits to be confirmed on.
  const [open, setOpen] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [reload, setReload] = useState(0);
  // The phone's back button closes the list, not the app.
  useBackCloses(true, onClose);

  useEffect(() => {
    const c = new AbortController();
    fetchAcReportList(which, kind, c.signal).then(setData).catch(() => !c.signal.aborted && setFailed(true));
    return () => c.abort();
  }, [which, kind, reload]);

  const act = (p: Promise<unknown>, close = false) => {
    setActionFailed(false);
    p.then(() => { if (close) setOpen(null); setConfirmDelete(false); setReload((n) => n + 1); })
      .catch(() => setActionFailed(true));
  };

  const when = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  const adminPanel = (r: AcReportListItem) => {
    const dev = r.device_id;
    return (
      <div className="mt-2 pt-2 border-t border-[color:var(--color-line-soft)] space-y-2">
        <div className="flex flex-wrap gap-2">
          {confirmDelete ? (
            <>
              <button type="button" onClick={() => act(deleteAcReport(r.id!), true)} className="btn-primary btn-hover-brighter px-3 py-1.5 text-[12px] !bg-[color:var(--color-danger)]">
                {t('Yes, delete it')}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="btn-secondary px-3 py-1.5 text-[12px]">{t('Cancel')}</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="btn-secondary btn-hover-danger px-3 py-1.5 text-[12px]">
              {t('Delete report')}
            </button>
          )}
        </div>
        {dev && (r.block ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12px] font-semibold text-[color:var(--color-danger)]">
              {r.block.until ? t('Reports stopped until {when}', { when: when.format(new Date(r.block.until)) }) : t('Reports stopped for good')}
            </p>
            <button type="button" onClick={() => act(unblockAcReporter(dev))} className="btn-secondary px-3 py-1.5 text-[12px]">{t('Allow again')}</button>
          </div>
        ) : (
          <div>
            <p className="text-[12px] text-[color:var(--color-text-3)]">{t('Stop this device sending reports (the app still works):')}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {([[1, t('1 hour')], [24, t('1 day')], [24 * 7, t('7 days')], [null, t('For good')]] as const).map(([h, label]) => (
                <button key={label} type="button" onClick={() => act(blockAcReporter(dev, h))} className="btn-secondary btn-hover-danger px-3 py-1.5 text-[12px]">
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
        {actionFailed && <p className="text-[12px] text-[color:var(--color-danger)]">{t('Couldn’t reach the server. Try again.')}</p>}
      </div>
    );
  };

  // On document.body, not inside the AC page: that page is a scroll box,
  // and Firefox moved this full-window list along with the page's scroll
  // (title cut off at the top, tab bar showing under it at the bottom).
  return createPortal(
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
              const what = [r.class !== 'unknown' ? vehicleClassLabel(lang, r.class) : null, r.model].filter(Boolean).join(' · ');
              const from = r.device == null || r.device === 'before-device-tracking' ? t('before device names') : r.device;
              return (
                <li key={r.id ?? `${r.reported_at}-${r.vehicle}-${i}`} className="card px-3 py-2.5">
                 <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-semibold text-[color:var(--color-text-1)] tabular-nums">
                      {t('Vehicle {fleet}', { fleet: r.vehicle })}
                    </p>
                    <p className="text-[12px] text-[color:var(--color-text-3)]">
                      {[what, when.format(new Date(r.reported_at))].filter(Boolean).join(' · ')}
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
                    {kind === 'heat'
                      ? (broken ? t('Heating broken') : t('Heating working'))
                      : (broken ? t('AC broken') : t('AC working'))}
                  </span>
                 </div>
                  {admin && r.id && (
                    <>
                      <button
                        type="button"
                        aria-expanded={open === r.id}
                        onClick={() => { setOpen(open === r.id ? null : r.id!); setConfirmDelete(false); setActionFailed(false); }}
                        className="mt-1 text-[12px] font-semibold text-[color:var(--color-primary)] hover:underline"
                      >
                        {open === r.id ? t('Close') : t('Admin actions')}
                        {r.block && open !== r.id ? ` · ${t('reports stopped')}` : ''}
                      </button>
                      {open === r.id && adminPanel(r)}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}
