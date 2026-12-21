import { useState, type ReactNode } from 'react';
import { useLang, useT, type Translate } from '../lib/i18n';
import { SYMBOLS } from '../lib/materialSymbols';
import { phoneOs } from '../lib/device';
import { OnBoardCard, OnBoardGuide } from './OnBoardGuide';
import { SmsTicketsSection, startSms } from './SmsTickets';
import { appAskAgain, appCanSend, appRemembered, smsHref, SMS_NUMBER, type SmsCode } from '../lib/smsTicket';
import { Sheet, type SheetFold } from './Sheet';

// Ways to buy a ticket, as STB lists them on stb.ro/modplata (checked
// 2026-09-25): its sales points, the Bilet TB app, SMS to 7458, the 24pay
// app and online top-up of a personal card. OpenTB sells nothing and
// handles no payments; every option hands over to STB or its partner.

export type TicketsView = 'menu' | 'onboard' | 'sms' | 'bilettb' | '24pay' | 'online';
type View = TicketsView;

// STB's SMS poster: code, what it buys, price in EUR + VAT. The 72-hour
// and 7-day passes ask for the same text again with "DA" to confirm.
const SMS_TICKETS: Array<{ code: SmsCode; what: string; valid?: string; price: string; confirm?: boolean }> = [
  { code: 'C', what: 'One journey', valid: '90 minutes', price: '0.65' },
  { code: 'AB1', what: '24-hour pass', price: '1.50' },
  { code: 'AB3', what: '72-hour pass', price: '4.10', confirm: true },
  { code: 'AB7', what: '7-day pass', price: '6.10', confirm: true },
];

type Store = { name: string; url: string; os: 'android' | 'ios' | 'huawei' };
const BILET_TB_STORES: Store[] = [
  { name: 'Google Play', url: 'https://play.google.com/store/apps/details?id=ro.stbsa.ticketing', os: 'android' },
  { name: 'App Store', url: 'https://apps.apple.com/ro/app/bilet-tb/id1642922884', os: 'ios' },
];
const PAY24_STORES: Store[] = [
  { name: 'Google Play', url: 'https://play.google.com/store/apps/details?id=com.twentyfourpay', os: 'android' },
  { name: 'App Store', url: 'https://apps.apple.com/us/app/24pay/id1282006921', os: 'ios' },
  { name: 'AppGallery', url: 'https://appgallery.huawei.com/app/C102026983', os: 'huawei' },
];
const STB_ONLINE_URL = 'https://online.stbsa.ro/';
const STB_PAYMENTS_URL = 'https://www.stb.ro/modplata';

const TITLES: Record<Exclude<View, 'menu'>, string> = {
  onboard: 'Pay on board',
  sms: 'Buy by SMS',
  bilettb: 'Bilet TB',
  '24pay': 'Buy with 24pay',
  online: 'Top up online',
};

export function TicketsPanel({ onClose, onBack, onPointsOfSale, initialView = 'menu', ...fold }: SheetFold & {
  onClose: () => void;
  // Set when opened from a ticket office: the back arrow returns to it.
  onBack?: () => void;
  // Closes the panel and shows the sales points on the map.
  onPointsOfSale: () => void;
  // Opened to answer the SMS question (MapPage): straight to SMS.
  initialView?: View;
}) {
  const t = useT();
  const [view, setView] = useState<View>(initialView);
  const back = view !== 'menu' ? () => setView('menu') : onBack;

  return (
    <Sheet
      {...fold}
      // Every view, the menu included, starts at its top.
      topKey={view}
      title={view === 'menu' ? t('Buy a ticket') : t(TITLES[view])}
      showLabel={t('Show panel')}
      hideLabel={t('Minimise panel')}
      headerClassName="px-4 py-3 desktop:py-2 items-center gap-2"
      header={(
        <div className="flex items-center gap-1 min-w-0">
          {back && (
            <button
              type="button"
              onClick={back}
              aria-label={t('Back')}
              className="shrink-0 -ml-2 w-11 h-11 desktop:w-9 desktop:h-9 rounded-full flex items-center justify-center text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface)]"
            >
              <BackIcon />
            </button>
          )}
          <div className="min-w-0">
            <p className="text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{t('Tickets')}</p>
            <h2 className="text-[18px] desktop:text-[16px] font-semibold tracking-tight truncate">
              {view === 'menu' ? t('Buy a ticket') : t(TITLES[view])}
            </h2>
          </div>
        </div>
      )}
      actions={(
        <button
          type="button"
          onClick={onClose}
          aria-label={t('Close')}
          className="shrink-0 w-11 h-11 desktop:w-9 desktop:h-9 rounded-full flex items-center justify-center text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface)]"
        >
          <CloseIcon />
        </button>
      )}
    >

      <div className="px-4 py-4 space-y-3">
        {view === 'menu' && (
          <>
            {/* SMS tickets still running, with their time left. */}
            <SmsTicketsSection t={t} />
            {/* Paying on the vehicle itself, first: what riders ask about most. */}
            <OnBoardCard onOpen={() => setView('onboard')} t={t} />
            <BigButton onClick={onPointsOfSale}>{t('Points of sale')}</BigButton>
            <BigButton onClick={() => setView('bilettb')}>{t('Bilet TB')}</BigButton>
            <BigButton onClick={() => setView('sms')}>{t('Buy by SMS')}</BigButton>
            <BigButton onClick={() => setView('24pay')}>{t('Buy with 24pay')}</BigButton>
            <BigButton onClick={() => setView('online')}>{t('Top up online')}</BigButton>
          </>
        )}
        {view === 'onboard' && <OnBoardGuide t={t} />}
        {view === 'sms' && <SmsView t={t} />}
        {view === 'bilettb' && (
          <AppView
            text={t('STB’s own app. Buy a 90-minute journey or a pass from 24 hours to 12 months. Pupils and students get their discounts once the app confirms their status.')}
            stores={BILET_TB_STORES}
            t={t}
          />
        )}
        {view === '24pay' && (
          <AppView
            text={t('A payment app STB works with, selling the same journeys and passes with no commission. You don’t need a transport card: the ticket is active as soon as it’s paid, with nothing to validate on board.')}
            stores={PAY24_STORES}
            t={t}
          />
        )}
        {view === 'online' && (
          <>
            <p className="text-[14px] text-[color:var(--color-text-2)] leading-relaxed">
              {t('Top up a personal STB Activ card on STB Online. Only passes already on the card can be renewed there; a new kind of pass has to be loaded at a sales point first.')}
            </p>
            <LinkButton href={STB_ONLINE_URL}>{t('Open STB Online')}</LinkButton>
          </>
        )}

        <p className="pt-1 text-[12px] text-[color:var(--color-text-3)] leading-relaxed">
          {t('Tickets are sold by STB and its partners. OpenTB only points you to them and never handles payments.')}{' '}
          <a href={STB_PAYMENTS_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-[color:var(--color-text-1)]">
            {t('All payment methods on stb.ro')}
          </a>
        </p>
      </div>
    </Sheet>
  );
}

function SmsView({ t }: { t: Translate }) {
  const lang = useLang();
  const money = (p: string) => (lang === 'ro' ? p.replace('.', ',') : p);
  return (
    <>
      <p className="text-[14px] text-[color:var(--color-text-2)] leading-relaxed">
        {t('Send the code by SMS to {number} before you board. The ticket is valid from the moment the confirmation SMS arrives.', { number: SMS_NUMBER })}
      </p>
      <SmsTicketsSection t={t} />
      <SmsHint t={t} />
      <ul className="space-y-2">
        {SMS_TICKETS.map((x) => (
          <li key={x.code}>
            {/* Opens the SMS app with the number and the code filled in
                (or, in the app that can, sends it after asking). On a
                computer the system offers whatever handles SMS links. */}
            <a
              href={appCanSend() ? undefined : smsHref(x.code)}
              role={appCanSend() ? 'button' : undefined}
              tabIndex={0}
              // Notes the tap first (lib/smsTicket: the visit to the SMS
              // app, or the app sending it itself).
              onClick={(e) => { if (!startSms(x.code, x.code)) e.preventDefault(); }}
              aria-label={t('Write SMS {code} to {number}', { code: x.code, number: SMS_NUMBER })}
              className="card p-3 flex items-center gap-3 cursor-pointer hover:bg-[color:var(--color-surface-2)] active:bg-[color:var(--color-surface-2)]"
            >
              <span className="shrink-0 w-14 text-center text-[20px] font-bold text-[color:var(--color-primary)]">{x.code}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-[color:var(--color-text-1)]">
                  {t(x.what)}{x.valid ? ` · ${t(x.valid)}` : ''}
                </span>
                <span className="block text-[12px] text-[color:var(--color-text-3)]">
                  {t('{price} EUR + VAT', { price: money(x.price) })}
                  {x.confirm ? ` · ${t('then send {text} to confirm', { text: `${x.code} DA` })}` : ''}
                </span>
              </span>
              <SmsIcon />
            </a>
          </li>
        ))}
      </ul>
      <ul className="text-[12px] text-[color:var(--color-text-3)] leading-relaxed list-disc pl-4 space-y-1">
        <li>{t('Valid on every bus, tram and trolleybus in Bucharest and Ilfov.')}</li>
        <li>{t('Keep the confirmation SMS: ticket inspectors will ask for it.')}</li>
        <li>{t('The price is added to your phone bill or taken from prepaid credit. The SMS itself costs {price} EUR + VAT on Orange, Vodafone and Telekom and is free on Digi.', { price: money('0.05') })}</li>
      </ul>
    </>
  );
}

function AppView({ text, stores, t }: { text: string; stores: Store[]; t: Translate }) {
  const os = phoneOs();
  // The store for this phone first.
  const ordered = os ? [...stores].sort((a, b) => Number(b.os === os) - Number(a.os === os)) : stores;
  return (
    <>
      <p className="text-[14px] text-[color:var(--color-text-2)] leading-relaxed">{text}</p>
      <div className="space-y-2">
        {ordered.map((s) => (
          <LinkButton key={s.name} href={s.url}>{t('Get it on {store}', { store: s.name })}</LinkButton>
        ))}
      </div>
    </>
  );
}

// The big green buttons of the menu, as in STB's own app.
function BigButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="
        relative w-full min-h-[56px] rounded-full px-12
        bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]
        text-[16px] font-semibold
        hover:brightness-110 active:brightness-95
        transition
        flex items-center justify-center
      "
    >
      {children}
      <span className="absolute right-5"><ArrowIcon /></span>
    </button>
  );
}

function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="
        w-full min-h-[48px] rounded-full px-5
        border border-[color:var(--color-primary)]
        text-[color:var(--color-primary)] text-[14px] font-semibold
        hover:bg-[color:var(--color-surface-2)]
        flex items-center justify-between gap-3
      "
    >
      {children}
      <ExternalIcon />
    </a>
  );
}

// The same ticket as on the map's sales points (Material Symbols
// "confirmation_number").
export function TicketIcon({ size = 20, color = 'currentColor' }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 -960 960 960" aria-hidden className="shrink-0">
      <path d={SYMBOLS.confirmation_number.fill} fill={color} />
    </svg>
  );
}

function SmsIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden
      className="shrink-0 text-[color:var(--color-primary)]">
      <path d="M4 5.5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4 3.5V16.5H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z" />
      <path d="M8 11h.01M12 11h.01M16 11h.01" strokeWidth="2.4" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden
      className="shrink-0">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M14 5h5v5M19 5l-8 8M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

// How tapping a code works here. In the app, the rider may have had its
// dialog remember an option; the link brings the question back.
function SmsHint({ t }: { t: Translate }) {
  const [remembered, setRemembered] = useState(appRemembered);
  const cls = 'text-[12px] text-[color:var(--color-text-3)]';
  if (remembered) {
    return (
      <p className={cls}>
        {remembered === 'send'
          ? t('OpenTB sends the SMS as soon as you tap a code, and starts the timer. It never reads your messages.')
          : t('Your SMS app opens as soon as you tap a code, with the message written. Come back here afterwards to start the timer.')}{' '}
        <button type="button" className="underline text-[color:var(--color-primary)]" onClick={() => { appAskAgain(); setRemembered(appRemembered()); }}>
          {t('Ask me first each time')}
        </button>
      </p>
    );
  }
  return (
    <p className={cls}>
      {appCanSend()
        ? t('Tap a code: OpenTB asks you first, then sends it from your phone and starts the timer. It never reads your messages.')
        : t('Tap a code: your SMS app opens with the message written, ready to send. Come back here afterwards to start the timer.')}
    </p>
  );
}
