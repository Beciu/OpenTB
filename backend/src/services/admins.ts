// Who runs this server, and how they sign in (routes/admins).
//
// An admin is a PERSON with passkeys: a fingerprint, face or screen lock
// on a phone or computer, synced by the phone's password manager, so a new
// phone of the same person needs nothing. Nothing here is a password, and
// a passkey works only on this server's own address, so it can't be
// phished. Signing in gives a SESSION: a random token in a cookie the page
// itself can't read (HttpOnly), sent only by this site's own pages
// (SameSite=Strict, plus the Origin check in routes/admins). The file holds
// only each token's SHA-256, so a copy of it signs nobody in.
//
// Where a passkey can't be used (the home address over plain http, the
// Android app), a device asks to be APPROVED: it shows a number, and the
// person picks that number among three on a device already signed in,
// after a fingerprint there. The request lasts two minutes.
//
// Risky changes (adding or removing admins, passkeys or other people's
// devices, approving a device) need a FRESH session: a passkey used in the
// last 5 minutes, or a one-time code used in the last 10.
//
// One-time codes: an INVITE, made by the owner for a new admin (24 h,
// once), and the SETUP code, which only someone at the server can read: the
// backend writes it to its log while nobody runs the server, and
// `node dist/tools/adminCode.js` makes one for the owner at any time (a
// lost phone). Codes are stored only as hashes.
//
// Kept in local-data/admins.json (0600), never in the database. Every
// change goes to local-data/admin-log.jsonl. The devices that used the
// old admin keys (before 0.6.0) swap them once for a session, for 14 days.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { log } from '../log.js';
import { clientKey, limitKey } from '../middleware/rateLimit.js';
import { DEVICE_HEADER, cleanDeviceId, deviceName } from './devices.js';

// shortcut: the old admin keys (before 0.6.0) swap for a session for 14 days only; remove
// ADMIN_HEADER, swapLegacyKey, Store.legacy, POST /admins/migrate and lib/adminAuth's swapOldKey after 0.6.1.
const ADMIN_HEADER = 'X-OpenTB-Admin';
const COOKIE = 'opentb_admin';
const FILE = 'admins.json';
const LOG_FILE = 'admin-log.jsonl';
const SETUP_FILE = 'admin-setup.json';

const SESSION_IDLE_MS = 30 * 86_400_000;      // signed out after 30 days unused
const SESSION_MAX_MS = 180 * 86_400_000;      // and after 180 days in any case
const FRESH_PASSKEY_MS = 5 * 60_000;
const FRESH_CODE_MS = 10 * 60_000;
const INVITE_TTL_MS = 24 * 3_600_000;
export const SETUP_TTL_MS = 3_600_000;
const APPROVE_TTL_MS = 2 * 60_000;
const CHALLENGE_TTL_MS = 5 * 60_000;
const LEGACY_DAYS = 14;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I
const CODE_LEN = 12;
const NAME_RE = /^[\p{L}\p{N} ._'-]{1,40}$/u;

export type Kind = 'apk' | 'pwa';
type How = 'passkey' | 'approved' | 'code' | 'legacy';
// What @simplewebauthn says to keep per credential: id, public key, counter,
// transports, and whether it is single- or multi-device and backed up.
type Passkey = {
  id: string; key: string; counter: number; transports?: string[];
  device_type?: 'singleDevice' | 'multiDevice'; backed_up?: boolean;
  rp: string; label: string; created: string; last_used: string | null;
};
type Person = { id: string; name: string; owner: boolean; created: string; user_id: string; passkeys: Passkey[] };
type Session = {
  id: string; h: string; person: string; how: How; passkey?: string;
  device_id: string | null; kind: Kind; label: string; host: string | null;
  created: string; last_seen: string; exp: number; fresh_until: number;
};
type Invite = { id: string; h: string; person: string; by: string; created: string; exp: number };
type Legacy = { h: string; person: string; until: number };
type Store = { version: 2; people: Person[]; sessions: Session[]; invites: Invite[]; legacy: Legacy[] };

let store: Store = { version: 2, people: [], sessions: [], invites: [], legacy: [] };
let file = '';
let logFile = '';
let writable = false;
// The file was read (or there was none): until then nobody may set the
// server up, so a broken admins.json never hands it to whoever asks first.
let loaded = false;
let queue: Promise<void> = Promise.resolve();

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const now = () => new Date().toISOString();
const randomId = (bytes: number) => crypto.randomBytes(bytes).toString('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const cleanCode = (code: unknown) => (typeof code === 'string' ? code : '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code: string) => sha('opentb-code:' + cleanCode(code));
const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a, 'hex'), y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
/** A one-time code: 60 random bits, as XXXX-XXXX-XXXX. */
function newCode(): string {
  const raw = Array.from(crypto.randomBytes(CODE_LEN), (b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

export const cleanPersonName = (raw: unknown): string | null => {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return NAME_RE.test(name) ? name : null;
};

/** What a device uses: its id says it ("a…" the Android app, "w…" a browser). */
export const deviceKind = (id: string | null | undefined): Kind | null =>
  id?.startsWith('a') ? 'apk' : id?.startsWith('w') ? 'pwa' : null;

/* ---- The file ---- */

type V1 = { people?: Array<{ id: string; name: string; owner: boolean; created: string; clients?: Array<{ h: string }> }> };

export async function initAdmins(): Promise<void> {
  file = path.join(config.localDataDir, FILE);
  logFile = path.join(config.localDataDir, LOG_FILE);
  try {
    await fs.promises.mkdir(config.localDataDir, { recursive: true });
    if (fs.existsSync(file)) {
      const raw = await fs.promises.readFile(file, 'utf8');
      const data = JSON.parse(raw) as (Partial<Store> & V1) | null;
      if (!data || !Array.isArray(data.people)) throw new Error('admins.json has no people list');
      if (data.version === 2) {
        store = { version: 2, people: data.people as Person[], sessions: data.sessions ?? [], invites: data.invites ?? [], legacy: data.legacy ?? [] };
      } else {
        // Before 0.6.0: people with client keys and link codes. The keys
        // may be swapped once for a session for LEGACY_DAYS; the codes go.
        // writeFile, not copyFile: copyFile fails on some mounted folders.
        await fs.promises.writeFile(file + '.v1-backup', raw, { mode: 0o600 });
        const until = Date.now() + LEGACY_DAYS * 86_400_000;
        const v1 = data as V1;
        store = {
          version: 2,
          people: (v1.people ?? []).map((p) => ({ id: p.id, name: p.name, owner: p.owner, created: p.created, user_id: token(), passkeys: [] })),
          sessions: [],
          invites: [],
          legacy: (v1.people ?? []).flatMap((p) => (p.clients ?? []).map((c) => ({ h: c.h, person: p.id, until }))),
        };
        writable = true;
        save();
        log.info('admins moved to passkeys', { people: store.people.length, old_keys: store.legacy.length });
      }
    }
    writable = true;
    loaded = true;
    log.info('admins ready', { people: store.people.length, sessions: store.sessions.length });
    if (unclaimed()) await writeSetupCode('setup');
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

/** An entry in the admin activity log, for the other admin services (services/access). */
export const adminAudit = audit;

/** The newest entries of the activity log, newest first. */
export async function adminLog(limit = 200): Promise<LogEntry[]> {
  if (writable && fs.existsSync(logFile)) {
    const lines = (await fs.promises.readFile(logFile, 'utf8')).trim().split('\n').slice(-limit);
    return lines.flatMap((l) => { try { return [JSON.parse(l) as LogEntry]; } catch { return []; } }).reverse();
  }
  return recent.slice(-limit).reverse();
}

/* ---- The setup code ---- */

// One live code at a time, in local-data/admin-setup.json: its hash and
// end. Written here while nobody runs the server, and by tools/adminCode
// (run at the server) for the owner. Read again at each try, so a code the
// tool made works without a restart.
const setupFile = () => path.join(config.localDataDir, SETUP_FILE);
export async function writeSetupCode(purpose: 'setup' | 'recovery'): Promise<string> {
  const code = newCode();
  const f = setupFile();
  await fs.promises.writeFile(f + '.tmp', JSON.stringify({ h: hashCode(code), exp: Date.now() + SETUP_TTL_MS }), { mode: 0o600 });
  await fs.promises.rename(f + '.tmp', f);
  if (purpose === 'setup') {
    // The only way to the code: the server's own log (docker compose logs backend).
    log.warn(`ADMIN SETUP CODE ${code} - nobody runs this server yet. Enter it in Settings > Admins within an hour.`);
  }
  return code;
}
async function takeSetupCode(code: string): Promise<boolean> {
  const f = setupFile();
  let data: { h?: string; exp?: number } | null = null;
  try { data = JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return false; }
  if (!data?.h || !data.exp || data.exp < Date.now() || !sameHash(data.h, hashCode(code))) return false;
  await fs.promises.rm(f, { force: true });   // once
  return true;
}

/* ---- Sessions ---- */

export type Caller = { person: Person; session: Session } | null;

const isFresh = (s: Session) => s.fresh_until > Date.now();

function prune(): void {
  const t = Date.now();
  const before = store.sessions.length + store.invites.length + store.legacy.length;
  store.sessions = store.sessions.filter((s) => s.exp > t && store.people.some((p) => p.id === s.person));
  store.invites = store.invites.filter((i) => i.exp > t && store.people.some((p) => p.id === i.person));
  store.legacy = store.legacy.filter((l) => l.until > t && store.people.some((p) => p.id === l.person));
  if (store.sessions.length + store.invites.length + store.legacy.length !== before) save();
}

/** The person and session this call's cookie belongs to, if any. */
export function callerOf(c: Context): Caller {
  const raw = getCookie(c, COOKIE);
  if (!raw || raw.length < 32 || raw.length > 128) return null;
  const h = sha(raw);
  const t = Date.now();
  const session = store.sessions.find((s) => sameHash(s.h, h));
  if (!session || session.exp <= t) return null;
  const person = store.people.find((p) => p.id === session.person);
  if (!person) return null;
  // Last seen and the idle end, saved at most every ten minutes.
  if (t - Date.parse(session.last_seen) > 10 * 60_000) {
    session.last_seen = now();
    if (session.how !== 'legacy') session.exp = Math.min(t + SESSION_IDLE_MS, Date.parse(session.created) + SESSION_MAX_MS);
    save();
  }
  return { person, session };
}

/** Nobody runs this server yet: the setup code makes the first person, the owner. */
export const unclaimed = () => loaded && store.people.length === 0;

/** The devices admin people use (services/deviceCleanup never removes them). */
export const adminDeviceIds = (): string[] =>
  [...new Set(store.sessions.map((s) => s.device_id).filter((id): id is string => !!id))];

// The cookie: Secure on https (the page's own address says which).
function isHttps(c: Context): boolean {
  const o = c.req.header('origin') ?? c.req.header('referer') ?? '';
  return o.startsWith('https://') || (c.req.header('x-forwarded-proto') ?? '').split(',')[0]?.trim() === 'https';
}
function startSession(c: Context, person: Person, how: How, extra: { passkey?: string; fresh_ms?: number; device?: { id: string | null; kind: Kind; label: string } } = {}): Session {
  const raw = token();
  const t = Date.now();
  const device = extra.device ?? describeDevice(c);
  // This browser's earlier session (another person's, or its own) ends.
  const old = callerOf(c);
  if (old) store.sessions = store.sessions.filter((s) => s !== old.session);
  const session: Session = {
    id: randomId(6), h: sha(raw), person: person.id, how, ...(extra.passkey ? { passkey: extra.passkey } : {}),
    device_id: device.id, kind: device.kind, label: device.label,
    host: (c.req.header('x-forwarded-host') ?? c.req.header('host') ?? '').slice(0, 100) || null,
    created: now(), last_seen: now(),
    exp: how === 'legacy' ? t : t + SESSION_IDLE_MS,
    fresh_until: extra.fresh_ms ? t + extra.fresh_ms : 0,
  };
  store.sessions.push(session);
  save();
  setCookie(c, COOKIE, raw, {
    path: '/api/v1', httpOnly: true, sameSite: 'Strict', secure: isHttps(c),
    maxAge: Math.floor(SESSION_MAX_MS / 1000),
  });
  return session;
}

// ownName: the name the device gave itself (Settings). Not for strangers asking
// to be approved: they could call themselves after an admin's phone.
function describeDevice(c: Context, ownName = true): { id: string | null; kind: Kind; label: string } {
  const id = cleanDeviceId(c.req.header(DEVICE_HEADER));
  const ua = c.req.header('user-agent') ?? '';
  const kind: Kind = /OpenTBAndroid\//.test(ua) ? 'apk' : deviceKind(id) ?? 'pwa';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const label = (ownName && id && deviceName(id)) || (kind === 'apk' ? 'OpenTB app' : [browser, os].filter(Boolean).join(' on '));
  return { id, kind, label: label.slice(0, 60) };
}

export function signOut(c: Context): void {
  const me = callerOf(c);
  if (me) {
    store.sessions = store.sessions.filter((s) => s !== me.session);
    save();
    audit('signed out', me.person, me.session.device_id);
  }
  deleteCookie(c, COOKIE, { path: '/api/v1' });
}

/** The device's old admin key (before 0.6.0), swapped once for a session until the swap window ends. */
export function swapLegacyKey(c: Context): Person | null {
  prune();
  const key = c.req.header(ADMIN_HEADER);
  if (!key || key.length < 32 || key.length > 128) return null;
  const h = sha(key);
  const l = store.legacy.find((x) => sameHash(x.h, h));
  const person = l && store.people.find((p) => p.id === l.person);
  if (!l || !person) return null;
  store.legacy = store.legacy.filter((x) => x !== l);
  const s = startSession(c, person, 'legacy');
  s.exp = l.until;
  save();
  audit('old key swapped', person, s.device_id);
  return person;
}

/* ---- One-time codes: invites and the setup code ---- */

const misses = new Map<string, { n: number; until: number }>();
const MISS_WINDOW_MS = 15 * 60_000;
const MAX_MISSES = 10;
/** Too many wrong codes from this address lately. */
export function tooManyMisses(c: Context): boolean {
  const m = misses.get(limitKey(c) ?? '?');
  return !!m && m.until > Date.now() && m.n >= MAX_MISSES;
}
export function missed(c: Context): void {
  const k = limitKey(c) ?? '?';
  if (misses.size > 10_000) for (const [key, m] of misses) if (m.until <= Date.now()) misses.delete(key);
  const m = misses.get(k);
  if (!m || m.until <= Date.now()) misses.set(k, { n: 1, until: Date.now() + MISS_WINDOW_MS });
  else m.n++;
}

export type CodeResult =
  | { ok: true; person: Person; what: 'setup' | 'recovery' | 'invite' }
  | { ok: false; error: 'CODE_INVALID' | 'NAME_REQUIRED' };

/** An invite or the setup code: this device is signed in as its person, fresh, to add a passkey. */
export async function redeemCode(c: Context, code: string, name: unknown): Promise<CodeResult> {
  prune();
  if (cleanCode(code).length !== CODE_LEN) return { ok: false, error: 'CODE_INVALID' };
  const h = hashCode(code);
  const invite = store.invites.find((i) => sameHash(i.h, h));
  if (invite) {
    const person = store.people.find((p) => p.id === invite.person)!;
    store.invites = store.invites.filter((i) => i !== invite);
    const s = startSession(c, person, 'code', { fresh_ms: FRESH_CODE_MS });
    audit('invite used', person, s.device_id);
    return { ok: true, person, what: 'invite' };
  }
  if (!loaded) return { ok: false, error: 'CODE_INVALID' };
  // The setup code: check the name before using the code up.
  const first = unclaimed();
  const cleanName = first ? cleanPersonName(name) : null;
  if (first && !cleanName) return { ok: false, error: 'NAME_REQUIRED' };
  if (!(await takeSetupCode(code))) return { ok: false, error: 'CODE_INVALID' };
  let person: Person;
  if (unclaimed()) {
    person = { id: randomId(6), name: cleanName!, owner: true, created: now(), user_id: token(), passkeys: [] };
    store.people.push(person);
  } else {
    person = store.people.find((p) => p.owner)!;
  }
  const s = startSession(c, person, 'code', { fresh_ms: FRESH_CODE_MS });
  audit(first ? 'server set up' : 'setup code used', person, s.device_id);
  return { ok: true, person, what: first ? 'setup' : 'recovery' };
}

/** An invite for a new admin (the owner only): a link that works once, for a day. */
export function makeInvite(by: Person, person: Person): { code: string; expires_at: string } {
  prune();
  // One live invite per person: a new one replaces it.
  store.invites = store.invites.filter((i) => i.person !== person.id);
  const code = newCode();
  const exp = Date.now() + INVITE_TTL_MS;
  store.invites.push({ id: randomId(6), h: hashCode(code), person: person.id, by: by.name, created: now(), exp });
  save();
  audit('invite made', by, null, person.name);
  return { code, expires_at: new Date(exp).toISOString() };
}

/* ---- Passkeys ---- */

/**
 * The page at `origin` is this server's own: same name, and the same port
 * when the proxy passes it (nginx `proxy_set_header Host $http_host;`).
 * Browsers treat every port of a name as one site, so another app on the
 * same name at another port only differs by its port.
 */
export function sameServer(c: Context, origin: string | undefined): boolean {
  if (!origin) return false;
  let o: URL;
  try { o = new URL(origin); } catch { return false; }
  const m = served(c);
  if (!m || m[1] !== o.hostname.toLowerCase()) return false;
  // shortcut: a proxy that drops the port (Host $host) leaves only the name to check.
  return !m[2] || m[2] === (o.port || (o.protocol === 'https:' ? '443' : '80'));
}

// The address this request came to, split into name and port (if passed).
const served = (c: Context) =>
  /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec((c.req.header('x-forwarded-host') ?? c.req.header('host') ?? '').split(',')[0].trim().toLowerCase());

/** The name this request came to, without the port. */
export const servedName = (c: Context): string => served(c)?.[1] ?? '';

// Where passkeys work: a page served under a name (not an address), over
// https or on localhost. The name is the passkey's "relying party": a
// passkey made here works nowhere else.

export function passkeyPlace(c: Context): { rpID: string; origin: string } | null {
  const origin = c.req.header('origin');
  if (!origin) return null;
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (!host || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  if (u.protocol !== 'https:' && host !== 'localhost') return null;
  // The page that asks is this server's own (name and, when passed, port).
  if (!sameServer(c, origin)) return null;
  return { rpID: host, origin: u.origin };
}

type Challenge = { challenge: string; purpose: 'register' | 'login'; rpID: string; origin: string; session?: string; exp: number };
const challenges = new Map<string, Challenge>();
function keepChallenge(ch: Omit<Challenge, 'exp'>): string {
  const t = Date.now();
  if (challenges.size > 1000) for (const [k, v] of challenges) if (v.exp <= t) challenges.delete(k);
  if (challenges.size > 1000) challenges.clear();
  const ticket = randomId(16);
  challenges.set(ticket, { ...ch, exp: t + CHALLENGE_TTL_MS });
  return ticket;
}
function takeChallenge(ticket: unknown, purpose: Challenge['purpose']): Challenge | null {
  if (typeof ticket !== 'string') return null;
  const ch = challenges.get(ticket);
  challenges.delete(ticket);   // once, right or wrong
  return ch && ch.purpose === purpose && ch.exp > Date.now() ? ch : null;
}

/** May this session add a passkey: fresh, or its person has none yet. */
export const mayAddPasskey = (me: NonNullable<Caller>) => isFresh(me.session) || me.person.passkeys.length === 0;

export async function registrationOptions(c: Context, me: NonNullable<Caller>) {
  const place = passkeyPlace(c);
  if (!place) return null;
  const options = await generateRegistrationOptions({
    rpName: 'OpenTB',
    rpID: place.rpID,
    userName: me.person.name,
    userDisplayName: me.person.name,
    userID: Buffer.from(me.person.user_id, 'base64url'),
    attestationType: 'none',
    excludeCredentials: me.person.passkeys.filter((k) => k.rp === place.rpID).map((k) => ({ id: k.id, transports: k.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  const ticket = keepChallenge({ challenge: options.challenge, purpose: 'register', ...place, session: me.session.id });
  return { ticket, options };
}

export async function finishRegistration(me: NonNullable<Caller>, ticket: unknown, response: unknown): Promise<Passkey | null> {
  const ch = takeChallenge(ticket, 'register');
  if (!ch || ch.session !== me.session.id) return null;
  let v;
  try {
    v = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: ch.challenge, expectedOrigin: ch.origin, expectedRPID: ch.rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    log.info('passkey registration refused', { err: String(err) });
    return null;
  }
  if (!v.verified) return null;
  const { credential: cred, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
  if (store.people.some((p) => p.passkeys.some((k) => k.id === cred.id))) return null;
  const pk: Passkey = {
    id: cred.id, key: Buffer.from(cred.publicKey).toString('base64url'), counter: cred.counter,
    ...(cred.transports ? { transports: cred.transports } : {}),
    device_type: credentialDeviceType, backed_up: credentialBackedUp,
    rp: ch.rpID, label: me.session.label, created: now(), last_used: now(),
  };
  me.person.passkeys.push(pk);
  // The fingerprint just given counts as a fresh sign-in.
  me.session.fresh_until = Date.now() + FRESH_PASSKEY_MS;
  me.session.passkey = pk.id;
  if (me.session.how !== 'passkey') me.session.how = 'passkey';
  if (me.session.exp < Date.now() + SESSION_IDLE_MS) me.session.exp = Date.now() + SESSION_IDLE_MS;
  save();
  audit('passkey added', me.person, me.session.device_id);
  return pk;
}

export async function loginOptions(c: Context) {
  const place = passkeyPlace(c);
  if (!place) return null;
  const me = callerOf(c);
  // Signed in already (the fingerprint before a risky change): only this person's passkeys.
  const mine = me?.person.passkeys.filter((k) => k.rp === place.rpID).map((k) => ({ id: k.id, transports: k.transports })) ?? [];
  const options = await generateAuthenticationOptions({
    rpID: place.rpID, userVerification: 'required', ...(mine.length ? { allowCredentials: mine } : {}),
  });
  const ticket = keepChallenge({ challenge: options.challenge, purpose: 'login', ...place, ...(me ? { session: me.session.id } : {}) });
  return { ticket, options };
}

/**
 * A passkey sign-in. Signed in already as the same person: that session
 * just becomes fresh (the fingerprint before a risky change). Otherwise a
 * new session.
 */
export async function finishLogin(c: Context, ticket: unknown, response: unknown): Promise<{ person: Person; renewed: boolean } | null> {
  const ch = takeChallenge(ticket, 'login');
  const r = response as AuthenticationResponseJSON | null;
  if (!ch || !r || typeof r.id !== 'string') return null;
  let person: Person | undefined;
  let pk: Passkey | undefined;
  for (const p of store.people) {
    pk = p.passkeys.find((k) => k.id === r.id && k.rp === ch.rpID);
    if (pk) { person = p; break; }
  }
  if (!person || !pk) return null;
  // The library leaves this WebAuthn step to us: a returned user handle must be this person's.
  const handle = r.response?.userHandle;
  if (handle && handle !== person.user_id) return null;
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response: r, expectedChallenge: ch.challenge, expectedOrigin: ch.origin, expectedRPID: ch.rpID,
      credential: { id: pk.id, publicKey: Buffer.from(pk.key, 'base64url'), counter: pk.counter, transports: pk.transports },
      requireUserVerification: true,
    });
  } catch (err) {
    log.info('passkey sign-in refused', { err: String(err) });
    return null;
  }
  if (!v.verified) return null;
  pk.counter = v.authenticationInfo.newCounter;
  pk.backed_up = v.authenticationInfo.credentialBackedUp;   // a single passkey can become backed up later
  pk.last_used = now();
  const me = callerOf(c);
  if (me && ch.session === me.session.id) {
    // Asked while signed in: another admin's passkey on this device must not switch the session.
    if (me.person.id !== person.id) return null;
    me.session.fresh_until = Date.now() + FRESH_PASSKEY_MS;
    save();
    return { person, renewed: true };
  }
  const s = startSession(c, person, 'passkey', { passkey: pk.id, fresh_ms: FRESH_PASSKEY_MS });
  audit('signed in', person, s.device_id);
  return { person, renewed: false };
}

/* ---- Approving a device ---- */

type Approval = {
  id: string; secret_h: string; number: number; choices: number[];
  device: { id: string | null; kind: Kind; label: string }; ip: string | null; net: string | null;
  created: number; exp: number; state: 'pending' | 'approved' | 'denied'; person?: string; by?: string;
};
const approvals = new Map<string, Approval>();
const MAX_PENDING = 200;   // all networks together; one network gets MAX_PENDING_PER_NET
const MAX_PENDING_PER_NET = 3;

function sweepApprovals(): void {
  const t = Date.now();
  // A decided request waits a minute for its device to come for the answer.
  for (const [k, a] of approvals) if (a.exp + 60_000 <= t) approvals.delete(k);
}
const twoDigits = () => 10 + crypto.randomInt(90);

/** A device asks to be signed in: it shows `number`, an admin picks it elsewhere. */
export function requestApproval(c: Context): { id: string; secret: string; number: number; expires_at: string } | 'busy' {
  sweepApprovals();
  const net = limitKey(c);
  const pending = [...approvals.values()].filter((a) => a.state === 'pending' && a.exp > Date.now());
  if (pending.length >= MAX_PENDING || pending.filter((a) => a.net === net).length >= MAX_PENDING_PER_NET) return 'busy';
  const number = twoDigits();
  const choices = new Set([number]);
  while (choices.size < 3) choices.add(twoDigits());
  const secret = token();
  const t = Date.now();
  const a: Approval = {
    id: randomId(8), secret_h: sha(secret), number,
    // In number order: the position says nothing (a random-compare sort put the real one first 59% of the time).
    choices: [...choices].sort((a, b) => a - b),
    device: describeDevice(c, false), ip: clientKey(c), net, created: t, exp: t + APPROVE_TTL_MS, state: 'pending',
  };
  approvals.set(a.id, a);
  return { id: a.id, secret, number, expires_at: new Date(a.exp).toISOString() };
}
/** The device that asked comes for the answer: when approved, it is signed in now. */
export function pollApproval(c: Context, id: unknown, secret: unknown): { state: 'pending' | 'approved' | 'denied' | 'expired'; person?: Person } {
  const a = typeof id === 'string' ? approvals.get(id) : undefined;
  if (!a || typeof secret !== 'string' || !sameHash(a.secret_h, sha(secret))) return { state: 'expired' };
  if (a.state === 'denied') { approvals.delete(a.id); return { state: 'denied' }; }
  if (a.state === 'pending') return a.exp > Date.now() ? { state: 'pending' } : { state: 'expired' };
  approvals.delete(a.id);
  const person = store.people.find((p) => p.id === a.person);
  if (!person) return { state: 'expired' };
  const s = startSession(c, person, 'approved', { device: a.device });
  audit('device approved', person, s.device_id, a.by ?? null);
  return { state: 'approved', person };
}

/** The requests an admin may answer now. */
export function pendingApprovals() {
  sweepApprovals();
  const t = Date.now();
  return [...approvals.values()]
    .filter((a) => a.state === 'pending' && a.exp > t)
    .map((a) => ({ id: a.id, label: a.device.label, kind: a.device.kind, ip: a.ip, created: new Date(a.created).toISOString(), expires_at: new Date(a.exp).toISOString(), choices: a.choices }));
}

/** An admin answers: the right number signs that device in as them; a wrong one refuses it. */
export function answerApproval(me: NonNullable<Caller>, id: string, number: unknown): 'approved' | 'wrong-number' | 'not-found' {
  const a = approvals.get(id);
  if (!a || a.state !== 'pending' || a.exp <= Date.now()) return 'not-found';
  if (number !== a.number) {
    a.state = 'denied';
    audit('device refused (wrong number)', me.person, a.device.id);
    return 'wrong-number';
  }
  a.state = 'approved';
  a.person = me.person.id;
  a.by = me.session.label;
  return 'approved';
}
export function denyApproval(me: NonNullable<Caller>, id: string): boolean {
  const a = approvals.get(id);
  if (!a || a.state !== 'pending') return false;
  a.state = 'denied';
  audit('device refused', me.person, a.device.id);
  return true;
}

/* ---- People, passkeys and sessions ---- */

export const isFreshCaller = (me: NonNullable<Caller>) => isFresh(me.session);

export function addPerson(by: Person, name: string): Person {
  const person: Person = { id: randomId(6), name, owner: false, created: now(), user_id: token(), passkeys: [] };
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

/** Removes a passkey (yours, or anyone's for the owner) and the sessions signed in with it. */
export function removePasskey(me: NonNullable<Caller>, id: string): 'ok' | 'not-found' | 'not-allowed' | 'last-owner-passkey' {
  for (const p of store.people) {
    const k = p.passkeys.find((x) => x.id === id);
    if (!k) continue;
    if (p.id !== me.person.id && !me.person.owner) return 'not-allowed';
    if (p.owner && p.passkeys.length === 1) return 'last-owner-passkey';
    p.passkeys = p.passkeys.filter((x) => x !== k);
    store.sessions = store.sessions.filter((s) => s.passkey !== id || s === me.session);
    save();
    audit('passkey removed', me.person, null, p.id === me.person.id ? null : p.name);
    return 'ok';
  }
  return 'not-found';
}

/** Signs a device out: yours, or anyone's for the owner. */
export function removeSession(me: NonNullable<Caller>, id: string): 'ok' | 'not-found' | 'not-allowed' {
  const s = store.sessions.find((x) => x.id === id);
  if (!s) return 'not-found';
  if (s.person !== me.person.id && !me.person.owner) return 'not-allowed';
  store.sessions = store.sessions.filter((x) => x !== s);
  save();
  audit('device signed out', me.person, s.device_id, s.person === me.person.id ? null : findPerson(s.person)?.name);
  return 'ok';
}

/** Everyone, as the admin page shows them. */
export function listPeople(me: NonNullable<Caller>) {
  prune();
  const t = Date.now();
  return store.people.map((p) => ({
    id: p.id,
    name: p.name,
    owner: p.owner,
    created: p.created,
    me: me.person.id === p.id,
    invite_until: (() => { const i = store.invites.find((x) => x.person === p.id && x.exp > t); return i ? new Date(i.exp).toISOString() : null; })(),
    passkeys: p.passkeys.map((k) => ({ id: k.id, label: k.label, rp: k.rp, created: k.created, last_used: k.last_used })),
    sessions: store.sessions.filter((s) => s.person === p.id).map((s) => ({
      id: s.id, how: s.how, kind: s.kind, label: (s.device_id && deviceName(s.device_id)) || s.label,
      host: s.host, created: s.created, last_seen: s.last_seen, me: me.session.id === s.id,
    })),
  }));
}

