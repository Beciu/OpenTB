// Ticket office / ticket machine detail panel. Order, top to bottom:
// what and where (kind, name, address), whether you can buy a ticket
// right now, the weekly hours with today highlighted, then accessibility
// when info.stb reports it.

import { useEffect, useState } from 'react';
import type { OpeningHours, TicketOffice } from '../types';
import { useT, type Translate } from '../lib/i18n';
import { TicketIcon } from './TicketsPanel';

type Props = {
  office: TicketOffice;
  onClose: () => void;
  // Opens the ways to buy a ticket (TicketsPanel).
  onBuyTicket: () => void;
};

type Day = 'weekday' | 'saturday' | 'sunday';

const DAY_ROWS: Array<{ day: Day; label: string }> = [
  { day: 'weekday', label: 'Monday to Friday' },
  { day: 'saturday', label: 'Saturday' },
  { day: 'sunday', label: 'Sunday' },
];

// "on Monday" rather than "Monday" so the translation can carry the
// preposition a language needs ("luni", "on Monday").
const WEEKDAY_ON = [
  'on Sunday', 'on Monday', 'on Tuesday', 'on Wednesday',
  'on Thursday', 'on Friday', 'on Saturday',
];

// Opening hours are local to Bucharest whatever the viewer's timezone.
const _nowFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Bucharest',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function bucharestNow(): { weekday: number; minutes: number } {
  const parts = Object.fromEntries(_nowFmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return {
    weekday: WEEKDAY_INDEX[parts.weekday as string] ?? 0,
    minutes: (parseInt(parts.hour as string, 10) % 24) * 60 + parseInt(parts.minute as string, 10),
  };
}

function dayOf(weekday: number): Day {
  return weekday === 0 ? 'sunday' : weekday === 6 ? 'saturday' : 'weekday';
}

// "06:00-20:00" → [360, 1200]. Null when closed or in an unknown shape.
function parseHours(h: OpeningHours): [number, number] | null {
  const m = h ? /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(h) : null;
  if (!m) return null;
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
}

const isNonStop = (h: OpeningHours) => h === '00:00-24:00';

function formatHours(h: OpeningHours, t: Translate): string {
  if (h == null) return t('Closed');
  if (isNonStop(h)) return t('Open 24 hours');
  // A hyphen between two times reads the same in both languages.
  return h.replace('-', ' - ');
}

type Status = { text: string; tone: 'ok' | 'danger' | 'muted' };

function currentStatus(hours: TicketOffice['hours'], t: Translate): Status {
  if (!hours) return { text: t('Opening hours unavailable'), tone: 'muted' };
  if (DAY_ROWS.every(({ day }) => hours[day] == null)) return { text: t('Closed'), tone: 'danger' };
  const { weekday, minutes } = bucharestNow();
  const today = hours[dayOf(weekday)];
  if (isNonStop(today)) return { text: t('Open now · 24 hours'), tone: 'ok' };
  const span = parseHours(today);
  if (today != null && !span) return { text: t('See opening hours'), tone: 'muted' };
  if (span && minutes >= span[0] && minutes < span[1]) {
    return { text: t('Open now · until {time}', { time: today!.slice(6) }), tone: 'ok' };
  }
  if (span && minutes < span[0]) {
    return { text: t('Closed · opens today at {time}', { time: today!.slice(0, 5) }), tone: 'danger' };
  }
  // Closed for the rest of today: find the next day it opens.
  for (let ahead = 1; ahead <= 7; ahead++) {
    const wd = (weekday + ahead) % 7;
    const h = hours[dayOf(wd)];
    if (h == null) continue;
    const when = ahead === 1 ? t('tomorrow') : t(WEEKDAY_ON[wd]);
    return {
      text: t('Closed · opens {when} at {time}', { when, time: h.slice(0, 5) }),
      tone: 'danger',
    };
  }
  return { text: t('Closed'), tone: 'danger' };
}

export function TicketOfficePanel({ office, onClose, onBuyTicket }: Props) {
  const t = useT();
  // Re-evaluate "open now" as the clock moves while the panel is open.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const status = currentStatus(office.hours, t);
  const today = dayOf(bucharestNow().weekday);
  const statusColor =
    status.tone === 'ok' ? 'var(--color-ok)' :
    status.tone === 'danger' ? 'var(--color-danger)' :
    'var(--color-text-3)';

  return (
    <aside
      className="
        opentb-scroll
        pointer-events-auto z-10
        bg-[color:var(--color-canvas-2)]
        border-t border-[color:var(--color-line)] md:border-t-0 md:border-l
        text-[color:var(--color-text-1)]
        w-full md:w-[420px] md:h-full
        max-h-[60dvh] md:max-h-none
        overflow-y-auto overscroll-contain
        rounded-t-2xl md:rounded-none
        shadow-[0_-12px_32px_-8px_rgba(0,0,0,0.6)] md:shadow-none
        pb-[env(safe-area-inset-bottom)] md:pb-0
      "
    >
      <header className="
        sticky top-0 z-10
        bg-[color:var(--color-canvas-2)]
        border-b border-[color:var(--color-line-soft)]
        px-4 py-3 desktop:py-2
        flex items-start justify-between gap-3
      ">
        <div className="min-w-0">
          <p className="text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">
            {office.kind === 'machine' ? t('Ticket machine') : t('Ticket office')}
          </p>
          <h2 className="text-[18px] desktop:text-[16px] font-semibold tracking-tight truncate text-[color:var(--color-text-1)]">
            {office.name}
          </h2>
          {office.address && (
            <p className="mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-2)]">
              {office.address}
            </p>
          )}
        </div>
        <button
          onClick={onClose}
          aria-label={t('Close')}
          className="
            shrink-0 -mr-1
            w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
            text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
            hover:bg-[color:var(--color-surface)]
            flex items-center justify-center
          "
        >
          <CloseIcon />
        </button>
      </header>

      <div className="px-4 py-3 space-y-3">
        <div className="card p-3 flex items-center gap-2.5">
          <span
            className="inline-block w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: statusColor }}
            aria-hidden
          />
          <p className="text-[14px] font-medium" style={{ color: statusColor }}>{status.text}</p>
        </div>

        <button
          type="button"
          onClick={onBuyTicket}
          className="
            relative w-full min-h-[52px] rounded-full px-12
            bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]
            text-[15px] font-semibold
            hover:brightness-110 active:brightness-95
            transition
            flex items-center justify-center gap-2
          "
        >
          <TicketIcon size={22} />
          {t('Buy a ticket')}
        </button>

        {office.hours && (
          <div className="card p-3">
            <p className="text-[12px] text-[color:var(--color-text-3)] mb-2">{t('Opening hours')}</p>
            <dl className="divide-y divide-[color:var(--color-line-soft)]">
              {DAY_ROWS.map(({ day, label }) => {
                const isToday = day === today;
                return (
                  <div key={day} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <dt className={`text-[12px] ${isToday ? 'font-semibold text-[color:var(--color-text-1)]' : 'text-[color:var(--color-text-2)]'}`}>
                      {t(label)}{isToday ? t(' · today') : ''}
                    </dt>
                    <dd className={`text-[14px] tabular-nums ${
                      office.hours![day] == null
                        ? 'text-[color:var(--color-text-3)]'
                        : isToday ? 'text-[color:var(--color-primary)] font-semibold' : 'text-[color:var(--color-text-1)]'
                    }`}>
                      {formatHours(office.hours![day], t)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        )}

        {office.has_disability && (
          <div className="card p-3 flex items-center justify-between gap-3">
            <span className="text-[12px] text-[color:var(--color-text-2)]">{t('Wheelchair accessible')}</span>
            <span className="text-[14px] text-[color:var(--color-ok)]">{t('Yes')}</span>
          </div>
        )}
      </div>
    </aside>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
