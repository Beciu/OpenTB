// Bug reports and feedback sent from Settings, kept for the server's
// owner in local-data/feedback.jsonl (one JSON line each), never in the
// database or anything shared. Admin devices read them in Settings.

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';

export type Feedback = {
  at: string;
  device_id: string;
  device_name: string | null;
  app: string | null;          // "web 0.2.11" or "android 0.2.11"
  page: string | null;         // where the app was when it was sent
  text: string;
};

export const MAX_TEXT = 4000;
export const MAX_PER_DAY = 20;

const FILE = 'feedback.jsonl';
const items: Feedback[] = [];
let file = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();

export async function initFeedback(): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (fs.existsSync(file)) {
      for (const l of (await fs.promises.readFile(file, 'utf8')).split('\n')) {
        if (!l) continue;
        try { items.push(JSON.parse(l) as Feedback); } catch { /* a torn line */ }
      }
    }
    writable = true;
    log.info('feedback ready', { file, items: items.length });
  } catch (err) {
    log.warn('feedback file unavailable (kept in memory only)', { file, err: String(err) });
  }
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Bucharest' });

/** How many a device sent today (Bucharest time). */
export function sentToday(deviceId: string): number {
  const today = dayOf(new Date().toISOString());
  let n = 0;
  for (let i = items.length - 1; i >= 0 && dayOf(items[i].at) === today; i--) {
    if (items[i].device_id === deviceId) n++;
  }
  return n;
}

export function addFeedback(f: Feedback): void {
  items.push(f);
  if (!writable) return;
  queue = queue
    .then(() => fs.promises.appendFile(file, `${JSON.stringify(f)}\n`))
    .catch((err) => log.warn('feedback write failed', { err: String(err) }));
}

/** Newest first. */
export const allFeedback = (): Feedback[] => [...items].reverse();
