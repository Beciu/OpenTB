import { useEffect, useState } from 'react';
import { fetchThrottleLog, type ThrottleLog as Log } from '../api';
import { useLang, useT, type Translate } from '../lib/i18n';

// Settings → info.stb limits: every time info.stb throttled this server
// (backend services/throttleLog), for the server's owner. Only admin
// devices (lib/admin) see the page.

const REFRESH_MS = 30_000;

export function ThrottleLog() {
  const t = useT();
  const lang = useLang();
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(50);

  useEffect(() => {
    let live = true;
    const load = () => fetchThrottleLog(300)
      .then((l) => { if (live) { setLog(l); setFailed(false); } })
      .catch(() => live && setFailed(true));
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => { live = false; clearInterval(id); };
  }, []);

  if (!log) {
    return (
      <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">
        {failed ? t('Only for admin devices on the server’s own network.') : t('Loading…')}
      </p>
    );
  }

  const locale = lang === 'ro' ? 'ro-RO' : 'en-GB';
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Bucharest' });
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
  const dayLabel = (day: string) => date.format(new Date(`${day}T12:00:00Z`));
  const n = (x: number) => x.toLocaleString(lang);
  const who = (d: { id: string; name: string | null }) =>
    d.id === 'server' ? t('The server itself') : d.name ?? t('Unnamed device ({id})', { id: d.id.slice(-6) });

  return (
    <>
      <p className="px-1 text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
        {t('info.stb gives each token a budget of calls. When it runs out, info.stb refuses the next call (a throttle); OpenTB gets a new token and carries on, or, if that is refused too, pauses every call for a while. Kept for the last {days} days.', { days: log.kept_days })}
      </p>

      <Section title={t('Today')}>
        <div className="grid grid-cols-3 divide-x divide-[color:var(--color-line-soft)]">
          <Stat value={n(log.today.total)} label={t(log.today.total === 1 ? 'throttle' : 'throttles')} />
          <Stat value={n(log.today.paused)} label={t('with a pause')} />
          <Stat value={n(log.today.failed)} label={t(log.today.failed === 1 ? 'call lost' : 'calls lost')} />
        </div>
      </Section>

      <Section title={t('By day')}>
        {log.by_day.length === 0 && <Empty t={t} />}
        {log.by_day.map((d) => (
          <div key={d.day} className="flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
            <span className="text-[color:var(--color-text-1)]">{dayLabel(d.day)}</span>
            <span className="tabular-nums text-[color:var(--color-text-2)]">
              {t(d.total === 1 ? '{n} throttle' : '{n} throttles', { n: n(d.total) })}
              {d.paused > 0 && <span className="text-[color:var(--color-warn)]"> · {t('{n} paused', { n: n(d.paused) })}</span>}
            </span>
          </div>
        ))}
      </Section>

      <Section title={t('Devices whose calls came before a throttle')}>
        {log.by_device.length === 0 && <Empty t={t} />}
        {log.by_device.map((d) => (
          <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[13px]">
            <span className="min-w-0 break-words text-[color:var(--color-text-1)]">{who(d)}</span>
            <span className="shrink-0 text-right tabular-nums text-[12px] text-[color:var(--color-text-2)]">
              {t(d.throttles === 1 ? 'in {n} throttle' : 'in {n} throttles', { n: n(d.throttles) })}
              <span className="block text-[color:var(--color-text-3)]">{t(d.calls === 1 ? '{n} call' : '{n} calls', { n: n(d.calls) })}</span>
            </span>
          </div>
        ))}
      </Section>

      <Section title={t('Every throttle, newest first')}>
        {log.events.length === 0 && <Empty t={t} />}
        {log.events.slice(0, shown).map((e, i) => (
          <div key={`${e.at}-${i}`} className="px-4 py-2.5 space-y-1">
            <p className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="font-semibold tabular-nums text-[color:var(--color-text-1)]">
                {time.format(new Date(e.at))} <span className="font-normal text-[color:var(--color-text-3)]">{date.format(new Date(e.at))}</span>
              </span>
              <span className={`shrink-0 text-[12px] font-semibold ${e.kind === 'paused' || e.failed ? 'text-[color:var(--color-warn)]' : 'text-[color:var(--color-text-2)]'}`}>
                {e.kind === 'paused'
                  ? t('Paused {s} s', { s: Math.round(e.pause_ms / 1000) })
                  : t('New token')}
                {e.failed && ` · ${t('call lost')}`}
              </span>
            </p>
            <p className="text-[12px] text-[color:var(--color-text-2)]">
              {t('After {a} calls on the token; {b} calls in the minute before', { a: n(e.calls_on_token), b: n(e.calls_last_minute) })}
            </p>
            {e.devices.length > 0 && (
              <p className="text-[12px] text-[color:var(--color-text-3)] break-words">
                {e.devices.map((d) => `${who(d)} (${n(d.calls)})`).join(', ')}
              </p>
            )}
            <p className="text-[11px] text-[color:var(--color-text-3)] break-all">{e.url}</p>
          </div>
        ))}
        {log.events.length > shown && (
          <button
            type="button"
            onClick={() => setShown((s) => s + 100)}
            className="w-full px-4 py-2.5 text-[13px] font-semibold text-[color:var(--color-primary)] hover:bg-[color:var(--color-surface-2)]"
          >
            {t('Show more')}
          </button>
        )}
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">{title}</h2>
      <div className="card divide-y divide-[color:var(--color-line-soft)]">{children}</div>
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="px-3 py-3 text-center">
      <p className="text-[20px] font-bold tabular-nums text-[color:var(--color-text-1)]">{value}</p>
      <p className="text-[11px] text-[color:var(--color-text-3)]">{label}</p>
    </div>
  );
}

function Empty({ t }: { t: Translate }) {
  return <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('None yet')}</p>;
}
