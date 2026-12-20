// Who may use this server (the index.ts gate, routes/access).
//
// Once the server has an owner, a NEW device needs a user invite from one
// of the admins before the app works: a code (XXXX-XXXX-XXXX) or a link
// with the code in it, made by any admin, that works once within 7 days.
// It is a different thing from the admin invite (services/admins): it
// lets a device use the app, nothing more.
//
// Devices let in stay in. The devices that had used the server before
// this existed (named, or seen) were let in when it started. An admin's
// signed-in device is let in too.
//
// Programs (the LED arrivals board, scripts) have no device: an admin
// makes them an ACCESS KEY, sent as the X-OpenTB-Key header or ?key=.
// It works until revoked.
//
// An admin can ask a device for a new name, with a message: until it
// gives one (a different name), the device sees the message and nothing
// else (RENAME).
//
// Kept in local-data/access.json (0600), codes and keys as hashes only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { log } from '../log.js';

export const KEY_HEADER = 'X-OpenTB-Key';
const FILE = 'access.json';
const INVITE_TTL_MS = 7 * 86_400_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I
export const MAX_RENAME_MESSAGE = 300;
const MAX_LABEL = 40;

export type Access = 'ok' | 'invite' | 'rename';
type How = 'existing' | 'invite' | 'admin' | 'handover';
type Grant = { at: string; how: How; by?: string };
type Invite = { id: string; h: string; by: string; created: string; exp: number };
type Key = { id: string; h: string; label: string; by: string; created: string; last_used: string | null };
type Rename = { message: string; by: string; at: string; old_name: string | null };
type Store = {
  version: 1;
  granted: Record<string, Grant>;
  invites: Invite[];
  keys: Key[];
  renames: Record<string, Rename>;
};

let store: Store = { version: 1, granted: {}, invites: [], keys: [], renames: {} };
let file = '';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const randomId = () => crypto.randomBytes(6).toString('hex');
const cleanCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) => sha('opentb-user-invite:' + cleanCode(code));
const hashKey = (key: string) => sha('opentb-access-key:' + key.trim());

function save(): void {
  if (!file) return;
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(store, null, 1), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  } catch (err) {
    log.warn('access file write failed (kept in memory)', { file, err: String(err) });
  }
}

/**
 * Reads local-data/access.json. The first time (no file yet), every device
 * in `existing` is let in: those that used the server before invites.
 */
export async function initAccess(opts: { dir: string; existing: Iterable<string> }): Promise<void> {
  file = path.join(opts.dir, FILE);
  store = { version: 1, granted: {}, invites: [], keys: [], renames: {} };
  try {
    if (fs.existsSync(file)) {
      store = { ...store, ...(JSON.parse(await fs.promises.readFile(file, 'utf8')) as Partial<Store>) };
      log.info('device access ready', { devices: Object.keys(store.granted).length, keys: store.keys.length });
      return;
    }
    const at = now();
    for (const id of opts.existing) store.granted[id] = { at, how: 'existing' };
    await fs.promises.mkdir(opts.dir, { recursive: true });
    save();
    log.info('device access started: devices already using the server let in', { devices: Object.keys(store.granted).length });
  } catch (err) {
    log.warn('access file unreadable: only admins, keys and new invites work until it is fixed', { file, err: String(err) });
  }
}

/** Whether this caller may use the app: let in, asked for an invite, or asked for a new name. */
export function accessOf(who: { device: string | null; admin?: boolean; key?: string | null }): Access {
  if (who.device && store.renames[who.device]) return 'rename';
  if (who.admin) return 'ok';
  if (who.key && keyOk(who.key)) return 'ok';
  return who.device && store.granted[who.device] ? 'ok' : 'invite';
}

function keyOk(key: string): boolean {
  const h = hashKey(key);
  const k = store.keys.find((x) => x.h === h);
  if (!k) return false;
  // Last used, saved at most once an hour (the board polls all day).
  if (!k.last_used || Date.now() - Date.parse(k.last_used) > 3_600_000) { k.last_used = now(); save(); }
  return true;
}

export const isGranted = (device: string): boolean => !!store.granted[device];

export function grantDevice(device: string, how: How, by?: string): void {
  if (store.granted[device]) return;
  store.granted[device] = { at: now(), how, ...(by ? { by } : {}) };
  save();
}

/* ---- User invites ---- */

function newCode(): string {
  const raw = Array.from(crypto.randomBytes(12), (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

const pruneInvites = () => { store.invites = store.invites.filter((i) => i.exp > Date.now()); };

/** A new user invite, by an admin; `madeAt` only for tests. */
export function makeUserInvite(by: string, madeAt = Date.now()): { id: string; code: string; expires_at: string } {
  pruneInvites();
  const code = newCode();
  const invite: Invite = { id: randomId(), h: hashCode(code), by, created: new Date(madeAt).toISOString(), exp: madeAt + INVITE_TTL_MS };
  store.invites.push(invite);
  save();
  return { id: invite.id, code, expires_at: new Date(invite.exp).toISOString() };
}

/** Uses up an invite for `device`, which is let in; false for a wrong, used or expired code. */
export function redeemUserInvite(code: string, device: string): boolean {
  pruneInvites();
  const h = hashCode(code);
  const invite = store.invites.find((i) => i.h === h);
  if (!invite) return false;
  store.invites = store.invites.filter((i) => i !== invite);
  store.granted[device] = { at: now(), how: 'invite', by: invite.by };
  save();
  return true;
}

export function cancelUserInvite(id: string): boolean {
  const before = store.invites.length;
  store.invites = store.invites.filter((i) => i.id !== id);
  if (store.invites.length === before) return false;
  save();
  return true;
}

/* ---- Access keys ---- */

export function cleanKeyLabel(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return s && s.length <= MAX_LABEL ? s : null;
}

/** A key for a program; the key itself is shown only now. */
export function makeAccessKey(by: string, label: string): { id: string; key: string } {
  const key = 'otb_' + crypto.randomBytes(24).toString('base64url');
  const k: Key = { id: randomId(), h: hashKey(key), label, by, created: now(), last_used: null };
  store.keys.push(k);
  save();
  return { id: k.id, key };
}

export function revokeAccessKey(id: string): boolean {
  const before = store.keys.length;
  store.keys = store.keys.filter((k) => k.id !== id);
  if (store.keys.length === before) return false;
  save();
  return true;
}

/* ---- Rename requests ---- */

export function cleanRenameMessage(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s && s.length <= MAX_RENAME_MESSAGE ? s : null;
}

export function requestRename(by: string, device: string, message: string, oldName: string | null): void {
  store.renames[device] = { message, by, at: now(), old_name: oldName };
  save();
}

export const renameRequest = (device: string): Rename | null => store.renames[device] ?? null;

export function cancelRename(device: string): boolean {
  if (!store.renames[device]) return false;
  delete store.renames[device];
  save();
  return true;
}

/** The device took `name`: a rename asked for ends if it differs from the old one. */
export function noteRenamed(device: string, name: string): boolean {
  const r = store.renames[device];
  if (!r) return false;
  if (r.old_name && r.old_name.toLocaleLowerCase() === name.toLocaleLowerCase()) return false;
  delete store.renames[device];
  save();
  return true;
}

/* ---- For the admins page ---- */

export function listAccess() {
  pruneInvites();
  return {
    invites: store.invites.map(({ id, by, created, exp }) => ({ id, by, created, expires_at: new Date(exp).toISOString() })),
    keys: store.keys.map(({ id, label, by, created, last_used }) => ({ id, label, by, created, last_used })),
    renames: Object.entries(store.renames).map(([device, r]) => ({ device, ...r })),
  };
}
