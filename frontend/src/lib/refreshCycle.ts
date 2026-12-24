// Fresh data on screen every `everyMs`, exactly as the refresh bar runs
// out. An answer takes the server up to a few seconds, so the next one is
// asked for that much before it is due (as long as the slower of the last
// two took, and a bit) and held until then. An answer that comes later
// than that shows as soon as it lands, and the next one is due `everyMs`
// after it.

// Asked for no earlier than this, so what shows is never old.
const MAX_LEAD_MS = 5_000;
// Overdue by more than this with the answer already in: the device slept.
const SLEPT_MS = 2_000;

type Cycle<T> = {
  everyMs: number;
  // Must not reject: a failure is an answer too, and `show` gets it.
  load: (signal: AbortSignal, first: boolean) => Promise<T>;
  show: (answer: T) => void;
};

/** Starts at once; the function it returns stops it and drops what is on its way. */
export function startRefreshCycle<T>({ everyMs, load, show }: Cycle<T>): () => void {
  const c = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let took: number[] = [];

  const ask = async (due: number, first = false) => {
    const askedAt = Date.now();
    const answer = await load(c.signal, first);
    if (c.signal.aborted) return;
    took = [...took.slice(-1), Date.now() - askedAt];
    const wait = due - Date.now();
    if (wait <= 0) return done(answer);
    timer = setTimeout(() => {
      if (Date.now() - due > SLEPT_MS) void ask(Date.now());
      else done(answer);
    }, wait);
  };
  const done = (answer: T) => {
    show(answer);
    const lead = Math.min(MAX_LEAD_MS, Math.max(...took) * 1.25 + 250);
    const due = Date.now() + everyMs;
    timer = setTimeout(() => void ask(Math.max(due, Date.now())), Math.max(0, everyMs - lead));
  };

  void ask(Date.now(), true);
  return () => {
    c.abort();
    clearTimeout(timer);
  };
}
