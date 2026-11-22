// Before this store reads storage: in the Android app, the favourites and
// settings brought from the server's other address (lib/appState).
import '../lib/appState';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { askForAcSharing, fetchAcSharing, type AcSharing } from '../api';
import { useLang, useT } from '../lib/i18n';
import { useIsAdmin } from '../lib/admin';

// AC tab: whether this server shares AC votes with other OpenTB servers
// (over public Nostr relays, backend services/acSync). While it doesn't,
// a box says so. On an admin device, or opened from the local network
// (most likely by whoever runs the server), the box gives the commands
// that turn sharing on; anywhere else it says to ask the server's owner. The box can be snoozed
// for 24 hours or hidden for good; whenever it isn't showing, one small
// line keeps the yes/no (or "on, reconnecting" while no relay answers;
// the box then stays away, since nothing needs doing), and on the local
// network, once sharing is on, this server's key.

// AC_SYNC=true replaces whatever line .env had ("on" works too, older servers).
export const SHARING_COMMAND = "sed -i '/^AC_SYNC=/d' .env && echo AC_SYNC=true >> .env && docker compose up -d";
// Kubernetes (kustomization.yaml): .env becomes a secret whose name carries
// a hash of it, so `apply -k` restarts the backend with the new value.
export const KUBERNETES_SHARING_COMMAND = "sed -i '/^AC_SYNC=/d' .env && echo AC_SYNC=true >> .env && kubectl apply -k .";
// The server install (server/install.sh): settings in opentb.env, root's.
// Compose needs --env-file there for the ports and the database password
// (without it the backend got port 3000 and the default password and never
// started, 2026-11-14); `up -d` then restarts what the change touches.
export const SERVER_SHARING_COMMAND =
  "cd /srv/opentb && sudo sed -i '/^AC_SYNC=/d' opentb.env && echo AC_SYNC=true | sudo tee -a opentb.env >/dev/null && sudo docker compose -f docker-compose.yml --env-file opentb.env up -d";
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
  const lang = useLang();
  const [sharing, setSharing] = useState<AcSharing | null>(null);
  const shared = sharing?.shared ?? null;
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  // Times this device asked the admins; no cap on purpose (owner's call).
  const [asked, setAsked] = useState<number | 'error'>(0);
  const { snoozeUntil, hidden } = useNotice();
  const admin = useIsAdmin();
  const local = isLocalHost(window.location.hostname) || admin;

  useEffect(() => {
    // Asked again every 15 s, so the status stays current.
    const ac = new AbortController();
    const load = (first = false) => { if (first || !document.hidden) fetchAcSharing(ac.signal).then(setSharing).catch(() => undefined); };
    load(true);
    const id = setInterval(load, 15_000);
    return () => { ac.abort(); clearInterval(id); };
  }, []);

  if (shared === null) return null;

  // On but momentarily without relays is not "off": no box for that.
  const boxShown = !shared && !sharing?.enabled && !hidden && Date.now() >= snoozeUntil;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 2_000);
    } catch { /* the text stays selectable */ }
  };

  if (!boxShown) {
    return (
      <div className="px-1 space-y-1 text-[12px] text-[color:var(--color-text-3)]">
        <p>
          {t('Shared with other servers:')}{' '}
          {shared
            ? <span className="font-semibold text-[color:var(--color-ok)]">{t('yes')}</span>
            : sharing?.enabled
              ? <span className="font-semibold text-[color:var(--color-warn,#E0A100)]">
                  {sharing.relays_reachable === false ? t('on, reconnecting to the relays…') : t('on, connecting…')}
                </span>
              : <span className="font-semibold text-[#FF2D2D] [[data-theme=light]_&]:text-[#D90F0F]">{t('no')}</span>}
          {sharing?.enabled && sharing.last_published ? (
            <span> · {t('last sent at {time} to {n}/{total} relays', {
              time: new Date(sharing.last_published.at).toLocaleTimeString(lang === 'ro' ? 'ro-RO' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' }),
              n: sharing.last_published.ok.length,
              total: sharing.last_published.ok.length + sharing.last_published.failed.length,
            })}</span>
          ) : null}
        </p>
        {local && sharing?.enabled && sharing.public_key && (
          <p className="flex items-center gap-2 min-w-0">
            <span className="shrink-0">{t('This server’s key:')}</span>
            <code className="min-w-0 truncate font-mono select-all text-[color:var(--color-text-2)]">{sharing.public_key}</code>
            <button type="button" onClick={() => copy(sharing.public_key!)} className="shrink-0 font-semibold text-[color:var(--color-primary)] hover:underline">
              {copied === sharing.public_key ? t('Copied') : t('Copy')}
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <div role="region" aria-label={t('AC reports from other servers')} className="card p-4">
      <h2 className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
        {t('Reports from other servers are off')}
      </h2>

      {confirming ? (
        <>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
            {t('Hide this for good? You’ll only see reports made on this server.')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => useNotice.setState({ hidden: true })} className="btn-secondary btn-hover-danger px-3 py-1.5 text-[12px]">
              {t('Hide it')}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn-primary btn-hover-brighter px-3 py-1.5 text-[12px]">
              {t('Keep showing it')}
            </button>
          </div>
        </>
      ) : (
        <>
          {local ? (
            <>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
                {t('Only reports made here count. To also get other OpenTB servers’ reports, run this on the server:')}
              </p>
              {/* The one command for where the server runs (backend detects it);
                  an older server that doesn't say gets both Docker ones. */}
              {(sharing?.runtime === 'kubernetes'
                ? [{ label: t('From the OpenTB folder (Kubernetes):'), cmd: KUBERNETES_SHARING_COMMAND }]
                : sharing?.runtime === 'server'
                  ? [{ label: t('Server install (/srv/opentb):'), cmd: SERVER_SHARING_COMMAND }]
                  : sharing?.runtime
                    ? [{ label: t('From the OpenTB folder (Docker):'), cmd: SHARING_COMMAND }]
                    : [
                        { label: t('Server install (/srv/opentb):'), cmd: SERVER_SHARING_COMMAND },
                        { label: t('From the OpenTB folder (Docker):'), cmd: SHARING_COMMAND },
                      ]
              ).map(({ label, cmd }) => (
                <div key={cmd} className="mt-2">
                  <p className="text-[12px] text-[color:var(--color-text-3)]">{label}</p>
                  <div className="mt-1 flex items-center gap-2 rounded-[10px] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] pl-3 pr-1 py-1">
                    <code className="flex-1 min-w-0 overflow-x-auto whitespace-nowrap text-[12px] font-mono text-[color:var(--color-text-1)] select-all">
                      {cmd}
                    </code>
                    <button type="button" onClick={() => copy(cmd)} className="btn-secondary shrink-0 px-2.5 py-1 text-[11px]">
                      {copied === cmd ? t('Copied') : t('Copy')}
                    </button>
                  </div>
                </div>
              ))}
              <p className="mt-2 text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
                {t('Sharing goes through public Nostr relays: this server sends a signed summary of its AC and heating votes and reads the other servers’. Only vehicle numbers and vote totals go out, never who reported.')}
              </p>
            </>
          ) : (
            <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('Only reports made on this server show here. Ask whoever runs it to turn on sharing with other OpenTB servers.')}
            </p>
          )}
          {!local && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
              <button
                type="button"
                onClick={() => askForAcSharing()
                  .then(() => setAsked((n) => (typeof n === 'number' ? n : 0) + 1))
                  .catch(() => setAsked('error'))}
                className="btn-primary btn-hover-brighter px-3 py-1.5 text-[12px]"
              >
                {t('Ask the admin to turn it on')}
              </button>
              {asked === 'error'
                ? <span className="text-[12px] text-[#FF2D2D] [[data-theme=light]_&]:text-[#D90F0F]">{t('Not sent. Try again.')}</span>
                : asked > 0 && <span className="text-[12px] font-semibold text-[color:var(--color-ok)]">✓ {t('Sent ×{n}', { n: asked })}</span>}
            </div>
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
