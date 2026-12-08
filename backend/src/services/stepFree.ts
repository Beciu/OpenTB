// Step-free access per vehicle (low floor or ramp), as info.stb tells it.
//
// info.stb has no such field on its vehicles, but every live arrival time
// at a stop carries one (stbInfo, upcoming field 3): 1 for a step-free
// vehicle, 0 for a high-floor one (checked 2026-12-06 on tram lines that
// ran only V3A-93: all 0; only Imperio and CH-PPC: all 1). The line's own
// flag is just its first arrival's. So each time stopUpcoming pairs one of
// those times to a vehicle, the vehicle's answer is noted here by fleet
// number, and every card of that vehicle shows it: on any stop, on the
// line page, and from mo-bi while info.stb is down (mo-bi has no such
// data at all).
//
// The pairing is by distance and can go wrong when two vehicles bunch
// (stopUpcoming), so a vehicle's answer is the majority of its recent
// readings, not the last one. Kept in local-data/step-free.json.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';

const FILE = 'step-free.json';
// Readings kept per vehicle; older ones fade by halving.
const KEEP = 20;
const SAVE_AFTER_MS = 60_000;

// fleet → [step-free readings, high-floor readings]
const votes = new Map<string, [number, number]>();
let saveTimer: NodeJS.Timeout | null = null;

try {
  const j = JSON.parse(fs.readFileSync(path.join(config.localDataDir, FILE), 'utf8')) as Record<string, [number, number]>;
  for (const [fleet, v] of Object.entries(j)) if (Array.isArray(v) && v.length === 2) votes.set(fleet, [Number(v[0]) || 0, Number(v[1]) || 0]);
} catch { /* none yet */ }

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const file = path.join(config.localDataDir, FILE);
    const out = Object.fromEntries([...votes].map(([f, [y, n]]) => [f, [Math.round(y * 10) / 10, Math.round(n * 10) / 10]]));
    fs.promises.writeFile(`${file}.tmp`, JSON.stringify(out))
      .then(() => fs.promises.rename(`${file}.tmp`, file))
      .catch((err) => log.warn('step-free memory not saved', { err: String(err) }));
  }, SAVE_AFTER_MS);
  saveTimer.unref();
}

export function noteStepFree(fleet: string, stepFree: boolean): void {
  const v = votes.get(fleet) ?? [0, 0];
  if (v[0] + v[1] >= KEEP) { v[0] /= 2; v[1] /= 2; }
  v[stepFree ? 0 : 1] += 1;
  votes.set(fleet, v);
  scheduleSave();
}

// The vehicle's answer, or undefined while unknown or tied.
export function stepFreeOf(fleet: string | undefined): boolean | undefined {
  const v = fleet ? votes.get(fleet) : undefined;
  if (!v || v[0] === v[1]) return undefined;
  return v[0] > v[1];
}

// For a vehicle's JSON: { step_free } when known, nothing otherwise.
export function stepFreeField(fleet: string): { step_free?: boolean } {
  const f = stepFreeOf(fleet);
  return f === undefined ? {} : { step_free: f };
}
