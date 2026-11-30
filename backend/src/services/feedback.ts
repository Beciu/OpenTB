// Bug reports and feedback sent from Settings, kept for the server's
// owner in local-data/feedback.jsonl (one JSON line each), never in the
// database or anything shared. Devices on the server's own network read them in Settings.
// Files sent with one (screenshots, a screen recording) go next to it, in
// local-data/feedback-files/<its id>/.

import crypto from 'node:crypto';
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
  // Older entries have neither.
  id?: string;
  files?: FeedbackFile[];
  // Sharing requests only: one entry per device per day, the taps counted.
  count?: number;
  first_at?: string;
};

export type FeedbackFile = { id: string; name: string; size: number; type: string };

export const MAX_TEXT = 4000;
export const MAX_PER_DAY = 20;
// Files sent with one message, all together.
export const MAX_FILES = 10;
export const MAX_FILES_BYTES = 10 * 1024 * 1024;
// The device id is whatever the caller sends, so it alone does not bound
// what one sender stores: per network address per day too, and a ceiling
// on all files kept (nothing deletes them).
export const MAX_PER_DAY_PER_ADDRESS = 40;
export const MAX_FILES_BYTES_PER_ADDRESS = 50 * 1024 * 1024;
export const MAX_STORED_FILES_BYTES = 1024 * 1024 * 1024;
// The AC tab's "ask the admin to turn on sharing" button: a fixed text,
// no daily cap (the owner asked for none, 2026-11-15), not counted in
// MAX_PER_DAY either.
export const SHARING_REQUEST_PAGE = 'ac-sharing-request';
export const SHARING_REQUEST_TEXT = 'Please turn on AC report sharing with other OpenTB servers.';

const FILE = 'feedback.jsonl';
const FILES_DIR = 'feedback-files';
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
    if (items[i].device_id === deviceId && items[i].page !== SHARING_REQUEST_PAGE) n++;
  }
  return n;
}

// shortcut: kept in memory, so a restart resets today's per-address counts; persist if that ever matters.
const fromAddress = new Map<string, { day: string; n: number; bytes: number }>();

/** What one network address sent today (Bucharest time): messages and file bytes. */
export function sentTodayFrom(address: string | null): { n: number; bytes: number } {
  const e = address ? fromAddress.get(address) : undefined;
  return e && e.day === dayOf(new Date().toISOString()) ? { n: e.n, bytes: e.bytes } : { n: 0, bytes: 0 };
}

export function noteSentFrom(address: string | null, bytes: number): void {
  if (!address) return;
  const day = dayOf(new Date().toISOString());
  const before = sentTodayFrom(address);
  if (fromAddress.size > 10_000) for (const [k, v] of fromAddress) if (v.day !== day) fromAddress.delete(k);
  fromAddress.set(address, { day, n: before.n + 1, bytes: before.bytes + bytes });
}

/** All feedback files kept, in bytes. */
export const storedFilesBytes = (): number =>
  items.reduce((n, f) => n + (f.files ?? []).reduce((m, x) => m + x.size, 0), 0);

export function addFeedback(f: Feedback): void {
  items.push(f);
  if (!writable || rewritePending) return; // the queued rewrite writes it
  if (rewriteFailed) { rewrite(); return; } // the file lacks earlier items
  queue = queue
    .then(() => fs.promises.appendFile(file, `${JSON.stringify(f)}\n`))
    .catch((err) => log.warn('feedback write failed', { err: String(err) }));
}

// The whole file again, once for any number of changes queued meanwhile:
// the text is built when the write runs, not when it is asked for.
let rewritePending = false;
let rewriteFailed = false;
function rewrite(): void {
  if (!writable || rewritePending) return;
  rewritePending = true;
  queue = queue
    .then(async () => {
      rewritePending = false;
      const text = items.map((x) => `${JSON.stringify(x)}\n`).join('');
      await fs.promises.writeFile(`${file}.tmp`, text);
      await fs.promises.rename(`${file}.tmp`, file);
      rewriteFailed = false;
    })
    .catch((err) => { rewriteFailed = true; log.warn('feedback write failed', { err: String(err) }); });
}

// A sharing request joins the device's entry for today (Bucharest time):
// every tap counts, the file grows by at most one line per device per day.
export function addSharingRequest(f: Feedback): void {
  const today = dayOf(f.at);
  for (let i = items.length - 1; i >= 0 && dayOf(items[i].at) === today; i--) {
    const e = items[i];
    if (e.device_id !== f.device_id || e.page !== SHARING_REQUEST_PAGE) continue;
    items.splice(i, 1);
    items.push({ ...f, id: e.id ?? f.id, count: (e.count ?? 1) + 1, first_at: e.first_at ?? e.at });
    rewrite();
    return;
  }
  addFeedback(f);
}

/** Newest first. */
export const allFeedback = (): Feedback[] => [...items].reverse();

export const newFeedbackId = (): string => crypto.randomBytes(8).toString('hex');

// A file's name as sent, kept short and free of path parts.
const cleanName = (name: string) =>
  (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) || 'file';

/** Stores the files sent with feedback `id`; what to record about them. */
export async function saveFeedbackFiles(id: string, files: File[]): Promise<FeedbackFile[]> {
  const dir = path.join(config.localDataDir, FILES_DIR, id);
  await fs.promises.mkdir(dir, { recursive: true });
  const out: FeedbackFile[] = [];
  for (const f of files) {
    const fileId = crypto.randomBytes(6).toString('hex');
    await fs.promises.writeFile(path.join(dir, fileId), Buffer.from(await f.arrayBuffer()));
    out.push({ id: fileId, name: cleanName(f.name), size: f.size, type: (f.type || 'application/octet-stream').slice(0, 100) });
  }
  return out;
}

/** One stored file, by the ids the admin list gives; null if unknown. */
export function feedbackFile(id: string, fileId: string): { file: FeedbackFile; path: string } | null {
  if (!/^[0-9a-f]{16}$/.test(id) || !/^[0-9a-f]{12}$/.test(fileId)) return null;
  const f = items.find((x) => x.id === id)?.files?.find((x) => x.id === fileId);
  return f ? { file: f, path: path.join(config.localDataDir, FILES_DIR, id, fileId) } : null;
}
