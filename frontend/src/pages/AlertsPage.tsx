import { useEffect, useState } from 'react';
import DOMPurify from 'dompurify';
import { fetchAlerts } from '../api';
import type { Alert } from '../types';
import { formatRelativeDate } from '../format';
import { PageHeader } from '../components/PageHeader';
import { LineTag } from '../components/LineTag';
import { useLocale, useT } from '../lib/i18n';
import { alertText } from '../lib/alertText';

const REFRESH_MS = 5 * 60 * 1000;

export function AlertsPage() {
  const t = useT();
  const locale = useLocale();
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // When STB last sent any alert, once its feed has stayed empty for hours.
  const [quietSince, setQuietSince] = useState<Date | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const a = await fetchAlerts();
        if (!cancelled) {
          setAlerts(a.notifications ?? []);
          setQuietSince(a.feed_quiet_since ? new Date(a.feed_quiet_since) : null);
          setError(null);
          setUpdatedAt(new Date());
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, []);

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader
        title={t('Alerts')}
        subtitle={
          error ? t('Couldn’t reach the alerts feed.') :
          alerts === null ? t('Fetching from STB…') :
          alerts.length === 0 ? (quietSince ? t('STB isn’t sending alerts right now.') : t('All systems running normally.')) :
          t(alerts.length === 1 ? '{n} active alert' : '{n} active alerts', { n: alerts.length }) +
            (updatedAt ? t(' · just updated') : '')
        }
      />

      <div className="max-w-3xl mx-auto px-4 pt-4">
        {error && (
          <div className="card p-4">
            <p className="text-[13px] text-[color:var(--color-danger)]">{error}</p>
          </div>
        )}
        {!error && alerts === null && <Loading />}
        {!error && alerts && alerts.length === 0 && quietSince && (
          <div className="card p-5 flex items-center gap-4" role="status">
            <div className="
              w-10 h-10 rounded-full shrink-0
              bg-[rgb(251_191_36/0.15)]
              flex items-center justify-center
              text-[color:var(--color-warn)]
            ">
              <QuietIcon />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
                {t('STB isn’t sending alerts right now')}
              </p>
              <p className="text-[12px] text-[color:var(--color-text-2)] mt-0.5">
                {t('Its feed has been empty since {time}, so there may be disruptions it isn’t reporting.', {
                  time: formatRelativeDate(quietSince.getTime(), locale),
                })}
              </p>
            </div>
          </div>
        )}
        {!error && alerts && alerts.length === 0 && !quietSince && (
          <div className="card p-5 flex items-center gap-4">
            <div className="
              w-10 h-10 rounded-full
              bg-[rgb(74_222_128/0.15)]
              flex items-center justify-center
              text-[color:var(--color-ok)]
            ">
              <CheckIcon />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
                {t('No active alerts')}
              </p>
              <p className="text-[12px] text-[color:var(--color-text-2)] mt-0.5">
                {t('The STB feed shows no service disruptions right now.')}
              </p>
            </div>
          </div>
        )}
        <div className="space-y-3">
          {alerts?.map((a) => <AlertCard key={a.id} a={a} locale={locale} />)}
        </div>
      </div>
    </div>
  );
}

function AlertCard({ a, locale }: { a: Alert; locale: string }) {
  const stripe = stripeBackground(a.lines);
  // STB's titles are cut at 65 characters: show the full sentence.
  const { headline, rest } = alertText(a);
  return (
    <article className="card overflow-hidden">
      <div className="flex">
        <span aria-hidden className="shrink-0 w-1.5" style={{ background: stripe }} />
        <div className="flex-1 min-w-0 p-4">
          <h2 className="text-[15px] font-semibold leading-snug text-[color:var(--color-text-1)]">
            {headline}
          </h2>
          {Array.isArray(a.lines) && a.lines.length > 0 && (
            <ul className="flex flex-wrap items-center gap-1.5 mt-2 list-none">
              {a.lines.map((l) => (
                <li key={l.name}>
                  <LineTag name={l.name} color={l.color} size="sm" />
                </li>
              ))}
            </ul>
          )}
          {rest === null && a.message && (
            <div
              className="prose-opentb mt-3 text-[13px]"
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(a.message) }}
            />
          )}
          {rest && <p className="prose-opentb mt-3 text-[13px]">{rest}</p>}
          <p className="text-[11px] text-[color:var(--color-text-3)] mt-3">
            {formatRelativeDate(a.created_at, locale)}
          </p>
        </div>
      </div>
    </article>
  );
}

// Vertical stripe colour for the alert card.
//
//   1 line   → solid colour (the line's branding)
//   2+ lines → top-to-bottom gradient mixing each affected line's colour.
//              Equal stops (no smoothing band) so each line gets a clear
//              segment regardless of how many are listed. Colours are
//              de-duplicated so an alert that affects 3 STB-red bus
//              lines doesn't render as three identical bands; the result
//              is a solid red stripe.
function stripeBackground(lines: Alert['lines']): string {
  const seen = new Set<string>();
  const colours: string[] = [];
  for (const l of lines ?? []) {
    const c = normalizeColor(l.color);
    if (seen.has(c)) continue;
    seen.add(c);
    colours.push(c);
  }
  if (colours.length === 0) return '#33AA44';
  if (colours.length === 1) return colours[0];
  // Equal-segment vertical gradient using hard colour stops.
  const step = 100 / colours.length;
  const stops = colours
    .map((c, i) => `${c} ${i * step}%, ${c} ${(i + 1) * step}%`)
    .join(', ');
  return `linear-gradient(to bottom, ${stops})`;
}

function normalizeColor(c: string | null | undefined): string {
  if (!c) return '#3a4250';
  const s = c.startsWith('#') ? c : `#${c}`;
  if (/^#(0+|f+)$/i.test(s.replace(/^#/, ''))) return '#3a4250';
  return s;
}

function Loading() {
  return (
    <div className="space-y-3 animate-pulse">
      {[1, 2, 3].map((i) => (
        <div key={i} className="card p-4">
          <div className="h-3 w-2/3 bg-[color:var(--color-surface-2)] rounded" />
          <div className="mt-3 h-2 w-full bg-[color:var(--color-surface-2)] rounded" />
          <div className="mt-1 h-2 w-3/4 bg-[color:var(--color-surface-2)] rounded" />
        </div>
      ))}
    </div>
  );
}

function QuietIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 8v5M12 16.5v.01" />
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m5 12 5 5L20 7" />
    </svg>
  );
}
