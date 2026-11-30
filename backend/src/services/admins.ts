// Who runs this server: admin people, each with the clients they use it
// from (the Android app, a browser), after openGym's profiles and device
// links. Admin belongs to a person, not a device: the app and the browser
// on one phone keep separate storage and can't share anything, so each
// is a client of its own, but both are the same person and one link joins
// them.
//
// Kept in local-data/admins.json (never in the database or anything
// shared):
//   people: { id, name, owner, created, clients: [{ id, h, device_id,
//             kind ('apk' | 'pwa'), host, created, last_seen }] }
//   links:  { id, code, h, person, by, created, exp, used? }  link codes
// A client signs in with a random key it keeps (header X-OpenTB-Admin);
// the file holds only its SHA-256, so a copy of the file signs nobody in.
// Link codes are kept in full (the admins see their codes again, with the
// time left, and who used each, under which device name), so the file is
// readable by its owner only (0600); a code is matched by its hash, works
// once and lasts a month.
//
// The first person is the owner, claimed from the server's own network
// while there is nobody. Only the owner adds and removes people; anyone
// links and removes their own clients. Every change goes to
// local-data/admin-log.jsonl.
//
// ADMIN_LAN=on (.env, off by default) also makes every device on the
// server's own network an admin, as before: the admin pages, without a
// person (so not the people page).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import { config } from '../config.js';
import { log } from '../log.js';
import { limitKey } from '../middleware/rateLimit.js';
import { DEVICE_HEADER, cleanDeviceId, deviceName } from './devices.js';

export const ADMIN_HEADER = 'X-OpenTB-Admin';
const FILE = 'admins.json';
const LOG_FILE = 'admin-log.jsonl';
// A month (the owner's call): time to reach a device that isn't at hand.
// Guessing one is still hopeless: 60 random bits, ten wrong tries per
// address per quarter hour, and each works once.
export const LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I
const CODE_LEN = 12;
// Live (unused, unexpired) codes per person; a newer one cancels the oldest.
const MAX_LIVE = 10;
// Used and expired codes kept per person, as a record.
const MAX_KEPT = 30;
const NAME_RE = /^[\p{L}\p{N} ._'-]{1,40}$/u;

export type Kind = 'apk' | 'pwa';
type Client = { id: string; h: string; device_id: string | null; kind: Kind; host: string | null; created: string; last_seen: string };
type Person = { id: string; name: string; owner: boolean; created: string; clients: Client[] };
type Used = { at: string; client: string; device_id: string | null; device_name: string | null; kind: Kind };
// by_client: the client it was made on (none when made before 0.5.1).
type Link = { id: string; code: string; h: string; person: string; by: string | null; by_client?: string; created: string; exp: number; used?: Used };
type Store = { people: Person[]; links: Link[] };

let store: Store = { people: [], links: [] };
let file = '';
let logFile = '';
let writable = false;
// The file was read (or there was none): until then nobody may claim the
// server, so a broken admins.json never hands it to whoever asks first.
let loaded = false;
let queue: Promise<void> = Promise.resolve();

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const randomId = (bytes: number) => crypto.randomBytes(bytes).toString('hex');
const cleanCode = (code: unknown) => (typeof code === 'string' ? code : '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) => sha('opentb-link:' + cleanCode(code));
const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a, 'hex'), y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export const cleanPersonName = (raw: unknown): string | null => {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return NAME_RE.test(name) ? name : null;
};

/** What a device uses: its id says it ("a…" the Android app, "w…" a browser). */
export const deviceKind = (id: string | null | undefined): Kind | null =>
  id?.startsWith('a') ? 'apk' : id?.startsWith('w') ? 'pwa' : null;

export async function initAdmins(): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  logFile = path.join(config.localDataDir, LOG_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (fs.existsSync(file)) {
      const data = JSON.parse(await fs.promises.readFile(file, 'utf8')) as Partial<Store> | null;
      if (!data || !Array.isArray(data.people)) throw new Error('admins.json has no people list');
      store = { people: data.people, links: Array.isArray(data.links) ? data.links : [] };
    }
    writable = true;
    loaded = true;
    log.info('admins ready', { people: store.people.length, lan_admin: config.adminLan });
  } catch (err) {
    log.warn('admins file unreadable: no admins until it is fixed', { file, err: String(err) });
  }
}

// Written whole, through a temporary file, so a crash never leaves half.
function save(): void {
  if (!writable) return;
  const text = JSON.stringify(store, null, 2);
  queue = queue
    .then(async () => {
      await fs.promises.writeFile(file + '.tmp', text, { mode: 0o600 });
      await fs.promises.rename(file + '.tmp', file);
    })
    .catch((err) => log.warn('admins write failed', { err: String(err) }));
}

export type LogEntry = { at: string; what: string; by: string | null; device: string | null; target?: string | null };
const recent: LogEntry[] = [];
function audit(what: string, by: Person | null, device: string | null, target?: string | null): void {
  const e: LogEntry = { at: now(), what, by: by?.name ?? null, device, target: target ?? null };
  recent.push(e);
  if (recent.length > 500) recent.shift();
  if (writable) {
    queue = queue
      .then(() => fs.promises.appendFile(logFile, JSON.stringify(e) + '\n'))
      .catch((err) => log.warn('admin log write failed', { err: String(err) }));
  }
}

/** The newest entries of the activity log, newest first. */
export async function adminLog(limit = 200): Promise<LogEntry[]> {
  if (writable && fs.existsSync(logFile)) {
    const lines = (await fs.promises.readFile(logFile, 'utf8')).trim().split('\n').slice(-limit);
    return lines.flatMap((l) => { try { return [JSON.parse(l) as LogEntry]; } catch { return []; } }).reverse();
  }
  return recent.slice(-limit).reverse();
}

/* ---- Who is calling ---- */

export type Caller = { person: Person; client: Client } | null;

/** The person and client whose key this call carries, if any. */
export function callerOf(c: Context): Caller {
  const key = c.req.header(ADMIN_HEADER);
  if (!key || key.length < 32 || key.length > 128) return null;
  const h = sha(key);
  for (const person of store.people) {
    const client = person.clients.find((x) => sameHash(x.h, h));
    if (client) {
      // Last seen, to the minute, saved at most every ten minutes.
      const at = now();
      if (Date.parse(at) - Date.parse(client.last_seen) > 10 * 60 * 1000) { client.last_seen = at; save(); }
      return { person, client };
    }
  }
  return null;
}

/** Nobody runs this server yet: the first person may claim it. */
export const unclaimed = () => loaded && store.people.length === 0;

/** The devices admin people use (services/deviceCleanup never removes them). */
export const adminDeviceIds = (): string[] =>
  store.people.flatMap((p) => p.clients.map((c) => c.device_id)).filter((id): id is string => !!id);

/* ---- Clients ---- */

function newClient(c: Context): { client: Client; key: string } {
  const key = crypto.randomBytes(32).toString('base64url');
  const device = cleanDeviceId(c.req.header(DEVICE_HEADER));
  const ua = c.req.header('user-agent') ?? '';
  const kind: Kind = /OpenTBAndroid\//.test(ua) ? 'apk' : deviceKind(device) ?? 'pwa';
  const host = (c.req.header('x-forwarded-host') ?? c.req.header('host') ?? '').slice(0, 100) || null;
  const at = now();
  return { key, client: { id: randomId(6), h: sha(key), device_id: device, kind, host, created: at, last_seen: at } };
}

/** The first person, from the server's own network: the owner. */
export function claimOwner(c: Context, name: string): { key: string; person: Person } | null {
  if (!unclaimed()) return null;
  const { client, key } = newClient(c);
  const person: Person = { id: randomId(6), name, owner: true, created: now(), clients: [client] };
  store.people.push(person);
  save();
  audit('owner claimed', person, client.device_id);
  return { key, person };
}

/* ---- Link codes ---- */

const live = (l: Link, t = Date.now()) => !l.used && l.exp > t;

// Codes of people still here, from this version on (older entries had no
// id); per person the live ones and the newest MAX_KEPT others.
function prune(): void {
  const keep: Link[] = [];
  for (const p of store.people) {
    const theirs = store.links.filter((l) => l.person === p.id && l.id && l.code).sort((a, b) => b.created.localeCompare(a.created));
    keep.push(...theirs.filter((l) => live(l)), ...theirs.filter((l) => !live(l)).slice(0, MAX_KEPT));
  }
  store.links = keep;
}

/**
 * A one-time code that adds a client to `person`: made on one of their
 * clients (or by the owner, for anyone). Up to MAX_LIVE live per person;
 * a newer one cancels the oldest.
 */
export function makeLink(person: Person, by: NonNullable<Caller>): { id: string; code: string; expires_at: string } {
  prune();
  const theirs = store.links.filter((l) => l.person === person.id && live(l)).sort((a, b) => a.created.localeCompare(b.created));
  if (theirs.length >= MAX_LIVE) store.links = store.links.filter((l) => l !== theirs[0]);
  const raw = Array.from(crypto.randomBytes(CODE_LEN), (b) => ALPHABET[b % ALPHABET.length]).join('');
  const code = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  const exp = Date.now() + LINK_TTL_MS;
  const link: Link = { id: randomId(6), code, h: hashCode(code), person: person.id, by: by.person.name, by_client: by.client.id, created: now(), exp };
  store.links.push(link);
  save();
  audit('link code made', by.person, null, person.id === by.person.id ? null : person.name);
  return { id: link.id, code, expires_at: new Date(exp).toISOString() };
}

/** Redeems a code: this client joins its person. A wrong, used or expired code all fail alike. */
export function redeemLink(c: Context, code: string): { key: string; person: Person } | null {
  prune();
  if (cleanCode(code).length !== CODE_LEN) return null;
  const h = hashCode(code);
  const link = store.links.find((l) => live(l) && sameHash(l.h, h));
  if (!link) return null;
  const person = store.people.find((p) => p.id === link.person);
  if (!person) return null;
  const { client, key } = newClient(c);
  link.used = {
    at: client.created, client: client.id, device_id: client.device_id,
    device_name: client.device_id ? deviceName(client.device_id) : null, kind: client.kind,
  };
  // The same app or browser linking again replaces its old key.
  person.clients = person.clients.filter((x) => !(x.device_id && x.device_id === client.device_id && x.host === client.host));
  person.clients.push(client);
  save();
  audit('client linked', person, client.device_id);
  return { key, person };
}

/** The codes `me` may see: their own, or (the owner) everyone's; newest first. */
export function listLinks(me: NonNullable<Caller>) {
  prune();
  const t = Date.now();
  return store.links
    .filter((l) => me.person.owner || l.person === me.person.id)
    .sort((a, b) => b.created.localeCompare(a.created))
    .map((l) => {
      const p = store.people.find((x) => x.id === l.person);
      return {
        id: l.id,
        code: l.code,
        person: { id: l.person, name: p?.name ?? '' },
        by: l.by,
        created: l.created,
        expires_at: new Date(l.exp).toISOString(),
        state: l.used ? 'used' : l.exp > t ? 'live' : 'expired',
        // The name the device has now, else the one it had then.
        used: l.used ? { ...l.used, device_name: (l.used.device_id && deviceName(l.used.device_id)) || l.used.device_name } : null,
      };
    });
}

/** Deletes a code (a live one stops working): your own, or anyone's for the owner. */
export function deleteLink(me: NonNullable<Caller>, id: string): 'ok' | 'not-found' | 'not-allowed' {
  const l = store.links.find((x) => x.id === id);
  if (!l) return 'not-found';
  if (l.person !== me.person.id && !me.person.owner) return 'not-allowed';
  store.links = store.links.filter((x) => x !== l);
  save();
  audit(live(l) ? 'link code cancelled' : 'link code deleted', me.person, null);
  return 'ok';
}

/* ---- People (the owner only) ---- */

export function addPerson(by: Person, name: string): Person {
  const person: Person = { id: randomId(6), name, owner: false, created: now(), clients: [] };
  store.people.push(person);
  save();
  audit('admin added', by, null, name);
  return person;
}

export const findPerson = (id: string) => store.people.find((p) => p.id === id) ?? null;

export function removePerson(by: Person, id: string): boolean {
  const p = findPerson(id);
  if (!p || p.owner) return false;
  store.people = store.people.filter((x) => x !== p);
  prune();
  save();
  audit('admin removed', by, null, p.name);
  return true;
}

/** Removes a client: your own, or anyone's for the owner. The owner keeps at least one. */
export function removeClient(by: Person, clientId: string): 'ok' | 'not-found' | 'not-allowed' | 'last-owner-client' {
  for (const p of store.people) {
    const cl = p.clients.find((x) => x.id === clientId);
    if (!cl) continue;
    if (p.id !== by.id && !by.owner) return 'not-allowed';
    if (p.owner && p.clients.length === 1) return 'last-owner-client';
    p.clients = p.clients.filter((x) => x !== cl);
    // Codes made on it stop working too.
    store.links = store.links.filter((l) => !(l.by_client === cl.id && live(l)));
    save();
    audit('client removed', by, cl.device_id, p.id === by.id ? null : p.name);
    return 'ok';
  }
  return 'not-found';
}

/** Everyone, as the admin page shows them. */
export function listPeople(me: Caller) {
  return store.people.map((p) => ({
    id: p.id,
    name: p.name,
    owner: p.owner,
    created: p.created,
    me: me?.person.id === p.id,
    clients: p.clients.map((x) => ({
      id: x.id,
      kind: x.kind,
      device_id: x.device_id,
      device_name: x.device_id ? deviceName(x.device_id) : null,
      host: x.host,
      created: x.created,
      last_seen: x.last_seen,
      me: me?.client.id === x.id,
    })),
  }));
}

/* ---- Failed codes, per address ---- */

const misses = new Map<string, { n: number; until: number }>();
const MISS_WINDOW_MS = 15 * 60 * 1000;
const MAX_MISSES = 10;

/** Too many wrong codes from this address lately. */
export function tooManyMisses(c: Context): boolean {
  const k = limitKey(c) ?? '?';
  const m = misses.get(k);
  return !!m && m.until > Date.now() && m.n >= MAX_MISSES;
}
export function missed(c: Context): void {
  const k = limitKey(c) ?? '?';
  if (misses.size > 10_000) for (const [key, m] of misses) if (m.until <= Date.now()) misses.delete(key);
  const m = misses.get(k);
  if (!m || m.until <= Date.now()) misses.set(k, { n: 1, until: Date.now() + MISS_WINDOW_MS });
  else m.n++;
}
