// Which vehicles run now, and on which line: the ones a live position feed
// showed in the last 10 minutes (info.stb's per-line vehicle lists, mo-bi
// positions that come with a line). The fleet register (fleetRegistry)
// also notes every vehicle in mo-bi's fleet list, parked ones included,
// so its "last seen" can't say what runs. For the vehicle catalog's
// "running now" (services/vehicles).
//
// info.stb's line wins while it is fresh: the two APIs disagree on the
// line for about a quarter of the vehicles both see, mostly trams.

const LIVE_MS = 10 * 60_000;
type Seen = { at: number; line: string; stbAt: number; stbLine: string | null };
const running = new Map<string, Seen>();   // at most one entry per fleet number

const key = (fleet: string) => (/^\d+$/.test(fleet) ? String(Number(fleet)) : fleet);

export function seenRunning(fleet: string, line: string, source: 'info_stb' | 'mobi', now = Date.now()): void {
  const k = key(fleet.trim());
  const prev = running.get(k);
  running.set(k, source === 'info_stb'
    ? { at: now, line, stbAt: now, stbLine: line }
    : { at: now, line, stbAt: prev?.stbAt ?? 0, stbLine: prev?.stbLine ?? null });
}

/** The line a vehicle runs on now, or undefined when no live feed showed it in the last 10 minutes. */
export function liveLine(fleet: string, now = Date.now()): string | undefined {
  const s = running.get(key(fleet));
  if (!s || now - s.at >= LIVE_MS) return undefined;
  return s.stbLine && now - s.stbAt < LIVE_MS ? s.stbLine : s.line;
}
