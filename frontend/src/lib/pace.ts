// While anything on the page is animated by CSS or by every animation
// frame, the browser redraws the whole screen at the display's rate, 120
// times a second on many phones, however small the moving part. What moves
// slowly or only now and then goes through here instead.

/** Runs `draw` at an animation frame, no sooner than `ms` from now. Returns the cancel. */
export function frameIn(ms: number, draw: (now: number) => void): () => void {
  let raf = 0;
  const timer = setTimeout(() => { raf = requestAnimationFrame(draw); }, ms);
  return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
}
