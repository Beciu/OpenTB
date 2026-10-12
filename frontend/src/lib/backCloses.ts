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

/**
 * While `open`, back calls `close`. If `close` only steps back one layer
 * (a vehicle back to its stop) and something is still open, back works
 * again for that. Closed any other way (✕, a tap on the map), the entry
 * is taken back off, so back isn't needed twice afterwards.
 */
export function useBackCloses(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const [pops, setPops] = useState(0);

  // Arriving on an entry left behind (a tab was opened with a panel up,
  // then back): skip it, it would only cost an extra back.
  useEffect(() => {
    if (marked() && pendingBack == null) history.back();
  }, []);

  useEffect(() => {
    if (!open) return;
    if (pendingBack != null) {
      // Mounted again right after closing: the entry is still there.
      clearTimeout(pendingBack);
      pendingBack = null;
    }
    if (!marked()) history.pushState({ ...(history.state as object | null), [MARK]: true }, '');
    let popped = false;
    const onPop = () => {
      popped = true;
      closeRef.current();
      setPops((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (popped || !marked()) return;
      if (pendingBack != null) clearTimeout(pendingBack);
      pendingBack = setTimeout(() => {
        pendingBack = null;
        if (marked()) history.back();
      }, 0);
    };
  }, [open, pops]);
}
