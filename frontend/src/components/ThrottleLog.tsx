import { useEffect, useState } from 'react';
import { fetchThrottleLog, type ThrottleLog as Log } from '../api';
import { KIND_LABEL, deviceKind } from '../lib/admin';
import { useLang, useT, type Translate } from '../lib/i18n';

// Settings → info.stb limits: every time info.stb throttled this server
// (backend services/throttleLog), for the server's owner. Only devices on
// the server's own network (lib/admin) see the page. A search box narrows
// the devices and the throttles to the devices whose names match.

const REFRESH_MS = 30_000;

// "Tabletă Școală" and "tableta scoala" match: case, Romanian letters and
// punctuation set aside.
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();

// In "Leave out", remembered on this device: the devices marked ✗, and the
// one marked ✓ (followed alone: every other device is left out; the ✗
// marks come back when the ✓ is taken off).
const HIDE_KEY = 'opentb-throttle-hide';
const ONLY_KEY = 'opentb-throttle-only';
const readHidden = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(HIDE_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }
  catch { return []; }
};

export function ThrottleLog() {
  const t = useT();
  const lang = useLang();
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState(false);
  // A change (a day, a device left out) is loading: shown, so a slow
  // answer doesn't look like a tap that did nothing.
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(50);
  const [q, setQ] = useState('');
  const [hidden, setHidden] = useState<string[]>(readHidden);
  const [only, setOnly] = useState<string | null>(() => { try { return localStorage.getItem(ONLY_KEY); } catch { return null; } });
  const toggleOnly = (id: string) => setOnly((o) => {
    const next = o === id ? null : id;
    try { if (next) localStorage.setItem(ONLY_KEY, next); else localStorage.removeItem(ONLY_KEY); } catch { /* not remembered */ }
    return next;
  });
  const toggleHidden = (id: string) => setHidden((h) => {
    const next = h.includes(id) ? h.filter((x) => x !== id) : [...h, id];
    try { localStorage.setItem(HIDE_KEY, JSON.stringify(next)); } catch { /* private window: not remembered */ }
    return next;
  });

  // Days picked under "By day" (YYYY-MM-DD): the totals add them up and the
  // device and throttle lists keep only them. None picked: today, every day.
  const [days, setDays] = useState<string[]>([]);
  const toggleDay = (day: string) => { setDays((ds) => (ds.includes(day) ? ds.filter((d) => d !== day) : [...ds, day])); setShown(50); };
  const daysKey = days.join(',');

  useEffect(() => {
    let live = true;
    const load = () => fetchThrottleLog(300, hidden, only, daysKey ? daysKey.split(',') : [])
      .then((l) => { if (live) { setLog(l); setFailed(false); } })
      .catch(() => live && setFailed(true))
      .finally(() => live && setBusy(false));
    setBusy(true);
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => { live = false; clearInterval(id); };
  }, [hidden, only, daysKey]);

  if (!log) {
    return (
      <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">
        {failed ? t('Only for devices on the server’s own network.') : t('Loading…')}
      </p>
    );
  }

  const locale = lang === 'ro' ? 'ro-RO' : 'en-GB';
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Bucharest' });
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
  const dayLabel = (day: string) => date.format(new Date(`${day}T12:00:00Z`));
  const n = (x: number) => x.toLocaleString(lang);
  // Each device says what it uses: the Android app (APK) or a browser (PWA).
  const who = (d: { id: string; name: string | null }) => {
    if (d.id === 'server') return t('The server itself');
    if (d.id === 'no-device') return t('Programs without a device id (e.g. the LED board)');
    const kind = deviceKind(d.id);
    return (d.name ?? t('Unnamed device ({id})', { id: d.id.slice(-6) })) + (kind ? ` · ${KIND_LABEL[kind]}` : '');
  };
  const want = fold(q);
  const matches = (d: { id: string; name: string | null }) => !want || fold(who(d)).includes(want);
  const out = (id: string) => (only ? id !== only : hidden.includes(id));
  const devices = log.by_device.filter((d) => !out(d.id) && matches(d));
  const events = want ? log.events.filter((e) => e.devices.some(matches)) : log.events;
  const pickedDays = log.by_day.filter((d) => days.includes(d.day));
  const sum = days.length
    ? pickedDays.reduce((s, d) => ({ total: s.total + d.total, paused: s.paused + d.paused, failed: s.failed + d.failed }), { total: 0, paused: 0, failed: 0 })
    : log.today;
  const sumTitle = days.length === 0 ? t('Today')
    : days.length === 1 ? dayLabel(days[0])
      : t('{n} days picked', { n: days.length });

  return (
    <>
      {busy && (
        <div role="status" className="sticky top-2 z-10 mx-auto w-fit flex items-center gap-2 px-3 py-1.5 rounded-full bg-[color:var(--color-surface-2)] border border-[color:var(--color-line)] shadow text-[13px] font-semibold">
          <span aria-hidden className="w-4 h-4 rounded-full border-2 border-[color:var(--color-line)] border-t-[color:var(--color-primary)] animate-spin" />
          {t('Loading…')}
        </div>
      )}
      <p className="px-1 text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
        {t('info.stb gives each token a budget of calls. When it runs out, info.stb refuses the next call (a throttle); OpenTB gets a new token and carries on, or, if that is refused too, pauses every call for a while. Kept for the last {days} days.', { days: log.kept_days })}
      </p>

      <Section title={sumTitle}>
        <div className="grid grid-cols-3 divide-x divide-[color:var(--color-line-soft)]">
          <Stat value={n(sum.total)} label={t(sum.total === 1 ? 'throttle' : 'throttles')} />
          <Stat value={n(sum.paused)} label={t('with a pause')} />
          <Stat value={n(sum.failed)} label={t(sum.failed === 1 ? 'call lost' : 'calls lost')} />
        </div>
      </Section>

      <Section title={t('By day')}>
        {log.by_day.length === 0 && <Empty t={t} />}
        {log.by_day.length > 0 && (
          <p className="flex items-center justify-between gap-3 px-4 pt-2.5 pb-1 text-[12px] text-[color:var(--color-text-3)]">
            <span>{t('Tap one or more days to see only them.')}</span>
            {days.length > 0 && (
              <button type="button" onClick={() => { setDays([]); setShown(50); }} className="shrink-0 font-semibold text-[color:var(--color-primary)] hover:underline">
                {t('All days')}
              </button>
            )}
          </p>
        )}
        {log.by_day.map((d) => {
          const on = days.includes(d.day);
          return (
            <button
              key={d.day}
              type="button"
              aria-pressed={on}
              onClick={() => toggleDay(d.day)}
              className={`w-full flex items-center justify-between gap-3 px-4 min-h-[44px] text-left text-[13px] transition-colors hover:bg-[color:var(--color-surface-2)] ${on ? 'bg-[color:var(--color-surface-2)]' : ''}`}
            >
              <span className="flex items-center gap-2.5 text-[color:var(--color-text-1)]">
                <span
                  aria-hidden
                  className="w-5 h-5 shrink-0 rounded-[6px] border-2 grid place-items-center"
                  style={on ? { background: 'var(--color-primary)', borderColor: 'var(--color-primary)', color: 'var(--color-primary-ink)' } : { borderColor: 'var(--color-line)' }}
                >
                  {on && (
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3.2 3L13 4.5" /></svg>
                  )}
                </span>
                <span className={on ? 'font-semibold' : ''}>{dayLabel(d.day)}</span>
              </span>
              <span className="tabular-nums text-[color:var(--color-text-2)]">
                {t(d.total === 1 ? '{n} throttle' : '{n} throttles', { n: n(d.total) })}
                {d.paused > 0 && <span className="text-[color:var(--color-warn)]"> · {t('{n} paused', { n: n(d.paused) })}</span>}
              </span>
            </button>
          );
        })}
      </Section>

      {log.by_device.length > 0 && (
        <Section title={t('Leave out')}>
          <p className="px-4 pt-2.5 pb-1 text-[12px] text-[color:var(--color-text-3)]">
            {t('✓ follows only that device: every other one is left out. ✗ hides a device’s throttles, if only it was in them, and its calls in the others.')}
          </p>
          {log.by_device.map((d) => {
            const on = only === d.id;
            const x = out(d.id);
            return (
              <div key={d.id} className={`flex items-center gap-2 px-4 min-h-[48px] text-[13px] ${x ? 'opacity-60' : ''}`}>
                <MarkButton kind="check" active={on} onClick={() => toggleOnly(d.id)}
                  label={on ? t('Stop following only {name}', { name: who(d) }) : t('Follow only {name}', { name: who(d) })} />
                <MarkButton kind="x" active={x} disabled={!!only} onClick={() => toggleHidden(d.id)}
                  label={x ? t('Show {name} again', { name: who(d) }) : t('Leave out {name}', { name: who(d) })} />
                <span className="ml-1 min-w-0 flex-1 break-words text-[color:var(--color-text-1)]">{who(d)}</span>
                <span className="shrink-0 tabular-nums text-[12px] text-[color:var(--color-text-3)]">
                  {t(d.throttles === 1 ? 'in {n} throttle' : 'in {n} throttles', { n: n(d.throttles) })}
                </span>
              </div>
            );
          })}
        </Section>
      )}

      <label className="
        flex items-center gap-2 px-3 min-h-[44px]
        rounded-[var(--radius-xl)] bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        focus-within:border-[color:var(--color-primary)]
      ">
        <input
          type="search"
          value={q}
          onChange={(e) => { setQ(e.target.value); setShown(50); }}
          placeholder={t('Search device names')}
          aria-label={t('Search device names')}
          enterKeyHint="search"
          autoComplete="off"
          className="flex-1 min-w-0 bg-transparent text-[14px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button type="button" onClick={() => setQ('')} aria-label={t('Clear')}
            className="shrink-0 text-[12px] font-semibold text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)]">
            {t('Clear')}
          </button>
        )}
      </label>

      <Section title={t('Devices whose calls came before a throttle')}>
        {devices.length === 0 && (want
          ? <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('No device matches “{q}”.', { q: q.trim() })}</p>
          : <Empty t={t} />)}
        {devices.map((d) => (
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
        {events.length === 0 && <Empty t={t} />}
        {events.slice(0, shown).map((e, i) => (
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
        {events.length > shown && (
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

// ✓ (followed alone) or ✗ (left out): filled when on. While one device is
// followed, the ✗ marks only show who is left out and can't be changed.
function MarkButton({ kind, active, disabled, onClick, label }: { kind: 'check' | 'x'; active: boolean; disabled?: boolean; onClick: () => void; label: string }) {
  const tone = kind === 'check' ? 'var(--color-ok)' : 'var(--color-danger)';
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="shrink-0 w-9 h-9 rounded-full grid place-items-center border-2 transition-colors disabled:cursor-default"
      style={active
        ? { background: tone, borderColor: tone, color: '#fff' }
        : { borderColor: 'var(--color-line)', color: 'var(--color-text-3)' }}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {kind === 'check' ? <path d="M3 8.5l3.2 3L13 4.5" /> : <path d="M4 4l8 8M12 4l-8 8" />}
      </svg>
    </button>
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
