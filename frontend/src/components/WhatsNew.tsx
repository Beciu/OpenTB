import { useState } from 'react';
import { useSettings } from '../store';
import { useBackCloses } from '../lib/backCloses';
import { useT } from '../lib/i18n';

// What changed since the last version, shown once after an update, in
// the app and in the browser alike. One tap on the button puts it away
// for good; the next list (a new CHANGES_ID) shows again. A device seeing
// OpenTB for the first time skips it: nothing changed for it.
//
// Bump CHANGES_ID whenever CHANGES gets a new list.
export const CHANGES_ID = '0.2.13';
const SEEN_KEY = 'opentb-whats-new-seen';

type Change = { icon: Icon; text: string };
type Icon = 'stop' | 'clock' | 'snow' | 'bus' | 'pin' | 'phone';

// English is the key; the Romanian is in lib/i18n.
const CHANGES: Change[] = [
  { icon: 'stop', text: 'Bus, tram and trolleybus stops now come straight from info.stb, so stops that showed nothing, like Intrarea Diamantului (482), show their times.' },
  { icon: 'clock', text: 'Every line has a Timetable button: today’s departures at any stop, with the next one highlighted.' },
  { icon: 'snow', text: 'The AC tab fills in the vehicle number from the line you were following in the Lines tab too.' },
  { icon: 'bus', text: 'With several stops open, the map shows the vehicles coming to each of them.' },
  { icon: 'pin', text: 'Your dot follows you as you move, and live vehicles come back by themselves after info.stb was down.' },
  { icon: 'phone', text: 'In the app: Attach files opens your files, and the app offers to turn Location on.' },
];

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
function shouldShow(): boolean {
  if (decided == null) {
    const last = seen();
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
  useBackCloses(showing, close);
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
          {CHANGES.map((c) => (
            <li key={c.text} className="flex items-start gap-3">
              <span className="shrink-0 w-8 h-8 grid place-items-center rounded-full bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-text)]">
                <ChangeIcon icon={c.icon} />
              </span>
              <span className="pt-1 text-[13px] leading-snug text-[color:var(--color-text-1)]">{t(c.text)}</span>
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
