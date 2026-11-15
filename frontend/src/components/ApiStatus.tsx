import { useEffect, useState } from 'react';
import { fetchApiStatus, type ApiOutage, type ApiStatus } from '../api';
import { useLang, useT } from '../lib/i18n';

// Settings → API status (admins): whether info.stb, mo-bi and the GTFS
// feed answer right now (backend upstreamHealth), and every outage the
// source watch saw (backend services/sourceWatch), newest first.

const REFRESH_MS = 30_000;
const NAMES = { info_stb: 'info.stb', mo_bi: 'mo-bi', gtfs: 'GTFS' } as const;

export function ApiStatusPage() {
  const t = useT();
  const lang = useLang();
  const [data, setData] = useState<ApiStatus | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    // The first load always; the refreshes only while the page shows.
    const load = (first = false) => {
      if (!first && document.hidden) return;
      fetchApiStatus(ac.signal).then((d) => { setData(d); setFailed(false); }).catch(() => !ac.signal.aborted && setFailed(true));
    };
    load(true);
    const id = setInterval(load, REFRESH_MS);
    return () => { ac.abort(); clearInterval(id); };
  }, []);

  const locale = lang === 'ro' ? 'ro-RO' : 'en-GB';
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });
  const when = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });

  if (!data) {
    return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{failed ? t('Only for devices on the server’s own network.') : t('Loading…')}</p>;
  }

  const verdict = (o: ApiOutage) => {
    if (!o.verdict) return null;
    const other = o.feed === 'info_stb' ? 'mo-bi' : 'info.stb';
    const v = o.verdict === 'kept working' ? 'kept working' : o.verdict === 'went down too' ? 'went down too' : 'partly worked';
    return t(`${other} ${v}`);
  };

  const outageRow = (o: ApiOutage, i: number) => (
    <li key={`${o.feed}-${o.started}-${i}`} className="px-4 py-3 space-y-0.5">
      <p className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
        <span className="font-semibold text-[color:var(--color-text-1)]">{NAMES[o.feed]}</span>
        <span className="text-[color:var(--color-text-2)]">
          {when.format(new Date(o.started))}
          {o.ended ? ` – ${time.format(new Date(o.ended))}` : ''}
        </span>
        {o.ended
          ? <span className="text-[color:var(--color-text-3)]">{t('{n} min', { n: o.minutes })}</span>
          : <span className="font-semibold text-[#FF2D2D] [[data-theme=light]_&]:text-[#D90F0F]">{t('Going on')}</span>}
      </p>
      {o.state === 'frozen' && <p className="text-[12px] text-[color:var(--color-text-2)]">{t('Frozen (answers, nothing moves)')}</p>}
      {verdict(o) && <p className="text-[12px] text-[color:var(--color-text-2)]">{verdict(o)}</p>}
      {o.error && <p className="text-[11px] break-words text-[color:var(--color-text-3)]">{o.error}</p>}
    </li>
  );

  return (
    <div className="space-y-4">
      <section className="space-y-1.5">
        <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">{t('Right now')}</h2>
        <ul className="card divide-y divide-[color:var(--color-line-soft)]">
          {(['info_stb', 'mo_bi', 'gtfs'] as const).map((k) => {
            const h = data.now[k];
            const down = !h.healthy;
            return (
              <li key={k} className="px-4 py-3 flex items-start gap-3">
                <span
                  aria-hidden
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${down ? 'bg-[#FF2D2D]' : 'bg-[color:var(--color-ok)]'}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
                    <span className="font-semibold text-[color:var(--color-text-1)]">{NAMES[k]}</span>
                    <span className={down ? 'font-semibold text-[#FF2D2D] [[data-theme=light]_&]:text-[#D90F0F]' : 'text-[color:var(--color-ok)]'}>
                      {down ? t('Down') : t('Works')}
                    </span>
                  </p>
                  <p className="text-[12px] text-[color:var(--color-text-3)]">
                    {h.last_success_at ? t('Last answer {time}', { time: when.format(new Date(h.last_success_at)) }) : t('Not asked yet')}
                  </p>
                  {down && h.last_error && <p className="text-[11px] break-words text-[color:var(--color-text-3)]">{h.last_error}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="space-y-1.5">
        <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">{t('Outages')}</h2>
        {data.ongoing.length + data.outages.length === 0 ? (
          <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{t('No outages seen yet.')}</p>
        ) : (
          <ul className="card divide-y divide-[color:var(--color-line-soft)]">
            {[...data.ongoing, ...data.outages].map(outageRow)}
          </ul>
        )}
        <p className="px-1 text-[11px] text-[color:var(--color-text-3)]">
          {t('Outages are checked once a minute, when nobody is using the app. The list keeps the last 50.')}
        </p>
      </section>
    </div>
  );
}
