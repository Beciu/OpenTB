import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, type Translate } from '../lib/i18n';
import {
  EXPIRED_SHOWN_MS, SMS_KINDS, appCanSend, appSmsStatus, forgetIfNeverLeft, sendFromApp, smsHref,
  timeLeft, useSmsTickets, visitVerdict, type SmsCode, type SmsPending, type SmsTicket,
} from '../lib/smsTicket';

// The SMS tickets' timers and the question after a visit to the SMS app
// (lib/smsTicket says how OpenTB tells a sent SMS from a slip of the
// finger without reading any message).

export const SMS_KIND_NAME: Record<SmsCode, string> = {
  C: 'One journey',
  AB1: '24-hour pass',
  AB3: '72-hour pass',
  AB7: '7-day pass',
};

/** The time now, again every `ms` while `on`. */
export function useNow(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [on, ms]);
  return now;
}

/** "47:12", "3 h 05", "2 d 5 h": the time left, short, for the map button. */
export function shortLeft(ms: number, t: Translate): string {
  const { d, h, m, s } = timeLeft(ms);
  if (d > 0) return t('{d} d {h} h', { d, h });
  if (h > 0) return t('{h} h {m}', { h, m: String(m).padStart(2, '0') });
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** The tickets still valid, soonest to end first. */
export function useActiveTickets(now: number): SmsTicket[] {
  const tickets = useSmsTickets((s) => s.tickets);
  return tickets.filter((x) => x.until > now).sort((a, b) => a.until - b.until);
}

/** Whether the last tap waits for an answer from the rider. */
export function useSmsQuestion(): boolean {
  const p = useSmsTickets((s) => s.pending);
  if (!p) return false;
  if (p.via === 'app') return p.app?.state === 'failed' || p.app?.state === 'sent' || p.app?.state === 'delivered' || p.app?.state === 'unknown';
  return visitVerdict(p) !== 'away';
}

/**
 * Starts buying `text` (a code, or "AB3 DA"): in the app that can, the app
 * sends it after its own dialog; otherwise the SMS app opens with it.
 * Returns the link to follow, if any.
 */
export function startSms(code: SmsCode, text: string): string | null {
  const { start } = useSmsTickets.getState();
  if (appCanSend()) {
    sendFromApp(start(code, text, 'app'));
    return null;
  }
  const p = start(code, text, 'messages');
  forgetIfNeverLeft(p.id);
  return smsHref(text);
}

/** Every ticket, running or just ended, and the question if there is one. */
export function SmsTicketsSection({ t }: { t: Translate }) {
  const pending = useSmsTickets((s) => s.pending);
  const tickets = useSmsTickets((s) => s.tickets);
  const prune = useSmsTickets((s) => s.prune);
  const now = useNow(tickets.length > 0 || pending != null);
  useEffect(() => { prune(); }, [now, prune]);
  // A new question is brought into view: the list may be scrolled down
  // to the codes the rider tapped.
  const asking = useSmsQuestion();
  const top = useRef<HTMLDivElement>(null);
  const askedKey = asking && pending ? `${pending.id}:${pending.app?.state ?? ''}:${pending.backAt ?? ''}` : '';
  useEffect(() => {
    if (askedKey) top.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [askedKey]);
  const shown = tickets.filter((x) => x.until + EXPIRED_SHOWN_MS > now).sort((a, b) => a.until - b.until);
  if (!pending && shown.length === 0) return null;
  return (
    <div ref={top} className="space-y-2 scroll-mt-20">
      {pending && <SmsQuestion p={pending} t={t} />}
      {shown.map((x) => <TicketTimer key={x.id} ticket={x} now={now} t={t} />)}
    </div>
  );
}

// ---- The question ----------------------------------------------------------

function SmsQuestion({ p, t }: { p: SmsPending; t: Translate }) {
  const { update, drop, issue } = useSmsTickets.getState();
  const kind = SMS_KINDS[p.code];
  // The first SMS of a pass that STB asks to confirm with "<code> DA".
  const firstStep = kind.confirm && !/\sDA$/.test(p.text);

  // The app's progress, asked while it may still change.
  const appState = p.app?.state;
  const settled = appState === 'cancelled' || appState === 'failed' || appState === 'delivered' || appState === 'unknown';
  useEffect(() => {
    if (p.via !== 'app' || settled) return;
    const poll = () => {
      if (document.visibilityState !== 'visible') return;
      const st = appSmsStatus(p.id);
      const cur = useSmsTickets.getState().pending;
      if (!st || cur?.id !== p.id) return;
      if (st.state === cur.app?.state && st.error === cur.app?.error) return;
      if (st.state === 'cancelled') { drop(); return; }
      if (st.state === 'messages') {
        // The app opened the SMS app instead: from here it's a visit.
        update({ via: 'messages', app: st, leftAt: cur.leftAt ?? Date.now() });
        return;
      }
      if ((st.state === 'sent' || st.state === 'delivered') && !firstStep) {
        issue(st.state, st.at);
        if (st.state === 'sent') followDelivery(p.id);
        return;
      }
      update({ app: st });
    };
    poll();
    const id = setInterval(poll, 1000);
    return () => clearInterval(id);
  }, [p.via, p.id, settled, firstStep, update, drop, issue]);

  if (p.via === 'app') {
    if (!appState || appState === 'asking') return <Note>{t('Answer OpenTB’s question to send the SMS.')}</Note>;
    if (appState === 'sending') return <Note>{t('Sending the SMS…')}</Note>;
    if (appState === 'failed') {
      return (
        <Card tone="warn" title={t('The SMS wasn’t sent')} text={failText(p.app?.error, t)}>
          <Btn primary onClick={() => sendFromApp(useSmsTickets.getState().start(p.code, p.text, 'app'))}>{t('Try again')}</Btn>
          <a className={btnCls(false)} href={smsHref(p.text)} onClick={() => { const n = useSmsTickets.getState().start(p.code, p.text, 'messages'); forgetIfNeverLeft(n.id); }}>{t('Use the SMS app')}</a>
          <Btn onClick={drop}>{t('Close')}</Btn>
        </Card>
      );
    }
    if ((appState === 'sent' || appState === 'delivered') && firstStep) {
      return <ConfirmStep p={p} t={t} sentByApp />;
    }
    if (appState === 'unknown') return firstStep ? <ConfirmStep p={p} t={t} /> : <AskArrived p={p} t={t} />;
    return null;
  }

  const verdict = visitVerdict(p);
  if (verdict === 'away') return null;
  if (verdict === 'quick') {
    const secs = Math.max(1, Math.round(((p.backAt ?? 0) - (p.leftAt ?? 0)) / 1000));
    return (
      <Card title={t('No ticket started')} text={t('You were back after {s} s, so the SMS was most likely not sent.', { s: secs })}>
        <Btn onClick={() => update({ backAt: (p.leftAt ?? 0) + 60_000 })}>{t('I did send it')}</Btn>
        <Btn primary onClick={drop}>{t('OK')}</Btn>
      </Card>
    );
  }
  const q = firstStep ? <ConfirmStep p={p} t={t} /> : <AskArrived p={p} t={t} />;
  // The app asked Android for the SMS permission and didn't get it, so
  // the SMS app opened instead: say how to let the app send next time.
  if (p.app?.error !== 'denied') return q;
  return (
    <>
      <Note>{t('Android didn’t let OpenTB send SMS, so your SMS app opened instead. To let OpenTB send them: Settings › Apps › OpenTB › ⋮ › Allow restricted settings (on Android 15 and newer), then Permissions › SMS › Allow.')}</Note>
      {q}
    </>
  );
}

function AskArrived({ p, t }: { p: SmsPending; t: Translate }) {
  const { update, drop, issue } = useSmsTickets.getState();
  if (p.waiting) {
    return (
      <Card title={t('Waiting for STB’s SMS')} text={t('It usually comes within a minute. Tap below when it arrives; the timer counts from when you went to send it.')}>
        <Btn primary onClick={() => issue('confirmed')}>{t('It arrived')}</Btn>
        <Btn onClick={drop}>{t('It didn’t come')}</Btn>
      </Card>
    );
  }
  return (
    <Card title={t('Did STB’s confirmation SMS arrive?')} text={t('OpenTB doesn’t read your messages. Tell it, and it shows how long the ticket is valid.')}>
      <Btn primary onClick={() => issue('confirmed')}>{t('Yes, start the timer')}</Btn>
      <Btn onClick={() => update({ waiting: true })}>{t('Not yet')}</Btn>
      <Btn onClick={drop}>{t('I didn’t send it')}</Btn>
    </Card>
  );
}

// STB answers the first SMS of a 72-hour or 7-day pass by asking for
// "<code> DA"; the pass starts with that one.
function ConfirmStep({ p, t, sentByApp }: { p: SmsPending; t: Translate; sentByApp?: boolean }) {
  const { drop } = useSmsTickets.getState();
  const text = `${p.code} DA`;
  const next = () => startSms(p.code, text);
  return (
    <Card
      title={sentByApp ? t('Sent. Now confirm it') : t('Now confirm it')}
      text={t('STB replies asking you to confirm. Send {text} once its SMS arrives; the pass starts with that.', { text })}
    >
      {appCanSend()
        ? <Btn primary onClick={next}>{t('Send {text}', { text })}</Btn>
        : <a className={btnCls(true)} href={smsHref(text)} onClick={(e) => { const h = next(); if (!h) e.preventDefault(); }}>{t('Write {text}', { text })}</a>}
      <Btn onClick={drop}>{t('Cancel')}</Btn>
    </Card>
  );
}

// After the app's "sent", the network's delivery report may follow: the
// ticket then counts from that moment instead.
function followDelivery(id: string): void {
  let n = 0;
  const tick = setInterval(() => {
    n++;
    const st = document.visibilityState === 'visible' ? appSmsStatus(id) : null;
    if (st?.state === 'delivered' && st.at) {
      const s = useSmsTickets.getState();
      const tk = s.tickets.find((x) => x.id === id);
      if (tk && st.at > tk.from && st.at <= Date.now()) {
        s.setStart(id, st.at);
        useSmsTickets.setState((cur) => ({ tickets: cur.tickets.map((x) => (x.id === id ? { ...x, how: 'delivered' } : x)) }));
      }
    }
    if (st?.state === 'delivered' || st?.state === 'failed' || n >= 180) clearInterval(tick);
  }, 1000);
}

function failText(error: string | undefined, t: Translate): string {
  switch (error) {
    case 'no-service': return t('The phone has no mobile signal right now.');
    case 'radio-off': return t('The phone’s mobile network is off (airplane mode?).');
    case 'short-code-blocked': return t('Android blocked messages to {number}. Allow them when it asks, or use the SMS app.', { number: '7458' });
    case 'no-phone': return t('This device can’t send SMS.');
    default: return t('Android couldn’t send it, so it never reached STB and no ticket was bought.');
  }
}

// ---- A ticket's timer --------------------------------------------------------

function TicketTimer({ ticket, now, t }: { ticket: SmsTicket; now: number; t: Translate }) {
  const locale = useLocale();
  const { remove, setStart } = useSmsTickets.getState();
  const [editing, setEditing] = useState(false);
  const left = ticket.until - now;
  const expired = left <= 0;
  const total = SMS_KINDS[ticket.code].ms;
  const sameDay = new Date(ticket.until).toDateString() === new Date(now).toDateString();
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const until = sameDay ? clock.format(ticket.until) : day.format(ticket.until);
  const from = clock.format(ticket.from);
  const soon = !expired && left < Math.min(10 * 60_000, total * 0.15);
  const basis = ticket.how === 'delivered'
    ? t('Counted from {time}, when your SMS reached STB.', { time: from })
    : ticket.how === 'sent'
      ? t('Counted from {time}, when your phone sent the SMS.', { time: from })
      : t('Counted from {time}, when you went to send it.', { time: from });

  return (
    <div className={`card p-3 space-y-2 ${expired ? 'opacity-70' : ''}`}>
      <div className="flex items-start gap-3">
        <span className="shrink-0 w-14 text-center text-[20px] font-bold text-[color:var(--color-primary)]">{ticket.code}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">{t(SMS_KIND_NAME[ticket.code])}</p>
          <p className="text-[12px] text-[color:var(--color-text-3)]">
            {expired ? t('Expired at {time}', { time: until }) : t('Valid until {time}', { time: until })}
          </p>
        </div>
        <p
          className={`shrink-0 text-[22px] font-bold tabular-nums ${expired ? 'text-[color:var(--color-text-3)]' : soon ? 'text-[color:var(--color-warn)]' : 'text-[color:var(--color-text-1)]'}`}
          aria-live="off"
        >
          {expired ? '0:00' : longLeft(left, t)}
        </p>
      </div>
      <div className="h-1.5 rounded-full bg-[color:var(--color-surface-2)] overflow-hidden" aria-hidden>
        <div
          className={`h-full rounded-full ${soon ? 'bg-[color:var(--color-warn)]' : 'bg-[color:var(--color-primary)]'}`}
          style={{ width: `${Math.max(0, Math.min(100, (left / total) * 100))}%` }}
        />
      </div>
      <p className="text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
        {basis}{' '}
        {ticket.how === 'confirmed' && !expired && t('The real ticket may last a little longer, never less.')}
      </p>
      {editing ? (
        <label className="flex items-center gap-2 text-[13px] text-[color:var(--color-text-2)]">
          {t('Time in STB’s SMS')}
          <input
            type="time"
            defaultValue={clockValue(ticket.from)}
            onChange={(e) => {
              const at = fromClock(e.target.value, now);
              if (at != null && at <= now && now - at < total) setStart(ticket.id, at);
            }}
            className="rounded-md px-2 py-1 bg-[color:var(--color-surface-2)] text-[color:var(--color-text-1)] border border-[color:var(--color-line)]"
          />
          <button type="button" onClick={() => setEditing(false)} className="ml-auto font-semibold text-[color:var(--color-primary)]">{t('Done')}</button>
        </label>
      ) : (
        <div className="flex items-center gap-4 text-[13px] font-semibold">
          {!expired && (
            <button type="button" onClick={() => setEditing(true)} className="text-[color:var(--color-primary)]">
              {t('Set the time from STB’s SMS')}
            </button>
          )}
          <button type="button" onClick={() => remove(ticket.id)} className="ml-auto text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)]">
            {t('Remove')}
          </button>
        </div>
      )}
    </div>
  );
}

function longLeft(ms: number, t: Translate): string {
  const { d, h, m, s } = timeLeft(ms);
  if (d > 0) return t('{d} d {h} h', { d, h });
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const clockValue = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// "14:32" → today at 14:32, or yesterday's if that is still to come.
function fromClock(v: string, now: number): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const d = new Date(now);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() > now) d.setDate(d.getDate() - 1);
  return d.getTime();
}

// ---- Pieces ----------------------------------------------------------------

function Card({ title, text, tone, children }: { title: string; text: string; tone?: 'warn'; children: ReactNode }) {
  return (
    <div
      role="status"
      className={`card p-3 space-y-2 border ${tone === 'warn' ? 'border-[color:var(--color-warn)]' : 'border-[color:var(--color-primary)]'}`}
    >
      <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">{title}</p>
      <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">{text}</p>
      <div className="flex flex-wrap gap-2 pt-1">{children}</div>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p role="status" className="card p-3 text-[13px] text-[color:var(--color-text-2)]">{children}</p>;
}

const btnCls = (primary: boolean) => `
  inline-flex items-center justify-center min-h-[40px] rounded-full px-4 text-[13px] font-semibold
  ${primary
    ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] hover:brightness-110'
    : 'border border-[color:var(--color-line)] text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface-2)]'}
`;

function Btn({ primary = false, onClick, children }: { primary?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className={btnCls(primary)}>{children}</button>;
}
