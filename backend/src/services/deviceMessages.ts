// Messages from an admin to one device, picked by its name (Settings →
// Message a device): a text and/or a picture (a GIF too). The device shows
// it full screen the next time OpenTB opens (GET /device-messages), until it
// is closed there (POST /device-messages/:id/seen). Optionally it also goes
// out as a notification, to that device's notification sign-ups only
// (push_subscriptions.device_id); a notification can't carry a moving GIF,
// so it just says a message is waiting.
//
// Kept like feedback, for the server's owner only: local-data/
// device-messages.jsonl (one JSON line per change) and the pictures in
// local-data/device-message-files/<id>.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { canonicalDevice } from './devices.js';

export type DeviceMessage = {
  id: string;
  at: string;
  to: string;               // device id, as picked
  text: string;
  media: { type: string; size: number } | null;
  by: string | null;        // the admin's name, when known
  push: boolean;
  seen_at: string | null;
  deleted?: boolean;
};

export const MAX_TEXT = 1000;
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
export const MEDIA_TYPES = /^image\/(gif|png|jpeg|webp)$/;
const ID_RE = /^[0-9a-f]{16}$/;

const FILE = 'device-messages.jsonl';
const FILES_DIR = 'device-message-files';
const byId = new Map<string, DeviceMessage>();
let file = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();

export async function initDeviceMessages(): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  try {
    await fs.promises.mkdir(path.join(config.localDataDir, FILES_DIR), { recursive: true });
    if (fs.existsSync(file)) {
      // Each line is a message's latest state; later lines win.
      for (const l of (await fs.promises.readFile(file, 'utf8')).split('\n')) {
        if (!l) continue;
        try { const m = JSON.parse(l) as DeviceMessage; byId.set(m.id, m); } catch { /* a torn line */ }
      }
    }
    writable = true;
    log.info('device messages ready', { file, messages: byId.size });
  } catch (err) {
    log.warn('device messages file unavailable (kept in memory only)', { file, err: String(err) });
  }
}

function write(m: DeviceMessage): void {
  byId.set(m.id, m);
  if (!writable) return;
  queue = queue
    .then(() => fs.promises.appendFile(file, `${JSON.stringify(m)}\n`))
    .catch((err) => log.warn('device messages write failed', { err: String(err) }));
}

const mediaPath = (id: string) => path.join(config.localDataDir, FILES_DIR, id);

export async function addDeviceMessage(
  to: string, text: string, media: File | null, by: string | null, push: boolean,
): Promise<DeviceMessage> {
  const id = crypto.randomBytes(8).toString('hex');
  if (media) await fs.promises.writeFile(mediaPath(id), Buffer.from(await media.arrayBuffer()));
  const m: DeviceMessage = {
    id, at: new Date().toISOString(), to, text,
    media: media ? { type: media.type, size: media.size } : null,
    by, push, seen_at: null,
  };
  write(m);
  return m;
}

const live = () => [...byId.values()].filter((m) => !m.deleted);

/** Newest first, for the admins. */
export const allDeviceMessages = (): DeviceMessage[] => live().sort((a, b) => b.at.localeCompare(a.at));

/** What waits for this device, oldest first. A message sent to an id the device had before counts. */
export function unseenFor(deviceId: string): DeviceMessage[] {
  const me = canonicalDevice(deviceId);
  return live()
    .filter((m) => !m.seen_at && canonicalDevice(m.to) === me)
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** One message, if it is for this device (or any, for an admin: `deviceId` null). */
export function messageFor(id: string, deviceId: string | null): DeviceMessage | null {
  if (!ID_RE.test(id)) return null;
  const m = byId.get(id);
  if (!m || m.deleted) return null;
  if (deviceId !== null && canonicalDevice(m.to) !== canonicalDevice(deviceId)) return null;
  return m;
}

export function markSeen(m: DeviceMessage): void {
  if (!m.seen_at) write({ ...m, seen_at: new Date().toISOString() });
}

export async function deleteDeviceMessage(m: DeviceMessage): Promise<void> {
  write({ ...m, deleted: true });
  if (m.media) await fs.promises.rm(mediaPath(m.id), { force: true }).catch(() => undefined);
}

/** Takes back what still waits for these devices (removed: nobody will ever open it). Before their handovers go. */
export async function dropMessagesTo(ids: ReadonlySet<string>): Promise<number> {
  const mine = live().filter((m) => !m.seen_at && ids.has(canonicalDevice(m.to)));
  for (const m of mine) await deleteDeviceMessage(m);
  return mine.length;
}

export async function readMedia(m: DeviceMessage): Promise<Buffer | null> {
  if (!m.media) return null;
  return fs.promises.readFile(mediaPath(m.id)).catch(() => null);
}
