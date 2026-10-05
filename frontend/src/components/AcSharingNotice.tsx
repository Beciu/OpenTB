import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { fetchAcSharing } from '../api';
import { useT } from '../lib/i18n';

// AC tab: whether this server shares AC reports with other OpenTB
// servers. While it doesn't, a box says so. Opened from the local
// network (most likely by whoever runs the server), the box gives the
// command that turns sharing on; from anywhere else it says to ask the
// server's owner. The box can be snoozed for 24 hours or hidden for
// good; whenever it isn't showing, one small line keeps
// the yes/no.

export const SHARING_COMMAND = 'docker compose --profile sync up -d';
const SNOOZE_MS = 24 * 3_600_000;

type NoticeState = { snoozeUntil: number; hidden: boolean };
const useNotice = create<NoticeState>()(
  persist((): NoticeState => ({ snoozeUntil: 0, hidden: false }), { name: 'opentb-ac-sharing-notice' }),
);

// The page was opened by a local name or a private address, so the
// viewer is on the server's own network.
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || /\.(local|lan|home\.arpa|internal)$/.test(h)) return true;
  if (/^(127|10)\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) || /^169\.254\.\d+\.\d+$/.test(h)) return true;
  const m = /^172\.(\d+)\.\d+\.\d+$/.exec(h);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

export function AcSharingNotice() {
  const t = useT();
  const [shared, setShared] = useState<boolean | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const { snoozeUntil, hidden } = useNotice();
  const local = isLocalHost(window.location.hostname);

  useEffect(() => {
    const ac = new AbortController();
    fetchAcSharing(ac.signal).then((r) => setShared(r.shared)).catch(() => undefined);
    return () => ac.abort();
  }, []);

  if (shared === null) return null;

  const boxShown = !shared && !hidden && Date.now() >= snoozeUntil;
  if (!boxShown) {
    return (
      <p className="px-1 text-[12px] text-[color:var(--color-text-3)]">
        {t('Shared with other servers:')}{' '}
        {shared
          ? <span className="font-semibold text-[color:var(--color-ok)]">{t('yes')}</span>
          : <span className="font-semibold text-[#FF2D2D] [[data-theme=light]_&]:text-[#D90F0F]">{t('no')}</span>}
      </p>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(SHARING_COMMAND);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch { /* the command stays selectable */ }
  };

  return (
    <div role="region" aria-label={t('AC reports from other servers')} className="card p-4">
      <h2 className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
        {t('AC reports from other servers are off')}
      </h2>

      {confirming ? (
        <>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
            {t('Hide this for good? You will only see AC reports made on this server, not the ones people make on other OpenTB servers.')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => useNotice.setState({ hidden: true })} className="btn-secondary px-3 py-1.5 text-[12px]">
              {t('Hide it')}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn-primary px-3 py-1.5 text-[12px]">
              {t('Keep showing it')}
            </button>
          </div>
        </>
      ) : (
        <>
          {local ? (
            <>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
                {t('This server only counts AC reports made on it. To also get reports from other OpenTB servers, run this in the folder where OpenTB is installed:')}
              </p>
              <div className="mt-2 flex items-center gap-2 rounded-[10px] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] pl-3 pr-1 py-1">
                <code className="flex-1 min-w-0 overflow-x-auto whitespace-nowrap text-[12px] font-mono text-[color:var(--color-text-1)] select-all">
                  {SHARING_COMMAND}
                </code>
                <button type="button" onClick={copy} className="btn-secondary shrink-0 px-2.5 py-1 text-[11px]">
                  {copied ? t('Copied') : t('Copy')}
                </button>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
                {t('It starts one more small container next to OpenTB that swaps AC reports with other OpenTB servers. Only the vehicle number, working or broken, and the time are shared, never anything about who reported.')}
              </p>
            </>
          ) : (
            <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('This server only shows AC reports made on it. Ask whoever runs it to turn on sharing with other OpenTB servers to see more.')}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => useNotice.setState({ snoozeUntil: Date.now() + SNOOZE_MS })}
              className="btn-secondary px-3 py-1.5 text-[12px]"
            >
              {t('Remind me in 24 hours')}
            </button>
            <button type="button" onClick={() => setConfirming(true)} className="btn-secondary px-3 py-1.5 text-[12px]">
              {t('Don’t show again')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
