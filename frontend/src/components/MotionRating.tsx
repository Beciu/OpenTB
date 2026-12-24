import { useEffect, useRef, useState } from 'react';
import { fetchAdminMe, postMotionRating } from '../api';
import { useSettings } from '../store';
import { useBackCloses } from '../lib/backCloses';
import { useT } from '../lib/i18n';
import { begin, later, tick, type Rating } from '../lib/motionRating';
import { drivingVehicles } from './vehicleDrive';

// Asks once what people think of the vehicles that drive along their line
// (lib/motionRating says when, components/vehicleDrive moves them). One tap
// on a number is the answer; the server's admins see it in Settings →
// Vehicle movement ratings, and are not asked themselves.

const KEY = 'opentb-motion-rating';
const TICK_MS = 1000;
// The time used is written down this often, and when the app is left.
const SAVE_EVERY = 60;
// A tap meant for the map, landing on the card as it opens.
const TOO_SOON_MS = 500;
const THANKS_MS = 2200;

// Read as the app starts, before What's new marks a new device as one that
// has seen it: whoever used OpenTB before has that mark, or a name.
const rating: Rating = (() => {
  try {
    const usedBefore = localStorage.getItem('opentb-whats-new-seen') != null || useSettings.getState().deviceNameConfirmed;
    return begin(localStorage.getItem(KEY), usedBefore);
  } catch { return begin(null, false); }
})();
function save() {
  const { state, usedMs, score } = rating;
  try { localStorage.setItem(KEY, JSON.stringify({ state, usedMs, ...(score ? { score } : {}) })); } catch { /* private window: asked again next time */ }
}
save();

let sending = false;
async function send() {
  if (rating.state !== 'sending' || !rating.score || sending) return;
  sending = true;
  try {
    await postMotionRating(rating.score);
    rating.state = 'done';
  } catch (err) {
    // Refused for good; anything else (offline, over a limit) is tried again.
    const status = (err as { status?: number }).status;
    if (status === 400 || status === 404) rating.state = 'done';
  }
  sending = false;
  save();
}

// Live vehicles in sight, and nothing else going on over the map.
const watching = () => drivingVehicles() > 0
  && !document.querySelector('[aria-modal="true"]')
  && !(document.activeElement instanceof HTMLInputElement);

export function MotionRating() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const openedAt = useRef(0);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (rating.state !== 'counting' && rating.state !== 'sending') return;
    void send();
    let left = false;
    const ask = async () => {
      // Not known (offline): tried again after 10 more seconds of watching.
      const me = await fetchAdminMe().catch(() => null);
      if (left || !me || !watching()) return;
      // Looked at again later, in case they stop being one.
      if (me.admin) { later(rating); save(); return; }
      openedAt.current = performance.now();
      setOpen(true);
    };
    let last = performance.now();
    let ticks = 0;
    const id = setInterval(() => {
      const now = performance.now();
      const due = tick(rating, { ms: now - last, visible: !document.hidden, watching: watching() });
      last = now;
      if (++ticks % SAVE_EVERY === 0) { if (rating.state === 'counting') save(); else void send(); }
      if (due) { rating.watchedMs = 0; void ask(); }
    }, TICK_MS);
    const leave = () => { if (document.hidden && rating.state === 'counting') save(); };
    document.addEventListener('visibilitychange', leave);
    return () => { left = true; clearInterval(id); document.removeEventListener('visibilitychange', leave); };
  }, []);

  useEffect(() => { if (open) card.current?.focus(); }, [open]);
  useEffect(() => {
    if (score == null) return;
    const id = setTimeout(() => setOpen(false), THANKS_MS);
    return () => clearTimeout(id);
  }, [score]);

  const answer = (n: number) => {
    if (score != null || performance.now() - openedAt.current < TOO_SOON_MS) return;
    setScore(n);
    Object.assign(rating, { state: 'sending', score: n });
    save();
    void send();
  };
  const notNow = () => {
    if (score == null) { later(rating); save(); }
    setOpen(false);
  };
  useBackCloses(open, notNow, true);
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-motion-title"
      className="fixed inset-0 z-[3900] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/50"
    >
      <div ref={card} tabIndex={-1} className="opentb-sheet-in w-full max-w-sm card overflow-hidden shadow-[var(--shadow-pop)] outline-none">
        <div
          className="relative px-5 pt-5 pb-3 text-white overflow-hidden"
          style={{ background: 'radial-gradient(120% 120% at 100% 0%, #7ED957 0%, transparent 55%), linear-gradient(150deg, #33AA44 0%, #1F7A2E 100%)' }}
        >
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] opacity-90">{t('One question')}</p>
          <h2 id="opentb-motion-title" className="mt-0.5 text-[22px] font-extrabold leading-tight">
            {t('How do you like the new vehicle movement?')}
          </h2>
          <Ride />
        </div>
        {score == null ? (
          <div className="px-4 pt-4 pb-3">
            <p id="opentb-motion-question" className="text-balance text-center text-[15px] font-semibold leading-snug text-[color:var(--color-text-1)]">
              {t('Compared with before, how accurate and useful is it?')}
            </p>
            <div role="group" aria-labelledby="opentb-motion-question" className="mt-4 grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => answer(n)} aria-label={t('{n} out of 5', { n })} className="opentb-score">
                  {n}
                </button>
              ))}
            </div>
            <p aria-hidden className="mt-2 flex justify-between text-[12px] font-medium text-[color:var(--color-text-2)]">
              <span>{t('Much worse')}</span>
              <span>{t('Much better')}</span>
            </p>
            <button type="button" onClick={notNow} className="mt-3 w-full min-h-[44px] text-[14px] font-semibold text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]">
              {t('Remind me later')}
            </button>
          </div>
        ) : (
          <div role="status" className="px-4 py-7 flex flex-col items-center text-center">
            <span className="opentb-score-given grid place-items-center w-[72px] h-[72px] rounded-full bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] text-[34px] font-extrabold tabular-nums">
              {score}
            </span>
            <p className="mt-4 text-[20px] font-extrabold text-[color:var(--color-text-1)]">{t('Thank you!')}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// A bus driving along its line, the way they now do on the map (the
// movement is in styles.css, opentb-ride, on the same path).
function Ride() {
  return (
    <svg aria-hidden viewBox="0 0 340 66" className="block w-full mt-2 overflow-visible">
      <path d="M10 50 C 60 50 62 18 112 18 S 168 52 214 52 S 276 22 330 22" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="6" strokeLinecap="round" />
      {[[10, 50], [112, 18], [214, 52], [330, 22]].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="5.5" fill="#1F7A2E" stroke="#fff" strokeWidth="3" />
      ))}
      <g className="opentb-ride">
        <g transform="translate(-17 -21)">
          <rect width="34" height="18" rx="4.5" fill="#F4B43A" />
          <path d="M4 4.5h5.5v5H4zM12 4.5h5.5v5H12zM20 4.5h5.5v5H20zM28 4.5h3.2a1.8 1.8 0 0 1 1.8 1.8v3.2h-5z" fill="#173B1E" />
          <circle cx="9" cy="18" r="3.4" fill="#173B1E" stroke="#fff" strokeWidth="1.4" />
          <circle cx="25.5" cy="18" r="3.4" fill="#173B1E" stroke="#fff" strokeWidth="1.4" />
        </g>
      </g>
    </svg>
  );
}
