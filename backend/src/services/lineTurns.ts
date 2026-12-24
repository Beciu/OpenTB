// The lines of a stop are worked out together, not one after another: the
// first opening of a stop needs one info.stb call per line, and at 20-30
// lines that took 5-6 s in a row (Piata Unirii, 24 Dec 2026).
//
// At most AT_ONCE lines per caller, over every stop it has open, so that a
// caller stays under stbInfo's MAX_PER_CLIENT (8): above that its calls
// fail instead of waiting.

import { requestClient } from '../middleware/rateLimit.js';

const AT_ONCE = 4;
const callers = new Map<string, { running: number; waiting: Array<() => void> }>();

export async function inLineTurn<T>(work: () => Promise<T>): Promise<T> {
  const who = requestClient() ?? '';
  const c = callers.get(who) ?? { running: 0, waiting: [] };
  callers.set(who, c);
  if (c.running >= AT_ONCE) await new Promise<void>((r) => c.waiting.push(r));
  else c.running++;
  try {
    return await work();
  } finally {
    const next = c.waiting.shift();
    if (next) next(); // hands its turn on
    else if (--c.running === 0) callers.delete(who);
  }
}
