import { useState } from 'react';
import { useSettings } from '../store';
import { useBackCloses } from '../lib/backCloses';
import { useT } from '../lib/i18n';

// What changed since the last version, shown once after an update, in
// the app and in the browser alike. One tap on the button puts it away
// for good; the next list (a new CHANGES_ID) shows again. A device seeing
// OpenTB for the first time skips it: nothing changed for it.
//
// A new version gets a new list and VERSION. Changes pushed later under
// the same version are added with `added` (1 for the first such push, 2
// for the next…): they make the card show again, sit at the top, and
// stand out in their own colour wherever this device hasn't seen them.
const VERSION = '0.2.15';
const SEEN_KEY = 'opentb-whats-new-seen';

type Change = { icon: Icon; text: string; added?: number };
type Icon = 'stop' | 'clock' | 'snow' | 'bus' | 'pin' | 'phone';

// English is the key; the Romanian is in lib/i18n.
const CHANGES: Change[] = [
  { icon: 'clock', text: 'SMS tickets get a timer: after you buy one, the map’s ticket button counts down how long it’s still valid.' },
  { icon: 'phone', text: 'In the app: OpenTB can send the ticket SMS itself, after asking you, so it knows it was sent. It never reads your messages.' },
  { icon: 'pin', text: 'Your location catches up straight away when you come back to OpenTB from another app.' },
  { icon: 'phone', text: 'The weather on the map opens your phone’s weather app on iPhones and on Samsung, Xiaomi and Huawei phones, and on any phone in the app.' },
  { icon: 'phone', added: 1, text: 'Updates now install by themselves in the background: no more closing and reopening OpenTB to get them.' },
  { icon: 'stop', added: 1, text: 'Fixed: opening a tab right after an update could leave a black screen until OpenTB was closed.' },
  { icon: 'stop', added: 2, text: 'Your favourite stops show on the map as gold stars, even zoomed out, so they’re easy to find.' },
  { icon: 'bus', added: 2, text: 'On computers, metro arrivals show the train in its line’s colours, as on phones.' },
  { icon: 'stop', added: 2, text: 'Fixed: with several stops open, closing or adding one, or changing the vehicle filter, could close the others.' },
  { icon: 'phone', added: 2, text: 'Fixed: after an update in the background, the stops you had open stay open, and the What’s new card no longer closes by itself.' },
  { icon: 'phone', added: 2, text: 'Fixed: the back button closes only the panel on top, such as a line’s timetable over its stop.' },
  { icon: 'bus', added: 3, text: 'Fixed: when STB stops sending live positions, a line’s page says so and shows where its vehicles were last, instead of “0 vehicles”.' },
  { icon: 'phone', added: 3, text: 'Fixed: the browser’s translation no longer mangles OpenTB (such as “21 de ani” for tram 21). OpenTB has its own Romanian and English in Settings.' },
  { icon: 'phone', added: 3, text: 'Fixed: on iPhones, OpenTB asks for your location once when you open it, not again on every page and every half minute.' },
  { icon: 'bus', added: 4, text: 'Fixed: when STB’s alerts feed has been empty for hours, the Alerts tab says STB isn’t sending alerts, instead of “all running normally”.' },
];

const ROUND = Math.max(0, ...CHANGES.map((c) => c.added ?? 0));
// "0.2.15", then "0.2.15+1", "0.2.15+2" as changes are added.
export const CHANGES_ID = ROUND ? `${VERSION}+${ROUND}` : VERSION;

// The additions this device hasn't seen: all of them after an older
// version, the later ones after an earlier list of this version.
function freshFrom(last: string | null): number {
  const [version, round] = (last ?? '').split('+');
  return version === VERSION ? Number(round) || 0 : 0;
}

function seen(): string | null {
  try { return localStorage.getItem(SEEN_KEY); } catch { return CHANGES_ID; }
}
function markSeen(): void {
  try { localStorage.setItem(SEEN_KEY, CHANGES_ID); } catch { /* shows again next time */ }
}

// Decided once per start: a device that hadn't confirmed its name yet
// is new to OpenTB (the name is asked first thing), so it has nothing
// to catch up on.
let decided: boolean | null = null;
let seenRound = 0;
function shouldShow(): boolean {
  if (decided == null) {
    const last = seen();
    seenRound = freshFrom(last);
    if (last === CHANGES_ID) decided = false;
    else if (last == null && !useSettings.getState().deviceNameConfirmed) { markSeen(); decided = false; }
    else decided = true;
  }
  return decided;
}

export function WhatsNew() {
  const t = useT();
  const [open, setOpen] = useState(shouldShow);
  // Waits for the device-name question, so the two never stack.
  const nameDone = useSettings((s) => s.deviceNameConfirmed);
  const close = () => { markSeen(); decided = false; setOpen(false); };
  const showing = open && nameDone;
  useBackCloses(showing, close, true);
  if (!showing) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-whats-new-title"
      className="fixed inset-0 z-[3900] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/50"
    >
      <div className="opentb-sheet-in w-full max-w-sm card overflow-hidden shadow-[var(--shadow-pop)]">
        <div
          className="relative px-5 pt-5 pb-4 text-white overflow-hidden"
          style={{ background: 'radial-gradient(120% 120% at 100% 0%, #7ED957 0%, transparent 55%), linear-gradient(150deg, #33AA44 0%, #1F7A2E 100%)' }}
        >
          <Confetti />
          <p className="relative text-[11px] font-bold uppercase tracking-[0.14em] opacity-90">{t('Updated')}</p>
          <h2 id="opentb-whats-new-title" className="relative mt-0.5 text-[22px] font-extrabold leading-tight">
            {t('What’s new in OpenTB')} <span aria-hidden>🎉</span>
          </h2>
          <p className="relative mt-1 text-[13px] leading-snug opacity-95">{t('Here’s what got better since your last visit.')}</p>
        </div>
        <ul className="opentb-scroll max-h-[46dvh] overflow-y-auto px-4 py-3 space-y-2.5">
          {listed().map((c) => (
            <li key={c.text} className={`flex items-start gap-3 ${isFresh(c) ? 'opentb-whats-new-added -mx-2 px-2 py-2 rounded-[10px]' : ''}`}>
              <span className="shrink-0 w-8 h-8 grid place-items-center rounded-full bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-text)]">
                <ChangeIcon icon={c.icon} />
              </span>
              <span className="pt-1 text-[13px] leading-snug text-[color:var(--color-text-1)]">
                {isFresh(c) && <span className="mr-1.5 align-[1px] text-[10px] font-bold uppercase tracking-[0.08em] text-[color:var(--color-warn)]">{t('Just added')}</span>}
                {t(c.text)}
              </span>
            </li>
          ))}
        </ul>
        <div className="px-4 pb-4 pt-1">
          <button type="button" onClick={close} className="btn-primary w-full py-2.5 text-[14px]" autoFocus>
            {t('Great, got it')}
          </button>
        </div>
      </div>
    </div>
  );
}

const isFresh = (c: Change) => (c.added ?? 0) > seenRound;

// The newest additions first, the version's first list after them.
function listed(): Change[] {
  return [...CHANGES].sort((a, b) => (b.added ?? 0) - (a.added ?? 0));
}

// A few dots of colour in the header, in the modes' colours.
function Confetti() {
  const dots = [
    { x: '78%', y: '18%', r: 5, c: '#F4B43A' },
    { x: '88%', y: '52%', r: 3.5, c: '#FFFFFF' },
    { x: '66%', y: '70%', r: 4, c: '#5DD3FA' },
    { x: '93%', y: '82%', r: 3, c: '#BE1622' },
    { x: '58%', y: '28%', r: 2.5, c: '#FFFFFF' },
  ];
  return (
    <svg aria-hidden className="absolute inset-0 w-full h-full pointer-events-none">
      {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.c} opacity={0.85} />)}
    </svg>
  );
}

function ChangeIcon({ icon }: { icon: Icon }) {
  const p = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (icon) {
    case 'stop': return <svg {...p}><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>;
    case 'clock': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case 'snow': return <svg {...p}><path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7M9.5 4 12 6.5 14.5 4M9.5 20 12 17.5 14.5 20" /></svg>;
    case 'bus': return <svg {...p}><rect x="4" y="3" width="16" height="15" rx="3" /><path d="M4 11h16M8 21v-3M16 21v-3" /><circle cx="8" cy="14.5" r="0.6" /><circle cx="16" cy="14.5" r="0.6" /></svg>;
    case 'pin': return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>;
    case 'phone': return <svg {...p}><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></svg>;
  }
}
