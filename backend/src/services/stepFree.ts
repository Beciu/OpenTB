// Step-free access per vehicle (low floor or ramp), as info.stb tells it.
//
// Every vehicle info.stb lists on a line carries the answer (stbInfo,
// fetchVehicles, field 6). The last one is remembered here by fleet
// number, so a vehicle still has it when it comes from mo-bi, which has no
// such data, while info.stb is down. Kept in local-data/step-free.json.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';

const FILE = 'step-free.json';
const SAVE_AFTER_MS = 60_000;

const known = new Map<string, boolean>();
let saveTimer: NodeJS.Timeout | null = null;

try {
  const j = JSON.parse(fs.readFileSync(path.join(config.localDataDir, FILE), 'utf8')) as Record<string, boolean | [number, number]>;
  for (const [fleet, v] of Object.entries(j)) {
    if (typeof v === 'boolean') known.set(fleet, v);
    // Up to 0.6.3 the file held readings: [step-free, high-floor].
    else if (Array.isArray(v) && v[0] !== v[1]) known.set(fleet, v[0] > v[1]);
  }
} catch { /* none yet */ }

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const file = path.join(config.localDataDir, FILE);
    fs.promises.writeFile(`${file}.tmp`, JSON.stringify(Object.fromEntries(known)))
      .then(() => fs.promises.rename(`${file}.tmp`, file))
      .catch((err) => log.warn('step-free memory not saved', { err: String(err) }));
  }, SAVE_AFTER_MS);
  saveTimer.unref();
}

export function noteStepFree(fleet: string, stepFree: boolean): void {
  if (known.get(fleet) === stepFree) return;
  known.set(fleet, stepFree);
  scheduleSave();
}

// For a vehicle's JSON: { step_free } when known, nothing otherwise.
export function stepFreeField(fleet: string): { step_free?: boolean } {
  const f = known.get(fleet);
  return f === undefined ? {} : { step_free: f };
}
