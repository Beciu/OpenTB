// Devices an admin stopped from sending AC reports: timed out until a
// moment, or banned for good (`until` null). They still use the rest of
// the app. Kept in local-data/ac-report-blocks.json, like the device log:
// device ids stay on this server.
//
//   { "<device id>": { "until": "2026-11-16T18:00:00.000Z" | null, "at": "<when set>" } }

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { log } from '../log.js';
import { canonicalDevice, onDeviceAlias } from './devices.js';

export type AcBlock = { until: string | null; at: string };
const FILE = 'ac-report-blocks.json';
const blocks = new Map<string, AcBlock>();
let queue: Promise<void> = Promise.resolve();

export async function initAcBlocks(): Promise<void> {
  try {
    const saved = JSON.parse(await fs.promises.readFile(path.join(config.localDataDir, FILE), 'utf8')) as Record<string, AcBlock>;
    // Under the id each device goes by now (a block set before a handover).
    for (const [id, b] of Object.entries(saved)) blocks.set(canonicalDevice(id), b);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') log.warn('ac blocks unreadable, starting empty', { err: String(err) });
  }
}

// A device handing its browser id over to the app's keeps its block.
onDeviceAlias((oldId, newId) => {
  const b = blocks.get(oldId);
  if (!b) return;
  blocks.delete(oldId);
  const cur = blocks.get(newId);
  // The block that lasts longer wins (null: for good).
  if (!cur || (cur.until != null && (b.until == null || b.until > cur.until))) blocks.set(newId, b);
  save();
});

function save(): void {
  const file = path.join(config.localDataDir, FILE);
  const text = JSON.stringify(Object.fromEntries(blocks), null, 1);
  queue = queue
    .then(async () => { await fs.promises.writeFile(`${file}.tmp`, text); await fs.promises.rename(`${file}.tmp`, file); })
    .catch((err) => log.warn('ac blocks write failed', { err: String(err) }));
}

const expired = (b: AcBlock, now: number) => b.until != null && Date.parse(b.until) <= now;

/** The device's block, if one is in force. */
export function blockOf(deviceId: string, now = Date.now()): AcBlock | null {
  const id = canonicalDevice(deviceId);
  const b = blocks.get(id);
  if (!b) return null;
  if (expired(b, now)) { blocks.delete(id); save(); return null; }
  return b;
}

/** Blocks a device for `hours`, or for good when null. */
export function setBlock(deviceId: string, hours: number | null, now = Date.now()): AcBlock {
  const b: AcBlock = { until: hours == null ? null : new Date(now + hours * 3_600_000).toISOString(), at: new Date(now).toISOString() };
  blocks.set(canonicalDevice(deviceId), b);
  save();
  return b;
}

export function removeBlock(deviceId: string): boolean {
  const had = blocks.delete(canonicalDevice(deviceId));
  if (had) save();
  return had;
}
