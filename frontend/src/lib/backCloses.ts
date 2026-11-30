import { useEffect, useRef, useState } from 'react';

// A history entry at the same address, pushed while a panel is open, so
// the phone's back button (and the browser's) closes the panel instead of
// leaving the page, or, in the Android app, closing the app.
const MARK = 'opentbPanel';

const marked = () => Boolean((history.state as Record<string, unknown> | null)?.[MARK]);

// A panel closed by other means takes its entry back off a moment later,
// not at once: React may unmount and mount a panel again straight away
// (it did for the AC tab's report list), and the second mount then keeps
// the entry instead of a back and a push racing each other, which went
// back two steps and left the app.
let pendingBack: ReturnType<typeof setTimeout> | null = null;

// The panels up now, the last opened on top, cards over the whole app
// (`over`: the "what's new" card, the device name) above the rest. Each
// has its own entry, and back closes only the top one: a panel opening
// over another (the timetable over a line's stop) used to step off the
// entry underneath instead, which closed that panel.
type Up = { id: symbol; over: boolean };
const stack: Up[] = [];
const top = () => stack.reduce<Up | undefined>((t, u) => (!t || u.over || !t.over ? u : t), undefined);

// Steps back OpenTB takes itself (taking an entry off) close nothing.
let ownSteps = 0;
function stepBack() {
  ownSteps++;
  history.back();
}
// The panel a back closes, settled before any panel hears of it: the
// first one closing can take itself off `stack` before the next one
// listens, which then took itself for the top and closed as well.
let popTop: Up | undefined;
if (typeof window !== 'undefined') {
  // Before the panels' listeners (added later), and after every one of
  // them has seen the step.
  window.addEventListener('popstate', () => {
    popTop = ownSteps > 0 ? undefined : top();
    if (ownSteps === 0) return;
    setTimeout(() => { ownSteps = Math.max(0, ownSteps - 1); }, 0);
  });
}

/**
 * While `open`, back calls `close`. If `close` only steps back one layer
 * (a vehicle back to its stop) and something is still open, back works
 * again for that. Closed any other way (✕, a tap on the map), the entry
 * is taken back off, so back isn't needed twice afterwards.
 */
export function useBackCloses(open: boolean, close: () => void, over = false) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const [pops, setPops] = useState(0);

  // Arriving on an entry left behind (a tab was opened with a panel up,
  // then back, or the page reloaded with one up): its mark comes off in
  // place. Stepping back off it instead left the page when nothing came
  // before it, and in an installed app (a Firefox PWA) that closes the
  // window: the app shut as it opened. Panels opening on it push their own.
  useEffect(() => {
    if (stack.length > 0 || !marked() || pendingBack != null) return;
    const state = { ...(history.state as Record<string, unknown>) };
    delete state[MARK];
    history.replaceState(state, '');
  }, []);

  useEffect(() => {
    if (!open) return;
    const reuse = pendingBack != null && stack.length === 0;
    if (pendingBack != null) {
      // Mounted again right after closing: the entry is still there.
      clearTimeout(pendingBack);
      pendingBack = null;
    }
    if (!(reuse && marked())) history.pushState({ ...(history.state as object | null), [MARK]: true }, '');
    const me: Up = { id: Symbol('panel'), over };
    stack.push(me);
    let popped = false;
    const onPop = () => {
      if (popTop !== me) return;
      popped = true;
      closeRef.current();
      setPops((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      stack.splice(stack.indexOf(me), 1);
      if (popped || !marked()) return;
      if (pendingBack != null) clearTimeout(pendingBack);
      pendingBack = setTimeout(() => {
        pendingBack = null;
        if (marked()) stepBack();
      }, 0);
    };
  }, [open, pops]);
}
