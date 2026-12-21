// Before this store reads storage: in the Android app, the tickets brought
// from the server's other address (lib/appState).
import './appState';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { appVersion, compareVersions, isAndroidApp } from './androidApp';

// SMS tickets bought from the Tickets panel, and how long each is still
// valid. OpenTB never reads the phone's messages, so it can't see STB's
// confirmation; it works out from what it can see whether the SMS was
// most likely sent:
//
// - In the Android app (0.2.15+), the app can send the SMS itself, after
//   its own Send / Cancel dialog. Android then tells it whether the SMS
//   left the phone and, where the network reports it, reached STB. That
//   is certain without touching any message.
// - Everywhere else, the SMS app opens with the text written. How long
//   the rider stayed there tells a slip of the finger (straight back)
//   from a sent SMS (a few seconds at least to press Send), and one tap
//   ("Yes, it arrived") settles it.
//
// A ticket is valid from the moment STB's confirmation arrives, which
// OpenTB can't know to the second. It counts from the earliest moment the
// confirmation could have come: when the rider left for the SMS app, or
// when the app sent it. The timer may end a little before the real
// ticket, never after.

export type SmsCode = 'C' | 'AB1' | 'AB3' | 'AB7';

// How long each kind lasts, and whether STB asks for "<code> DA" back
// before it issues it (the 72-hour and 7-day passes).
export const SMS_KINDS: Record<SmsCode, { ms: number; confirm: boolean }> = {
  C: { ms: 90 * 60_000, confirm: false },
  AB1: { ms: 24 * 3_600_000, confirm: false },
  AB3: { ms: 72 * 3_600_000, confirm: true },
  AB7: { ms: 7 * 24 * 3_600_000, confirm: true },
};

export const SMS_NUMBER = '7458';

export type SmsTicket = {
  id: string;
  code: SmsCode;
  from: number;           // ms; the start the timer counts from
  until: number;          // ms
  // What it rests on: the rider's yes, the app's "sent", or the network's
  // delivery report.
  how: 'confirmed' | 'sent' | 'delivered';
};

// The SMS being bought now, until the rider or the app settles it.
export type SmsPending = {
  id: string;
  code: SmsCode;
  text: string;           // what is sent: "C", or "AB3 DA" for the second step
  via: 'messages' | 'app';
  at: number;             // tapped
  leftAt?: number;        // the page went to the background (the SMS app came up)
  backAt?: number;        // and came back
  // The app's sending, as it last reported it.
  app?: { state: AppSmsState; at?: number; error?: string };
  waiting?: boolean;      // "Not yet": waiting for STB's reply
};

// "messages": the SMS app opened instead (the rider's choice, or, with
// error "denied", Android held back the SMS permission).
export type AppSmsState = 'asking' | 'cancelled' | 'messages' | 'sending' | 'sent' | 'delivered' | 'failed' | 'unknown';

// Back from the SMS app sooner than this: most likely not sent. Opening
// the app and pressing Send takes longer.
export const QUICK_BACK_MS = 3_000;
// The SMS app didn't come up within this: nothing handled the link (a
// computer with no SMS app), so there is nothing to ask.
const NEVER_LEFT_MS = 6_000;
// An unanswered question goes after this.
const PENDING_TTL_MS = 30 * 60_000;
// An expired ticket stays shown this long, then goes.
export const EXPIRED_SHOWN_MS = 15 * 60_000;

type State = {
  tickets: SmsTicket[];
  pending: SmsPending | null;
  start: (code: SmsCode, text: string, via: SmsPending['via']) => SmsPending;
  update: (p: Partial<SmsPending>) => void;
  drop: () => void;
  // The rider says it was bought, or the app's report says it was sent.
  issue: (how: SmsTicket['how'], from?: number) => void;
  setStart: (id: string, from: number) => void;
  remove: (id: string) => void;
  prune: () => void;
};

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const useSmsTickets = create<State>()(
  persist(
    (set, get) => ({
      tickets: [],
      pending: null,
      start: (code, text, via) => {
        const p: SmsPending = { id: newId(), code, text, via, at: Date.now() };
        set({ pending: p });
        return p;
      },
      update: (patch) => set((s) => (s.pending ? { pending: { ...s.pending, ...patch } } : {})),
      drop: () => set({ pending: null }),
      issue: (how, from) => {
        const p = get().pending;
        if (!p) return;
        const start = Math.min(Date.now(), from ?? p.leftAt ?? p.at);
        const t: SmsTicket = { id: p.id, code: p.code, from: start, until: start + SMS_KINDS[p.code].ms, how };
        set((s) => ({ pending: null, tickets: [...s.tickets.filter((x) => x.id !== t.id), t] }));
      },
      setStart: (id, from) => set((s) => ({
        tickets: s.tickets.map((x) => (x.id === id ? { ...x, from, until: from + SMS_KINDS[x.code].ms } : x)),
      })),
      remove: (id) => set((s) => ({ tickets: s.tickets.filter((x) => x.id !== id) })),
      prune: () => {
        const now = Date.now();
        const s = get();
        const tickets = s.tickets.filter((x) => x.until + EXPIRED_SHOWN_MS > now);
        const stale = s.pending && now - s.pending.at > PENDING_TTL_MS;
        if (tickets.length !== s.tickets.length || stale) set({ tickets, pending: stale ? null : s.pending });
      },
    }),
    {
      name: 'opentb-sms-tickets',
      partialize: (s) => ({ tickets: s.tickets, pending: s.pending }),
      merge: (saved, current) => {
        const p = (saved ?? {}) as Partial<State>;
        const ok = (x: unknown): x is SmsTicket => {
          const t = x as SmsTicket;
          return !!t && typeof t.id === 'string' && t.code in SMS_KINDS && typeof t.from === 'number' && typeof t.until === 'number';
        };
        const pend = p.pending as SmsPending | null | undefined;
        return {
          ...current,
          tickets: Array.isArray(p.tickets) ? p.tickets.filter(ok) : [],
          pending: pend && typeof pend.id === 'string' && pend.code in SMS_KINDS ? pend : null,
        };
      },
    },
  ),
);

// ---- Leaving for the SMS app and coming back ------------------------------

// The page going to the background right after a tap is the SMS app
// opening; coming back ends the visit. Watched for the whole life of the
// page, so a visit is measured wherever the rider returns to.
let watching = false;
export function watchSmsVisits(): void {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  const onVis = () => {
    const { pending, update } = useSmsTickets.getState();
    if (!pending) return;
    const now = Date.now();
    if (document.visibilityState === 'hidden') {
      // In the app, the rider may read its dialog a while before picking
      // the SMS app instead.
      if (!pending.leftAt && (pending.via === 'app' || now - pending.at < NEVER_LEFT_MS)) update({ leftAt: now, backAt: undefined });
    } else if (pending.leftAt && !pending.backAt) {
      update({ backAt: now });
    }
  };
  document.addEventListener('visibilitychange', onVis);
  // Phones may close a page left in the background and open it afresh on
  // the way back: a visit that started and has no end ended now.
  const p = useSmsTickets.getState().pending;
  if (p?.leftAt && !p.backAt && document.visibilityState === 'visible') {
    useSmsTickets.getState().update({ backAt: Date.now() });
  }
}

/** A tap that opened the SMS app but nothing came of it: forget it. */
export function forgetIfNeverLeft(id: string): void {
  setTimeout(() => {
    const p = useSmsTickets.getState().pending;
    if (p?.id === id && p.via === 'messages' && !p.leftAt) useSmsTickets.getState().drop();
  }, NEVER_LEFT_MS);
}

// What a visit to the SMS app says about the SMS.
export type VisitVerdict = 'away' | 'quick' | 'long';
export function visitVerdict(p: SmsPending): VisitVerdict {
  if (!p.leftAt || !p.backAt) return 'away';
  return p.backAt - p.leftAt < QUICK_BACK_MS ? 'quick' : 'long';
}

// ---- The Android app sending the SMS itself --------------------------------

// The app version that can send SMS tickets itself (MainActivity: SmsTicket).
const APP_SENDS_FROM = '0.2.15';
export const appCanSend = (): boolean => {
  const v = isAndroidApp() ? appVersion() : null;
  return !!v && compareVersions(v, APP_SENDS_FROM) >= 0;
};

// The app answers questions through prompt(): it catches prompts whose
// text starts with "opentb-app:" and answers at once, with nothing shown.
function askApp(path: string): string | null {
  try { return window.prompt(`opentb-app:${path}`); } catch { return null; }
}

/** Asks the app to send it: the app shows its own Send / Cancel first. */
export function sendFromApp(p: SmsPending): void {
  const r = askApp(`sms/send?id=${encodeURIComponent(p.id)}&text=${encodeURIComponent(p.text)}`);
  if (r !== 'asked') {
    // No answer: an app that can't send after all. The SMS app instead.
    useSmsTickets.getState().update({ via: 'messages' });
    window.location.href = smsHref(p.text);
  }
}

// What the app's dialog remembers, if the rider had it remember an option:
// it then sends at a tap, or opens the SMS app at a tap (apps before
// 0.6.3 answer "bad": they always ask).
export function appRemembered(): 'send' | 'messages' | null {
  if (!appCanSend()) return null;
  const r = askApp('sms/remembered');
  return r === 'send' || r === 'messages' ? r : null;
}

// Brings the app's dialog back for every ticket.
export function appAskAgain(): void {
  askApp('sms/askagain');
}

export function appSmsStatus(id: string): SmsPending['app'] | null {
  const r = askApp(`sms/status?id=${encodeURIComponent(id)}`);
  if (!r) return null;
  try {
    const j = JSON.parse(r) as { state?: AppSmsState; at?: number; error?: string };
    return j.state ? { state: j.state, at: j.at, error: j.error } : null;
  } catch {
    return null;
  }
}

// "?&body=" is the form both Android and iOS read.
export const smsHref = (text: string) => `sms:${SMS_NUMBER}?&body=${encodeURIComponent(text)}`;

// ---- Showing the time left -----------------------------------------------

export function timeLeft(ms: number): { h: number; m: number; s: number; d: number } {
  const t = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(t / 86_400), h: Math.floor((t % 86_400) / 3600), m: Math.floor((t % 3600) / 60), s: t % 60 };
}
