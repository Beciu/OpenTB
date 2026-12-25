import { useEffect, useState, type ReactNode } from 'react';

/** Mounts its children once the page around them is on the screen: setting
 *  up a map takes a phone a moment, and a tap or a start should show
 *  something before that. */
export function AfterPaint({ children }: { children: ReactNode }) {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The timer runs after the frame it is set in has been drawn.
    const raf = requestAnimationFrame(() => { timer = setTimeout(() => setPainted(true)); });
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, []);
  return painted ? children : null;
}
