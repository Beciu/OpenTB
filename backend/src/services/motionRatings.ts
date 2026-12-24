// What people think of the vehicle movement that follows the route: one
// score from 1 to 5 per device, asked once in the app
// (frontend components/MotionRating) and shown to the admins.
//
// Kept in local-data/motion-ratings.jsonl, one answer per line:
//   {at, device_id, device_name, app, score}

import fs from 'node:fs';
import path from 'node:path';
import { log } from '../log.js';

export type MotionRating = { at: string; device_id: string; device_name: string | null; app: string | null; score: number };

const FILE = 'motion-ratings.jsonl';
let ratings = new Map<string, MotionRating>();
let file = '';

export async function initMotionRatings(dir: string): Promise<void> {
  file = path.join(dir, FILE);
  ratings = new Map();
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    if (!fs.existsSync(file)) return;
    for (const l of (await fs.promises.readFile(file, 'utf8')).split('\n')) {
      if (!l) continue;
      try {
        const r = JSON.parse(l) as MotionRating;
        if (!ratings.has(r.device_id)) ratings.set(r.device_id, r);
      } catch { /* a torn line */ }
    }
    log.info('motion ratings ready', { answers: ratings.size });
  } catch (err) {
    log.warn('motion ratings file unavailable (kept in memory only)', { file, err: String(err) });
  }
}

export const hasRated = (deviceId: string): boolean => ratings.has(deviceId);

export function addMotionRating(r: MotionRating): void {
  ratings.set(r.device_id, r);
  try {
    fs.appendFileSync(file, `${JSON.stringify(r)}\n`);
  } catch (err) {
    log.warn('motion rating write failed (kept in memory)', { file, err: String(err) });
  }
}

/** Every answer, newest first, with how many of each score and the average. */
export function motionRatings(): { total: number; average: number | null; counts: number[]; items: MotionRating[] } {
  const items = [...ratings.values()].reverse();
  const counts = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const r of items) { counts[r.score - 1]!++; sum += r.score; }
  return { total: items.length, average: items.length ? sum / items.length : null, counts, items };
}
