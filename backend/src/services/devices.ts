// The devices using this server, each known by a device id: a random id
// the web app makes once and keeps (lib/deviceId), or, in the Android
// app, one derived from Android's own id for the app, which survives
// clearing the app's data and reinstalling. Neither a browser nor an app
// can read the phone's MAC address (Android has hidden it since 6.0), so
// this id is what stands in for it: not the IP, which many devices share
// and one device changes, and not the name, which anyone can type.
//
// Every device has a name ("Andrei's phone"), asked for when the app is
// first opened. Names live in a file of their own on this server,
// local-data/devices.csv, never in the database or anything shared:
//
//   device_id,named_at,name
//
// one line per name given; a device's newest line is its name.
//
// Every API call carries its device's id (header X-OpenTB-Device), and
// requestDevice() tells the code running for that call which device it
// is (the info.stb throttle log uses it).

import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import type { MiddlewareHandler } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';

export const DEVICES_FILE = 'devices.csv';
const HEADER = 'device_id,named_at,name\n';
export const DEVICE_HEADER = 'X-OpenTB-Device';
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
// Letters (any language), digits, spaces and . _ ' - ; no commas or
// quotes, so the files stay plain CSV.
const NAME_RE = /^[\p{L}\p{N} ._'-]{1,40}$/u;

export function cleanDeviceId(raw: unknown): string | null {
  return typeof raw === 'string' && ID_RE.test(raw) ? raw : null;
}

export function cleanDeviceName(raw: unknown): string | null {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return NAME_RE.test(name) ? name : null;
}

const names = new Map<string, string>();
let file = '';
let writable = false;
let queue: Promise<void> = Promise.resolve();

// A phone that opened the web app through an older Android app had a
// browser id ("w…"); the newer app hands over its own ("a…"), and the page
// says which id it had before. The old id then stands for the new one
// (its AC reports count for it), recorded in
// local-data/device-aliases.csv: old_id,new_id,at.
const ALIASES_FILE = 'device-aliases.csv';
const aliases = new Map<string, string>();
const aliasListeners: Array<(oldId: string, newId: string) => void> = [];
let aliasFile = '';

/** The id a device goes by now (following any handover). */
export function canonicalDevice(id: string): string {
  let x = id;
  for (let i = 0; i < 5 && aliases.has(x); i++) x = aliases.get(x)!;
  return x;
}

export const onDeviceAlias = (fn: (oldId: string, newId: string) => void) => { aliasListeners.push(fn); };

/** Whether aliasDevice(oldId, newId) would take the handover. */
export const canAlias = (oldId: string, newId: string): boolean =>
  oldId.startsWith('w') && newId.startsWith('a') && !aliases.has(oldId);

/** A browser id handed over to an Android app id; false when not allowed. */
export function aliasDevice(oldId: string, newId: string): boolean {
  if (!canAlias(oldId, newId)) return false;
  aliases.set(oldId, newId);
  for (const fn of aliasListeners) fn(oldId, newId);
  if (writable) {
    queue = queue
      .then(() => fs.promises.appendFile(aliasFile, `${oldId},${newId},${new Date().toISOString()}\n`))
      .catch((err) => log.warn('device aliases write failed', { err: String(err) }));
  }
  return true;
}

export async function initDevices(): Promise<void> {
  file = path.join(config.localDataDir, DEVICES_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (!fs.existsSync(file)) await fs.promises.writeFile(file, HEADER);
    const text = await fs.promises.readFile(file, 'utf8');
    // A file edited on Windows ends its lines in \r\n.
    for (const l of text.split(/\r?\n/).slice(1)) {
      const [id, , ...rest] = l.split(',');
      const name = rest.join(',');
      if (cleanDeviceId(id) && name) names.set(id, name);
    }
    aliasFile = path.join(config.localDataDir, ALIASES_FILE);
    if (fs.existsSync(aliasFile)) {
      for (const l of (await fs.promises.readFile(aliasFile, 'utf8')).split('\n')) {
        const [from, to] = l.split(',');
        if (cleanDeviceId(from) && cleanDeviceId(to)) aliases.set(from, to);
      }
    }
    writable = true;
    log.info('device names ready', { file, devices: names.size, handovers: aliases.size });
  } catch (err) {
    log.warn('device names file unavailable (names kept in memory only); on the host run: mkdir -p local-data && chmod a+rwx local-data', { file, err: String(err) });
  }
}

/** Records a device's name; only a change is written. */
export function nameDevice(id: string, name: string): void {
  if (names.get(id) === name) return;
  names.set(id, name);
  if (!writable) return;
  const at = new Date().toISOString();
  queue = queue
    .then(() => fs.promises.appendFile(file, `${id},${at},${name}\n`))
    .catch((err) => log.warn('device names write failed', { err: String(err) }));
}

export const deviceName = (id: string): string | null => names.get(id) ?? null;

/** Every named device, ids handed over to another left out, by name. */
export function namedDevices(): Array<{ id: string; name: string }> {
  return [...names].filter(([id]) => !aliases.has(id))
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Removes devices for good (services/deviceCleanup): their names, and the
 * handovers from or to them. devices.csv and device-aliases.csv are
 * rewritten in the same queue as new names (none can slip in between and be
 * lost), each through a temporary file, after a copy of the old one (.bak).
 */
export async function forgetDevices(ids: ReadonlySet<string>): Promise<void> {
  if (!ids.size) return;
  for (const id of ids) names.delete(id);
  for (const [from, to] of [...aliases]) {
    if (ids.has(to) || ids.has(from)) { aliases.delete(from); names.delete(from); }
  }
  if (!writable) return;
  const rewrite = async (target: string, keep: (cols: string[]) => boolean) => {
    if (!fs.existsSync(target)) return;
    const lines = (await fs.promises.readFile(target, 'utf8')).split(/\r?\n/);
    await fs.promises.copyFile(target, `${target}.bak`);
    const kept = lines.filter((l, i) => (target === file && i === 0) || (l && keep(l.split(','))));
    const tmp = `${target}.tmp`;
    await fs.promises.writeFile(tmp, kept.join('\n') + '\n');
    await fs.promises.rename(tmp, target);
  };
  queue = queue
    .then(() => rewrite(file, ([id]) => names.has(id)))
    .then(() => rewrite(aliasFile, ([from, to]) => aliases.get(from) === to))
    .catch((err) => log.warn('device clean-up write failed', { err: String(err) }));
  await queue;
}

/* ---- Which device the running call is for ---- */

const current = new AsyncLocalStorage<string | null>();

export const deviceContext: MiddlewareHandler = (c, next) =>
  current.run(cleanDeviceId(c.req.header(DEVICE_HEADER)), next);

/** The device whose API call this code runs for; null for the server's own jobs. */
export const requestDevice = (): string | null => current.getStore() ?? null;
/** Whether this code runs for an API call (with or without a device id), not a server job. */
export const inRequest = (): boolean => current.getStore() !== undefined;
