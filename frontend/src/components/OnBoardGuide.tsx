import type { MouseEvent, ReactNode } from 'react';
import type { Translate } from '../lib/i18n';

// How to pay on board, on the two machines STB vehicles carry, after
// STB's own instruction sheet (stb.ro/img/carduri/instructiuni-validare_page.jpg,
// checked 2026-09-29):
//  - the yellow Kapsch validator takes contactless bank cards, phones,
//    watches and STB cards; "+" pays for one more person;
//  - the orange validator reads STB cards only; "2" validates for one
//    more person, "1" shows what is left on the card.
// The machines are drawn here rather than copied from STB's photos.

const STB_GUIDE_URL = 'https://www.stb.ro/img/carduri/instructiuni-validare_page.jpg';
// What the yellow machine charges for one journey (STB's photo of a
// payment: "Achitat: 3.00 RON").
const ONBOARD_PRICE = '3 lei';

// 'retry' is the orange machine's read error: "Repetați validarea la
// același validator" on red (TPBI's validation guide).
type Screen = 'idle' | 'ok' | 'fail' | 'retry';
type YellowPart = 'card' | 'plus' | 'screen';
type OrangePart = 'card' | 'b1' | 'b2' | 'screen';

const SCREEN_BG: Record<Screen, string> = { idle: '#2F5FC4', ok: '#5CBF4F', fail: '#E0463A', retry: '#D7372B' };
const SCREEN_TEXT: Record<Screen, [string, string]> = {
  idle: ['Validați', 'cardul'],
  ok: ['Călătorie', 'plăcută!'],
  fail: ['Tranzacție', 'refuzată'],
  retry: ['Repetați', 'validarea'],
};
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
// Blue with a dark edge: gold vanished against the yellow and orange
// machines.
const RING = '#29B6F6';
const RING_CLASS = 'animate-pulse motion-reduce:animate-none';

// "Touch here": a thick ring round one part of a machine.
function Mark({ shape }: { shape: ReactNode }) {
  return (
    <g className={RING_CLASS} fill="none">
      <g stroke="#0B0D10" strokeOpacity="0.6" strokeWidth="9">{shape}</g>
      <g stroke={RING} strokeWidth="5">{shape}</g>
    </g>
  );
}

// The contactless symbol, centred on (cx, cy).
function Waves({ cx, cy, color = '#E8E8E8', k = 1 }: { cx: number; cy: number; color?: string; k?: number }) {
  return (
    <path
      transform={`translate(${cx} ${cy}) scale(${k})`}
      d="M-7 -7 q5 7 0 14 M-1 -10 q7 10 0 20 M5 -13 q9 13 0 26"
      stroke={color} strokeWidth="2" fill="none" strokeLinecap="round"
    />
  );
}

// A card held against the reader, centred on (x, y), tilted like a hand
// holds it unless told otherwise.
function HeldCard({ x, y, color, tilt = -18, scale = 1 }: { x: number; y: number; color: string; tilt?: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
      <rect x="-26" y="-16" width="52" height="33" rx="4" fill={color} stroke="#fff" strokeWidth={1.4 / scale} />
      <rect x="-19" y="-7" width="9" height="7" rx="1.5" fill="#E9D38A" />
    </g>
  );
}

function ScreenText({ screen, x, y, size, gap }: { screen: Screen; x: number; y: number; size: number; gap: number }) {
  const ink = screen === 'idle' || screen === 'retry' ? '#FFFFFF' : '#111111';
  const [a, b] = SCREEN_TEXT[screen];
  return (
    <>
      <text x={x} y={y} textAnchor="middle" fontSize={size} fontFamily={MONO} fontWeight="700" fill={ink}>{a}</text>
      <text x={x} y={y + gap} textAnchor="middle" fontSize={size} fontFamily={MONO} fontWeight="700" fill={ink}>{b}</text>
    </>
  );
}

function Key({ x, y, w, h, label }: { x: number; y: number; w: number; h: number; label: string }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="3" fill="#D9DCE3" />
      <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fontSize="12" fontWeight="700" fontFamily={MONO} fill="#1C1F25">{label}</text>
    </>
  );
}

// The yellow Kapsch validator: yellow rim, black face, screen, i and +
// keys, the card area at the bottom.
export function YellowMachine({ screen = 'idle', mark, card, className }: {
  screen?: Screen; mark?: YellowPart; card?: boolean; className?: string;
}) {
  return (
    <svg viewBox="0 0 120 200" className={className} aria-hidden>
      <rect x="2" y="2" width="116" height="196" rx="22" fill="#F2C100" />
      <rect x="8" y="8" width="104" height="184" rx="17" fill="#1C1F25" />
      <rect x="18" y="24" width="84" height="54" rx="3" fill={SCREEN_BG[screen]} />
      <ScreenText screen={screen} x={60} y={47} size={10} gap={14} />
      <Key x={20} y={86} w={20} h={16} label="i" />
      <Key x={80} y={86} w={20} h={16} label="+" />
      <ellipse cx="60" cy="150" rx="30" ry="19" fill="none" stroke="#E8E8E8" strokeWidth="1.6" />
      <Waves cx={58} cy={150} />
      {mark === 'card' && <Mark shape={<ellipse cx="60" cy="150" rx="37" ry="26" />} />}
      {mark === 'plus' && <Mark shape={<rect x="75" y="81" width="30" height="26" rx="6" />} />}
      {mark === 'screen' && <Mark shape={<rect x="13" y="19" width="94" height="64" rx="6" />} />}
      {card && <HeldCard x={72} y={160} color="#E8453C" />}
    </svg>
  );
}

// The orange validator: small blue screen, lights, keys 1 and 2, the
// round reader. The card is drawn level, under the screen and just above
// the black reader, not on it: held on the reader it often takes a few
// tries ("Repetați validarea"), held there it is read at the first.
export function OrangeMachine({ screen = 'idle', mark, card, className }: {
  screen?: Exclude<Screen, 'fail'>; mark?: OrangePart; card?: boolean; className?: string;
}) {
  const ok = screen === 'ok';
  const retry = screen === 'retry';
  return (
    <svg viewBox="0 0 120 180" className={className} aria-hidden>
      <rect x="6" y="6" width="108" height="168" rx="22" fill="#EE7A1C" stroke="#C95F0C" strokeWidth="2" />
      <rect x="24" y="20" width="72" height="32" rx="3" fill={ok || retry ? SCREEN_BG[screen] : '#20306E'} />
      <ScreenText screen={screen} x={60} y={33} size={8} gap={11} />
      {/* Left light red (lit when idle and on a read error), right green. */}
      <circle cx="18" cy="72" r="4" fill={ok ? '#7A2A22' : '#E0463A'} />
      {retry && <circle cx="18" cy="72" r="7" fill="#E0463A" opacity="0.35" />}
      <circle cx="102" cy="72" r="4" fill={ok ? '#6CF06A' : '#2E5A33'} />
      <circle cx="22" cy="118" r="9" fill="#2A2A2A" />
      <text x="22" y="122" textAnchor="middle" fontSize="11" fontWeight="700" fontFamily={MONO} fill="#FFF">1</text>
      <circle cx="98" cy="118" r="9" fill="#2A2A2A" />
      <text x="98" y="122" textAnchor="middle" fontSize="11" fontWeight="700" fontFamily={MONO} fill="#FFF">2</text>
      <circle cx="60" cy="118" r="24" fill="#1C1F25" stroke="#3A3F48" strokeWidth="2" />
      <Waves cx={58} cy={118} />
      {mark === 'card' && <Mark shape={<rect x="29" y="54" width="62" height="37" rx="7" />} />}
      {mark === 'b1' && <Mark shape={<circle cx="22" cy="118" r="14" />} />}
      {mark === 'b2' && <Mark shape={<circle cx="98" cy="118" r="14" />} />}
      {mark === 'screen' && <Mark shape={<rect x="19" y="15" width="82" height="42" rx="6" />} />}
      {card && <HeldCard x={60} y={72.5} color="#2E9C3E" tilt={0} />}
    </svg>
  );
}

// The entry at the top of the tickets menu.
export function OnBoardCard({ onOpen, t }: { onOpen: () => void; t: Translate }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="
        w-full text-left rounded-[20px] overflow-hidden
        border border-[color:var(--color-line)]
        bg-[linear-gradient(135deg,var(--color-surface)_0%,var(--color-surface-2)_100%)]
        hover:brightness-110 active:brightness-95 transition
        flex items-center gap-3 p-3
      "
    >
      <span className="shrink-0 flex items-end gap-1.5 pl-1">
        <YellowMachine card className="w-[52px] h-[87px]" />
        <OrangeMachine className="w-[44px] h-[66px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold text-[color:var(--color-text-1)] leading-snug">
          {t('Buy your ticket on board')}
        </span>
        <span className="mt-0.5 block text-[12px] text-[color:var(--color-text-2)] leading-snug">
          {t('How to use the yellow and orange machines, step by step')}
        </span>
      </span>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-[color:var(--color-primary)]">
        <path d="M9 5l7 7-7 7" />
      </svg>
    </button>
  );
}

// A step everyone follows, in order: solid card, green number. Shared
// with the app guide (GuidePage), where steps may have no drawing.
export function Step({ n, art, children }: { n: number; art?: ReactNode; children: ReactNode }) {
  return (
    <li className="card p-3 flex items-center gap-3">
      <span className="shrink-0 w-7 h-7 rounded-full bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] text-[14px] font-bold flex items-center justify-center">
        {n}
      </span>
      {art && <span className="shrink-0 w-[68px] flex justify-center">{art}</span>}
      <p className="min-w-0 flex-1 text-[14px] leading-snug text-[color:var(--color-text-1)]">{children}</p>
    </li>
  );
}

export type TipIcon = 'people' | 'alert' | 'info';

// What each kind of tip is about, instead of a number.
function TipBadge({ icon }: { icon: TipIcon }) {
  const alert = icon === 'alert';
  return (
    <span
      className={`shrink-0 w-7 h-7 rounded-full border-2 flex items-center justify-center ${alert
        ? 'border-[color:var(--color-danger)] text-[color:var(--color-danger)]'
        : 'border-[color:var(--color-text-3)] text-[color:var(--color-text-2)]'}`}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {icon === 'people' && (
          <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.5M17.5 14a5 5 0 0 1 3 5" />
        )}
        {icon === 'alert' && <path d="M12 6v7M12 17.5v.01" />}
        {icon === 'info' && <path d="M12 11v6M12 7v.01" />}
      </svg>
    </span>
  );
}

// Only when it applies: its own labelled group under the steps, dashed
// and unfilled, with an icon where a step has its number.
export function Tips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pt-1">
      <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">{label}</p>
      <ul className="space-y-2">{children}</ul>
    </div>
  );
}

export function Tip({ icon, art, children }: { icon: TipIcon; art?: ReactNode; children: ReactNode }) {
  return (
    <li className="rounded-[var(--radius-lg)] border border-dashed border-[color:var(--color-line)] px-3 py-2 flex items-center gap-3">
      <TipBadge icon={icon} />
      {art && <span className="shrink-0 w-[68px] flex justify-center opacity-90">{art}</span>}
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-[color:var(--color-text-2)]">{children}</p>
    </li>
  );
}

const YELLOW_ID = 'onboard-yellow';
const ORANGE_ID = 'onboard-orange';

// Scrolls the tickets panel (the scrolling <aside>) until the section
// starts just under its sticky header.
function goTo(e: MouseEvent<HTMLAnchorElement>, id: string) {
  e.preventDefault();
  const target = document.getElementById(id);
  const box = target?.closest('aside');
  if (!target || !box) return;
  const header = box.querySelector('header')?.offsetHeight ?? 0;
  const top = box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top - header - 8;
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
}

// One of the two machines to pick from at the top of the guide.
function MachinePick({ id, art, title, note }: { id: string; art: ReactNode; title: string; note: string }) {
  return (
    <a
      href={`#${id}`}
      onClick={(e) => goTo(e, id)}
      className="
        card p-3 flex flex-col items-center gap-2 text-center
        hover:bg-[color:var(--color-surface-2)] active:bg-[color:var(--color-surface-2)]
      "
    >
      {art}
      <span className="text-[14px] font-semibold text-[color:var(--color-text-1)] leading-tight">{title}</span>
      <span className="text-[12px] text-[color:var(--color-text-2)] leading-tight">{note}</span>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden className="text-[color:var(--color-primary)]">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </a>
  );
}

function MachineHeading({ id, title, note, art }: { id: string; title: string; note: string; art: ReactNode }) {
  return (
    <div id={id} className="flex items-center gap-3 pt-2">
      {art}
      <div className="min-w-0">
        <h3 className="text-[16px] font-semibold text-[color:var(--color-text-1)]">{title}</h3>
        <p className="text-[12px] text-[color:var(--color-text-2)]">{note}</p>
      </div>
    </div>
  );
}

const Y_ART = 'w-[60px] h-[100px]';
const O_ART = 'w-[64px] h-[96px]';

export function OnBoardGuide({ t }: { t: Translate }) {
  return (
    <div className="space-y-3">
      <p className="text-[14px] text-[color:var(--color-text-2)] leading-relaxed">
        {t('Buses, trams and trolleybuses have one of these machines next to the doors. Only the yellow one takes bank cards.')}
      </p>

      <h3 className="pt-1 text-[16px] font-semibold text-[color:var(--color-text-1)]">
        {t('Which machine do you see on board?')}
      </h3>
      <div className="grid grid-cols-2 gap-2">
        <MachinePick
          id={YELLOW_ID}
          art={<YellowMachine className="w-[66px] h-[110px]" />}
          title={t('Yellow machine')}
          note={t('Bank card, phone, watch or STB card')}
        />
        <MachinePick
          id={ORANGE_ID}
          art={<OrangeMachine className="w-[73px] h-[110px]" />}
          title={t('Orange machine')}
          note={t('STB card only, no bank cards')}
        />
      </div>

      <MachineHeading
        id={YELLOW_ID}
        title={t('Yellow machine')}
        note={t('Bank card, phone, watch or STB card')}
        art={<YellowMachine className="w-[34px] h-[57px] shrink-0" />}
      />
      <ol className="space-y-2">
        <Step n={1} art={<YellowMachine mark="card" card className={Y_ART} />}>
          {t('Hold your card or phone flat on the card symbol.')}
        </Step>
        <Step n={2} art={<YellowMachine screen="ok" mark="screen" className={Y_ART} />}>
          {t('Wait for the green screen: “Călătorie plăcută!”. You have paid for one journey ({price}).', { price: ONBOARD_PRICE })}
        </Step>
        <Step n={3} art={<YellowMachine screen="ok" className={Y_ART} />}>
          {t('It is valid 90 minutes on every bus, tram and trolleybus. Keep the same card or phone on you: the inspector checks that one.')}
        </Step>
      </ol>
      <Tips label={t('If you need it')}>
        <Tip icon="people" art={<YellowMachine mark="plus" className={Y_ART} />}>
          {t('Paying for someone else? Press +, then hold your card on it again. Once for each person.')}
        </Tip>
        <Tip icon="alert" art={<YellowMachine screen="fail" className={Y_ART} />}>
          {t('Red screen? The payment did not go through. Try again with another card or your phone.')}
        </Tip>
      </Tips>

      <MachineHeading
        id={ORANGE_ID}
        title={t('Orange machine')}
        note={t('STB card only, no bank cards')}
        art={<OrangeMachine className="w-[36px] h-[54px] shrink-0" />}
      />
      <ol className="space-y-2">
        <Step n={1} art={<OrangeMachine mark="card" card className={O_ART} />}>
          {t('Hold your STB card flat under the screen, just above the round reader, not on it. Held like this, it is read at the first try.')}
        </Step>
        <Step n={2} art={<OrangeMachine screen="ok" mark="screen" className={O_ART} />}>
          {t('Wait for the beep, the green light and “Călătorie plăcută!”.')}
        </Step>
      </ol>
      <Tips label={t('If you need it')}>
        <Tip icon="people" art={<OrangeMachine mark="b2" card className={O_ART} />}>
          {t('Travelling with others? Press 2, then hold your card just above the reader again. Once for each person.')}
        </Tip>
        <Tip icon="info" art={<OrangeMachine mark="b1" card className={O_ART} />}>
          {t('To see what is left on your card, press 1, then hold your card just above the reader.')}
        </Tip>
        <Tip icon="alert" art={<OrangeMachine screen="retry" card className={O_ART} />}>
          {t('Red screen with a long beep, saying “Repetați validarea la același validator”? The card was not read fully. Hold it again on the same machine, not another one, until it shows “Card deja validat”: then you have paid. Other red messages (card expired, transaction refused) mean a problem with the card: pay on the yellow machine instead.')}
        </Tip>
      </Tips>
      <p className="text-[13px] text-[color:var(--color-text-2)] leading-relaxed">
        {t('No STB card? Pay with your bank card or phone on the yellow machine.')}
      </p>

      <p className="text-[12px] text-[color:var(--color-text-3)] leading-relaxed">
        {t('Drawings by OpenTB, based on STB’s instructions.')}{' '}
        <a href={STB_GUIDE_URL} target="_blank" rel="noopener noreferrer" className="underline hover:text-[color:var(--color-text-1)]">
          {t('STB’s own instructions')}
        </a>
      </p>
    </div>
  );
}
