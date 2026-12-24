// info.stb.ro client.
//
// Design (post-measurement):
//
//   - **No pre-emptive throttling.** Workers run as fast as the upstream
//     will serve them. We don't insert artificial spacing between
//     calls; live testing showed info.stb tolerates well over 20 calls/s
//     from a single keep-alived connection.
//
//   - **Bounded concurrency, not rate.** A Semaphore caps how many
//     calls are in-flight at any moment across all endpoints
//     (INFO_STB_WORKERS). info.stb refused more than 1-2 at once
//     until Dec 2026; on 24 Dec 2026, 4 at once with an App-Id each
//     were never refused, so the default is 3; raise only
//     after measuring. Crucially, the semaphore is acquired AFTER the
//     cooldown wait, not before — see callInfoStb for why.
//
//   - **Token rotation on 412.** info.stb's per-User-Info-token request
//     budget is ~25-30 calls. Once a token is over budget, EVERY call
//     with that token returns 412 indefinitely until it rotates — the
//     band is on the token, not the IP. So on 412 we IMMEDIATELY
//     invalidate the cached User-Info; the next call mints a fresh
//     token (with a fresh budget) and proceeds. Without this, the
//     30 min TTL on User-Info meant a banned token kept getting reused
//     for up to 30 min, with every call 412-ing.
//
//   - **Reactive cooldown on 412.** Alongside the token rotation, the
//     412 also arms a short cooldown — defense-in-depth for actual
//     IP-level rate limits that wouldn't be fixed by re-auth. The
//     cooldown wait is serialised by a 1-permit lock so callers don't
//     all wake in lockstep when the deadline passes; only one caller
//     actually sleeps, subsequent callers fall through once the
//     deadline is past. The failing call surfaces as an error to its
//     caller; we don't auto-retry inside the client.
//
//   - **Connection reuse via a custom undici Agent.** 5-minute
//     keep-alive timeout and a shared pool. Without this, Node's
//     default fetch reopens TCP+TLS connections every ~4 s of idle,
//     which both adds handshake latency AND looks like connection-
//     churn to info.stb's edge (the real trigger behind the cascade
//     in our earlier tests).
//
// Short-TTL caches in this file collapse repeats across callers.

import { noteInfoStbLine } from './mobiBackup.js';
import { noteInfoStbVehicles } from './fleetRegistry.js';
import { noteStepFree } from './stepFree.js';
import { Agent, setGlobalDispatcher } from 'undici';
import { config } from '../config.js';
import { log } from '../log.js';
import { buildHeaders, invalidateUserInfo, slotKey } from './stbAuth.js';
import * as upstreamHealth from './upstreamHealth.js';
import { noteCall, noteThrottle } from './throttleLog.js';
import { notePositions } from './positionLog.js';
import { requestClient } from '../middleware/rateLimit.js';

const VEHICLES_TTL_MS = config.cacheTtls.infoStbVehiclesMs;
const STOP_ARRIVALS_TTL_MS = config.cacheTtls.infoStbStopArrivalsMs;
const LINES_TTL_MS = config.cacheTtls.infoStbLinesMs;

/* -------------------------- Dispatcher (keep-alive) ------------------------ */

// One global undici dispatcher for the whole backend. Sized so all
// configured workers can be in-flight simultaneously, with headroom for
// other Node fetch consumers (mo-bi, GTFS download) sharing the same
// pool. Pipelining disabled because info.stb is HTTP/1.1 and head-of-
// line blocking would hurt rather than help.
setGlobalDispatcher(new Agent({
  keepAliveTimeout: 5 * 60_000,        // hold sockets idle for 5 min
  keepAliveMaxTimeout: 10 * 60_000,
  connections: Math.max(8, config.infoStbWorkers * 2),
  pipelining: 0,
  // TCP + TLS. The other upstreams' own call limits are shorter.
  connect: { timeout: config.infoStbConnectTimeoutMs },
}));

/* ----------------------------- Primitives --------------------------------- */

// Simple async mutex. acquire() returns when no one else holds it; only
// one holder at a time. Used to serialise the cooldown wait so callers
// don't all sleep on the deadline timer in parallel and wake in lockstep.
class Mutex {
  private locked = false;
  private waiters: Array<() => void> = [];

  async acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return;
    }
    return new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.locked = false;
  }
}

/* ---------------------------- Worker pool --------------------------------- */

// Counting "semaphore" with two extras:
//
//  1. Per-slot identity. Each acquire() returns a stable slot id in
//     [0, permits-1]. Used by the per-worker rate limiter — each slot
//     remembers when it last fired and waits out the interval before
//     letting work proceed.
//  2. Optional minimum interval between consecutive fetches per slot.
//     With N slots and INFO_STB_WORKER_INTERVAL_MS > 0, each slot fires
//     at most once per interval; sustained rate caps at N / (X/1000)
//     req/s. Set to 0 to disable spacing entirely.
//  3. A bounded queue: at most MAX_WAITERS callers wait, each for at most
//     MAX_WAIT_MS, after which it fails like a failed fetch (callers fall
//     back to the schedule). Otherwise one caller asking for many
//     different stops could hold every rider's live data up behind them.
const MAX_WAITERS = 100;
const MAX_WAIT_MS = 30_000;
class WorkerPool {
  private available: number[];
  private waiters: Array<(slotId: number) => void> = [];
  private lastFireAt: number[];

  constructor(public readonly size: number, private readonly minIntervalMs: number) {
    this.available = Array.from({ length: size }, (_, i) => i);
    this.lastFireAt = new Array(size).fill(0);
  }

  async acquire(): Promise<number> {
    const slotId = this.available.length > 0
      ? this.available.pop()!
      : await new Promise<number>((resolve, reject) => {
          if (this.waiters.length >= MAX_WAITERS) { reject(new Error('info.stb queue full')); return; }
          const waiter = (id: number) => { clearTimeout(timer); resolve(id); };
          const timer = setTimeout(() => {
            const i = this.waiters.indexOf(waiter);
            if (i >= 0) { this.waiters.splice(i, 1); reject(new Error('info.stb queue wait timed out')); }
          }, MAX_WAIT_MS);
          this.waiters.push(waiter);
        });

    // Spacing: hold the slot for the remaining interval since this slot
    // last fired. While we sleep here, no other caller can use this slot
    // (it's already assigned), so the rate cap is strict per-slot.
    if (this.minIntervalMs > 0) {
      const wait = (this.lastFireAt[slotId] + this.minIntervalMs) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    return slotId;
  }

  release(slotId: number): void {
    this.lastFireAt[slotId] = Date.now();
    const next = this.waiters.shift();
    if (next) next(slotId);
    else this.available.push(slotId);
  }
}

const slot = new WorkerPool(config.infoStbWorkers, config.infoStbWorkerIntervalMs);

// One caller (address) may have at most MAX_PER_CLIENT info.stb calls
// waiting or running; more fail like a failed fetch (the schedule takes
// over) for that caller only, so one caller asking for many stops can't
// fill the queue for every rider. The server's own jobs are not counted.
const MAX_PER_CLIENT = 8;
const perClient = new Map<string, number>();

async function withSlot<T>(work: (slotId: number) => Promise<T>): Promise<T> {
  const who = requestClient();
  if (who !== undefined) {
    const n = perClient.get(who) ?? 0;
    if (n >= MAX_PER_CLIENT) throw new Error('info.stb per-caller limit');
    perClient.set(who, n + 1);
  }
  try {
    const id = await slot.acquire();
    try {
      return await work(id);
    } finally {
      slot.release(id);
    }
  } finally {
    if (who !== undefined) {
      const n = (perClient.get(who) ?? 1) - 1;
      if (n > 0) perClient.set(who, n); else perClient.delete(who);
    }
  }
}

/* ----------------------------- Cache primitive ----------------------------- */

type CacheEntry<T> = { value: T; expiresAt: number; inflight: Promise<T> | null };

class TtlCache<T> {
  private store = new Map<string, CacheEntry<T>>();
  // How many evicted lookups we tolerate before we sweep expired entries
  // out of the Map. Prevents the Map from growing without bound when many
  // distinct keys are requested (one per stop, one per route × dir, etc.)
  // while keeping the common path (hit) free of any sweep cost.
  private evictBudget = 256;
  private evictCounter = 0;

  constructor(private ttlMs: number) {}

  async get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.store.get(key);
    if (hit && hit.expiresAt > now) return hit.value;
    // Another caller's load refused by its own per-caller cap is not this
    // caller's answer: load again as this caller.
    if (hit?.inflight) return hit.inflight.catch((err) => (String(err).includes('per-caller limit') ? this.get(key, load) : Promise.reject(err)));

    if (++this.evictCounter >= this.evictBudget) {
      this.evictCounter = 0;
      this.sweep(now);
    }

    const entry: CacheEntry<T> = { value: undefined as unknown as T, expiresAt: 0, inflight: null };
    entry.inflight = load()
      .then((v) => {
        entry.value = v;
        // Its age counts from the asking; one that took longer than that is
        // still shared for a moment.
        entry.expiresAt = Math.max(now + this.ttlMs, Date.now() + 2_000);
        return v;
      })
      .finally(() => {
        entry.inflight = null;
      });
    this.store.set(key, entry);
    return entry.inflight;
  }

  // Write a freshly fetched value into the cache, resetting the TTL.
  // Used by the polyline comparator (its own cadence is the freshness
  // signal — when it pulls a new polyline, normal API callers should
  // observe the new value too, without each one paying the upstream cost).
  set(key: string, value: T): void {
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
      inflight: null,
    });
  }

  private sweep(now: number): void {
    for (const [k, v] of this.store) {
      if (v.expiresAt <= now && !v.inflight) this.store.delete(k);
    }
  }
}

// A little under the setting: the app asks every 10 s, give or take the
// time an answer needs (frontend lib/refreshCycle). Kept for the full 10 s,
// every second refresh would show the same positions again.
const vehiclesCache = new TtlCache<Vehicle[]>(VEHICLES_TTL_MS * 0.75);
const stopArrivalsCache = new TtlCache<StopArrivalsRaw>(STOP_ARRIVALS_TTL_MS);
const linesCache = new TtlCache<LineInfo[]>(LINES_TTL_MS);
// Per-direction payload: shape + stops come from the same upstream call,
// so we cache them together. Polylines change rarely (operational
// reroutes, weeks-to-months scale) so a long TTL is fine — matches the
// lines-list TTL.
const lineDirectionCache = new TtlCache<LineDirectionPayload>(LINES_TTL_MS);

/* --------------------------- Cooldown gate -------------------------------- */

// Module-scoped wall-clock cutoff. Any worker that wants to call info.stb
// blocks until `now >= cooldownUntil`. A 412 sets/extends this for
// COOLDOWN_MS so all workers go silent together. Multiple 412s arriving
// in close succession naturally collapse to one extended pause.
let cooldownUntil = 0;
let cooldownLogged = false;

// Serialises the cooldown wait. Without this, every caller that arrives
// during a cooldown sleeps in its own setTimeout and wakes simultaneously
// when the deadline passes — producing a burst of N concurrent fetches
// against info.stb at the exact moment the cooldown ends, which trips
// the per-IP concurrency cap and re-triggers the cooldown indefinitely.
// With the lock, only ONE caller is actually sleeping on the deadline;
// the rest are queued at `cooldownLock.acquire()`. When the sleeper
// wakes and releases the lock, the next caller checks the deadline
// (now past, no sleep needed) and falls through. Effect: callers pass
// the cooldown gate sequentially, not in lockstep.
const cooldownLock = new Mutex();

// "Soft" cooldowns are those triggered by a token-ban 412: we cleared
// the cached User-Info, and the very next call will mint a fresh token
// and succeed without any wait. Soft cooldowns are bypassed by
// waitForCooldown — there's nothing to wait for; the next caller's
// re-auth IS the recovery. A second consecutive 412 (i.e. a fresh
// token also got rejected) escalates the cooldown to "hard" since
// re-auth alone clearly isn't fixing things.
let cooldownIsSoft = false;

async function waitForCooldown(): Promise<void> {
  // Fast path — no cooldown active, skip the lock entirely so callers
  // outside any cooldown don't serialize against each other.
  if (cooldownUntil <= Date.now()) return;
  // Soft cooldown: don't wait. The next call will re-auth and succeed.
  if (cooldownIsSoft) return;
  await cooldownLock.acquire();
  try {
    const remaining = cooldownUntil - Date.now();
    if (remaining <= 0) return;
    await new Promise((r) => setTimeout(r, remaining));
  } finally {
    cooldownLock.release();
  }
}

// Tracks consecutive 412s (no 2xx success in between). Each 412 doubles
// the cooldown duration, capped at INFO_STB_COOLDOWN_MAX_MS. Reset by
// noteSuccess() on any 2xx. The doubling auto-tunes to penalty depth —
// shallow throttles drain at the base, deep ones grow until we go silent
// long enough for info.stb to forget us.
let consecutive412s = 0;

function triggerCooldown(url: string, tokenWasInvalidated: boolean): { soft: boolean; durationMs: number } {
  // Only count this 412 as a fresh trip if no cooldown is currently
  // active. Concurrent in-flight fetches that all 412 around the same
  // moment are one trip, not several — otherwise the counter would
  // jump non-linearly with the worker count.
  const wasInactive = cooldownUntil <= Date.now();
  if (wasInactive) consecutive412s++;

  const durationMs = Math.min(
    config.infoStbCooldownMs * Math.pow(2, consecutive412s - 1),
    config.infoStbCooldownMaxMs,
  );
  const newUntil = Date.now() + durationMs;
  if (newUntil <= cooldownUntil) return { soft: cooldownIsSoft, durationMs: Math.max(0, cooldownUntil - Date.now()) };
  cooldownUntil = newUntil;
  // Mark as soft only when this is the FIRST 412 in a chain AND it
  // arrived on a non-empty token. A second 412 (already at consecutive
  // > 1) means re-auth didn't help; arm a hard cooldown so we actually
  // back off.
  cooldownIsSoft = tokenWasInvalidated && consecutive412s === 1;
  if (wasInactive || !cooldownLogged) {
    // A soft rotation is the designed path — info.stb's per-token budget
    // runs out every ~25-30 calls and we mint a new token without
    // waiting. At warn level that was ~1,600 lines a day, which buried
    // the warnings that do need looking at; only a real cooldown warns.
    const line =
      `info.stb 412 throttle — ${cooldownIsSoft ? 'token rotated, no wait' : `pausing all workers for ${durationMs}ms`}` +
      (consecutive412s > 1 ? ` (consecutive ${consecutive412s})` : '');
    const fields = { url, consecutive: consecutive412s, soft: cooldownIsSoft };
    if (cooldownIsSoft) log.info(line, fields);
    else log.warn(line, fields);
    cooldownLogged = true;
    // Reset the log dedupe flag a bit after the cooldown clears so the
    // next genuinely-new throttle event gets logged again.
    setTimeout(() => { cooldownLogged = false; }, durationMs + 1_000);
  }
  return { soft: cooldownIsSoft, durationMs };
}

function noteSuccess(): void {
  if (consecutive412s > 0 || cooldownUntil > Date.now()) {
    log.info('info.stb throttle cleared', { previousChain: consecutive412s });
    consecutive412s = 0;
    // Clear the cooldown deadline too: a successful call after a 412
    // proves the throttle is over, so we shouldn't make subsequent
    // callers wait out a deadline that no longer applies.
    cooldownUntil = 0;
    cooldownIsSoft = false;
  }
}

/* -------------------------------- Fetcher ---------------------------------- */

type FetchOptions = { accept: 'protobuf' | 'json' };

async function callInfoStb(url: string, accept: FetchOptions['accept']): Promise<Response> {
  // Wait OUTSIDE the slot — otherwise N callers would each hold a slot
  // while sleeping, and when the cooldown ends they'd all wake and fetch
  // in the same tick. The slot is meant to bound CONCURRENT FETCHES, not
  // CONCURRENT WAITERS. waitForCooldown is itself serialised by an
  // internal 1-permit lock, so only one caller actually sleeps on the
  // timer at a time; the rest queue and pass through near-instantly
  // once the deadline is past.
  await waitForCooldown();
  return withSlot(async (slotId) => {
    // Re-check inside the slot: a sibling's fetch may have 412'd and
    // re-armed the cooldown while we were waiting for our slot. The
    // re-check is cheap on the fast path (cooldown already past) and
    // correct on the slow path (we sleep again, but now inside our own
    // slot — which is fine, only one caller per slot).
    await waitForCooldown();
    const key = slotKey(slotId);

    // Single fetch attempt with the slot's current token. Returns the
    // raw Response — caller decides whether the response is good, a
    // 412 to retry through, or another error to propagate.
    const doFetch = async (): Promise<Response> => {
      const headers = await buildHeaders(
        accept === 'json'
          ? { 'Content-Type': 'application/json' }
          : { 'Content-Type': 'application/octet-stream' },
        key,
      );
      noteCall(slotId);
      try {
        // Native fetch has no default timeout — a slow upstream can
        // hang the call for minutes before Node's TCP-level timers
        // give up. Bound it explicitly so worker slots release
        // quickly and the health gate trips after a few real failures.
        return await fetch(url, {
          headers,
          signal: AbortSignal.timeout(config.infoStbTimeoutMs),
        });
      } catch (err) {
        // Network errors (including AbortError on timeout) count as
        // upstream failures for health tracking.
        const wrapped = new upstreamHealth.UpstreamError(
          'info_stb',
          'network',
          `${url} — ${err instanceof Error ? err.message : String(err)}`,
        );
        upstreamHealth.recordFailure('info_stb', wrapped);
        throw wrapped;
      }
    };

    let res = await doFetch();
    if (res.status === 412) {
      // 412 = "this token is over budget." info.stb's per-token quota
      // is ~25-30 calls; once tripped, every call with the same token
      // returns 412 until rotation. With per-worker tokens that's a
      // single-slot problem, not a cascade.
      //
      // Strategy: invalidate the slot's token, refresh in-place
      // (single-flighted at the auth layer — concurrent callers
      // colliding on the same slot share one /auth call via
      // refreshOne's `inflight` field), retry the fetch immediately.
      // The caller eats ~1 auth round-trip of added latency but sees
      // a successful response instead of a thrown error.
      //
      // Different slots that 412 simultaneously each refresh their
      // own token independently — by design, since per-worker tokens
      // are the whole point of the slot model (each slot has its own
      // quota with info.stb).
      try { await res.arrayBuffer(); } catch { /* drain socket */ }
      const hadToken = invalidateUserInfo(key);
      const first = triggerCooldown(url, hadToken);
      noteThrottle(slotId, url, first.soft ? 'rotated' : 'paused', first.soft ? 0 : first.durationMs);
      // Re-issue with a freshly-minted token. buildHeaders → getUserInfo
      // detects the empty slot (nextAuthAt was reset to 0 by
      // invalidateUserInfo) and triggers refreshOne, which is
      // single-flighted per slot.
      res = await doFetch();
      if (res.status === 412) {
        // Second 412 means info.stb is genuinely throttling us
        // (post-rotation token is also over budget, or a deeper
        // sustained throttle). Give up — the cooldown machinery and
        // health gate will pick up the slack.
        try { await res.arrayBuffer(); } catch { /* drain socket */ }
        invalidateUserInfo(key);
        const again = triggerCooldown(url, true);
        noteThrottle(slotId, url, again.soft ? 'rotated' : 'paused', again.soft ? 0 : again.durationMs, true);
        throw new upstreamHealth.UpstreamError(
          'info_stb',
          'cooldown',
          `412 throttle on ${url} (post-retry)`,
        );
      }
    }
    if (res.ok) {
      noteSuccess();
      upstreamHealth.recordSuccess('info_stb');
    } else {
      const httpErr = new upstreamHealth.UpstreamError('info_stb', 'http', `${res.status} on ${url}`);
      upstreamHealth.recordFailure('info_stb', httpErr);
    }
    return res;
  });
}

// Back-compat alias — existing call sites use this name and we keep
// the signature identical.
// Exported alias for services that need the same auth + cooldown +
// worker-pool + token-rotation behaviour for their own info.stb URLs.
export const fetchWithBackoff = callInfoStb;

/* -------------------------------- Protobuf -------------------------------- */

// Hand-rolled minimal GTFS-RT-shaped decoder for RADCOM's
// `ResponseGetVehiclesDTO`. We only need a handful of fields; no need to
// pull in protobufjs.

function readVarint(buf: Uint8Array, i: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let next = i;
  while (next < buf.length) {
    const byte = buf[next++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, next };
    shift += 7;
  }
  // Ran off the end of the buffer — return what we have with next === i
  // to signal truncation. Callers detect this and stop parsing.
  return { value, next: i };
}

function readDouble(buf: Uint8Array, i: number): number {
  const dv = new DataView(buf.buffer, buf.byteOffset + i, 8);
  return dv.getFloat64(0, true);
}

type Field = { fn: number; wt: number; varint?: number; dbl?: number; bytes?: Uint8Array };

// Bounds-defensive protobuf parser. Truncated or malformed bodies
// (info.stb has been observed returning HTML on gateway timeouts)
// terminate the parse early instead of throwing — callers see the
// fields parsed up to the corruption point.
function parseMessage(buf: Uint8Array, end = buf.length): Field[] {
  const out: Field[] = [];
  let i = 0;
  while (i < end) {
    const tag = readVarint(buf, i);
    if (tag.next === i) break;
    i = tag.next;
    const fn = tag.value >>> 3;
    const wt = tag.value & 0x7;
    if (wt === 0) {
      const v = readVarint(buf, i);
      if (v.next === i) break;
      i = v.next;
      out.push({ fn, wt, varint: v.value });
    } else if (wt === 1) {
      if (i + 8 > end) break;
      out.push({ fn, wt, dbl: readDouble(buf, i) });
      i += 8;
    } else if (wt === 2) {
      const ln = readVarint(buf, i);
      if (ln.next === i) break;
      i = ln.next;
      if (ln.value < 0 || i + ln.value > end) break;
      out.push({ fn, wt, bytes: buf.slice(i, i + ln.value) });
      i += ln.value;
    } else if (wt === 5) {
      if (i + 4 > end) break;
      i += 4;
      out.push({ fn, wt });
    } else {
      break;
    }
  }
  return out;
}

const decoder = new TextDecoder('utf8');
const asString = (b?: Uint8Array): string => (b ? decoder.decode(b) : '');

// Google's Encoded Polyline Algorithm — info.stb.ro stores the route
// shape in this format inside the per-direction protobuf (field 9).
// One pair (lat, lng) of fixed-precision deltas per iteration.
function decodePolyline(s: string): [number, number][] {
  const coords: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  while (i < s.length) {
    let result = 0, shift = 0, b: number;
    do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    result = 0; shift = 0;
    do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    coords.push([lat * 1e-5, lng * 1e-5]);
  }
  return coords;
}

/* ----------------------------- Public API: lines ---------------------------- */

export type LineInfo = {
  // Internal info.stb.ro id (this is what we send back as {lineId}).
  id: number;
  // Display name as the user sees it on the line index ("104", "M1",
  // "M5 - Raul Doamnei - Eroilor 2").
  name: string;
  // BUS / TRAM / CABLE_CAR / SUBWAY / RAIL — info.stb.ro's enum (we
  // translate elsewhere, see dataPolicy.classifyInfoStbType).
  type: string;
  // Hex like "#1D71B8". May be empty.
  color: string;
  // avl-logo slug — `stbsa`, `stvsa`, `stcm`, `metrorex`, `regioserv`.
  // Empty if the operator badge isn't published for this line.
  operator: string;
};

export async function fetchLines(): Promise<LineInfo[]> {
  return linesCache.get('lines', async () => {
    const res = await fetchWithBackoff(`${config.infoStb.lines}?lang=ro`, 'protobuf');
    if (!res.ok) throw new Error(`/lines returned ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());

    const out: LineInfo[] = [];
    for (const top of parseMessage(buf)) {
      if (top.fn !== 1 || !top.bytes) continue;
      const m = parseMessage(top.bytes);
      let id = 0, name = '', type = '', color = '';
      let operator = '';
      for (const f of m) {
        if (f.fn === 1 && f.varint != null) id = f.varint;
        else if (f.fn === 2 && f.bytes) name = asString(f.bytes);
        else if (f.fn === 3 && f.bytes) type = asString(f.bytes);
        else if (f.fn === 6 && f.bytes) color = asString(f.bytes);
        else if (f.fn === 9 && f.bytes) {
          // Field 9 carries operator metadata as a sub-message; the logo
          // path string `…/avl/<slug>/logos/...` carries the slug we want.
          const s = asString(f.bytes);
          const slug = s.match(/\/avl\/([a-z]+)\/logos/);
          if (slug) operator = slug[1];
        }
      }
      if (id > 0 && name && type) out.push({ id, name, type, color, operator });
    }
    return out;
  });
}

/* -------------------------- Public API: vehicles --------------------------- */

export type Vehicle = {
  // RADCOM internal id — opaque, but stable across polls for the same
  // physical vehicle.
  id: number;
  // GPS lat/lon.
  lat: number;
  lon: number;
  // Fleet # / registration label as the user sees it on the side of the
  // vehicle. This is the join key against vehicle_models / vehicle_ranges.
  fleet: string;
  // Upstream's transport_type (BUS/TRAM/CABLE_CAR/SUBWAY).
  type: string;
};

// Last good vehicle list per (line, direction). info.stb throttles in
// bursts (412s, dropped connections); without this, one failed poll
// blanks every live vehicle on the line for a refresh and they pop back
// on the next. A list up to VEHICLES_STALE_OK_MS old is served instead.
const vehiclesLastGood = new Map<string, { at: number; list: Vehicle[] }>();
const VEHICLES_STALE_OK_MS = 60_000;

// directionId: 0 = tour, 1 = retour.
export async function fetchVehicles(lineId: number, directionId: 0 | 1): Promise<Vehicle[]> {
  const key = `v:${lineId}:${directionId}`;
  return vehiclesCache.get(key, async () => {
    try {
      const res = await fetchWithBackoff(
        `${config.infoStb.vehicles}/${lineId}/vehicles/${directionId}?lang=ro`,
        'protobuf',
      );
      if (!res.ok) throw new Error(`/vehicles returned ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      const out: Vehicle[] = [];
      for (const top of parseMessage(buf)) {
        if (top.fn !== 1 || !top.bytes) continue;
        const m = parseMessage(top.bytes);
        let id = 0, lat = 0, lon = 0, fleet = '', type = '';
        let stepFree: boolean | undefined;
        for (const f of m) {
          if (f.fn === 1 && f.varint != null) id = f.varint;
          else if (f.fn === 2 && f.dbl != null) lat = f.dbl;
          else if (f.fn === 3 && f.dbl != null) lon = f.dbl;
          else if (f.fn === 4 && f.bytes) fleet = asString(f.bytes);
          else if (f.fn === 5 && f.bytes) type = asString(f.bytes);
          // has_disability: a step-free vehicle (stepFree.ts)
          else if (f.fn === 6 && f.varint != null) stepFree = f.varint === 1;
        }
        if (id > 0) out.push({ id, lat, lon, fleet, type });
        if (fleet && stepFree != null) noteStepFree(fleet, stepFree);
      }
      vehiclesLastGood.set(key, { at: Date.now(), list: out });
      // The fleet register (weekly fleet workbook) notes who runs where.
      noteInfoStbVehicles(lineId, out);
      noteInfoStbLine(lineId, directionId, out);
      notePositions(lineId, directionId, out);
      return out;
    } catch (err) {
      const last = vehiclesLastGood.get(key);
      if (last && Date.now() - last.at <= VEHICLES_STALE_OK_MS) {
        log.debug('vehicles fetch failed, serving last good list', { lineId, directionId, err: String(err) });
        return last.list;
      }
      throw err;
    }
  });
}

// The last good list of a line's direction and when it came, however
// old, or null: the line page shows it, marked as old, while info.stb
// is down, instead of no vehicles at all.
export function lastGoodVehicles(lineId: number, directionId: 0 | 1): { at: number; list: Vehicle[] } | null {
  return vehiclesLastGood.get(`v:${lineId}:${directionId}`) ?? null;
}

// Convenience: both directions in one call. Sequential, same throttle slot.
export async function fetchVehiclesBothDirections(
  lineId: number,
): Promise<{ tour: Vehicle[]; retour: Vehicle[] }> {
  const tour = await fetchVehicles(lineId, 0);
  const retour = await fetchVehicles(lineId, 1);
  return { tour, retour };
}

/* ------------------ Public API: route shape + stops per direction --------- */

// info.stb.ro publishes per-direction route data at /lines/{id}/direction/{0|1}.
// One call returns both the polyline (field 9, Google's Encoded Polyline
// Algorithm) and the ordered list of stops (repeated field 12).
//
// This is the operationally-current view — updated whenever STB reroutes
// (which TPBI's static GTFS often lags by days/weeks). Preferred over our
// GTFS shape_points + stop_times when available.
export type LineDirectionStop = {
  // info.stb.ro's numeric stop id, stringified. Cross-references the TPBI
  // stop_id namespace (verified manually) so the frontend can use it
  // directly to fetch arrivals.
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
};

export type LineDirectionPayload = {
  shape: [number, number][];
  stops: LineDirectionStop[];
};

// Bypasses the cache and pulls the line-direction payload straight from
// info.stb. Doesn't read from `lineDirectionCache`, but does WRITE the
// freshly fetched value into it — so other callers that go through the
// cached path observe the new data without each paying the upstream cost.
async function fetchLineDirectionUncached(
  lineId: number,
  direction: 0 | 1,
): Promise<LineDirectionPayload> {
  const res = await fetchWithBackoff(
    `${config.infoStb.lineDirection}/${lineId}/direction/${direction}?lang=ro`,
    'protobuf',
  );
  if (!res.ok) throw new Error(`/direction returned ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let shape: [number, number][] = [];
  const stops: LineDirectionStop[] = [];
  for (const top of parseMessage(buf)) {
    if (top.fn === 9 && top.bytes) {
      shape = decodePolyline(decoder.decode(top.bytes));
    } else if (top.fn === 12 && top.bytes) {
      const sub = parseMessage(top.bytes);
      let id = 0, lat = 0, lon = 0, name = '';
      for (const f of sub) {
        if (f.fn === 1 && f.varint != null) id = f.varint;
        else if (f.fn === 2 && f.dbl != null) lat = f.dbl;
        else if (f.fn === 3 && f.dbl != null) lon = f.dbl;
        else if (f.fn === 4 && f.bytes) name = asString(f.bytes);
      }
      if (id > 0) {
        stops.push({ stop_id: String(id), stop_name: name, stop_lat: lat, stop_lon: lon });
      }
    }
  }
  const payload: LineDirectionPayload = { shape, stops };
  lineDirectionCache.set(`ld:${lineId}:${direction}`, payload);
  return payload;
}

export async function fetchLineDirection(
  lineId: number,
  direction: 0 | 1,
): Promise<LineDirectionPayload> {
  const key = `ld:${lineId}:${direction}`;
  return lineDirectionCache.get(key, () => fetchLineDirectionUncached(lineId, direction));
}

export async function fetchLineDirectionShape(
  lineId: number,
  direction: 0 | 1,
): Promise<[number, number][]> {
  return (await fetchLineDirection(lineId, direction)).shape;
}

// Cache-bypassing variant for the polyline comparator. Pulls fresh from
// upstream every call; primes the same cache `fetchLineDirectionShape`
// reads from, so API consumers benefit from the comparator's traffic.
export async function refetchLineDirectionShape(
  lineId: number,
  direction: 0 | 1,
): Promise<[number, number][]> {
  return (await fetchLineDirectionUncached(lineId, direction)).shape;
}

// Same idea, but returns the full payload (shape + stops). Used by the
// sync layer to persist both DB tables off one upstream call.
export async function refetchLineDirection(
  lineId: number,
  direction: 0 | 1,
): Promise<LineDirectionPayload> {
  return fetchLineDirectionUncached(lineId, direction);
}

export async function fetchLineDirectionStops(
  lineId: number,
  direction: 0 | 1,
): Promise<LineDirectionStop[]> {
  return (await fetchLineDirection(lineId, direction)).stops;
}

/* ----------------- Public API: full per-stop timetable ------------------- */

// `/lines/v2/{lineId}/stops/{stopId}` — protobuf. info.stb returns
// next-arrival ETAs for EVERY line serving the stop (the URL's lineId
// only sets sort order and which line gets the hourly grid). See
// foreign-apis/info-stb.md for the full shape.
//
// Per-line: each block's `tag 1` is the line id, `tag 9` carries the
// upcoming ETA list (~3 entries). Returns a Map keyed by line id so
// callers at multi-line stops can pick the right block.
export async function fetchStopUpcomingByLine(
  stopId: string | number,
): Promise<Map<number, number[]>> {
  // lineId in the URL is cosmetic — the response carries every line.
  // Pick a stable filler so the request is cacheable upstream-side.
  const url = `${config.infoStb.vehicles}/1/stops/${encodeURIComponent(String(stopId))}`;
  const res = await fetchWithBackoff(url, 'protobuf');
  if (!res.ok) throw new Error(`/lines/v2/.../stops returned ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const out = new Map<number, number[]>();
  for (const top of parseMessage(buf)) {
    if (top.fn !== 1 || !top.bytes) continue;
    for (const env of parseMessage(top.bytes)) {
      if (env.fn !== 2 || !env.bytes) continue;
      let lineId: number | null = null;
      const upcoming: number[] = [];
      for (const lineFld of parseMessage(env.bytes)) {
        if (lineFld.fn === 1 && lineFld.varint != null) lineId = lineFld.varint;
        if (lineFld.fn === 9 && lineFld.bytes) {
          for (const inner of parseMessage(lineFld.bytes)) {
            if (inner.fn === 2 && inner.varint != null && inner.varint >= 0) {
              upcoming.push(inner.varint);
            }
          }
        }
      }
      if (lineId != null) {
        upcoming.sort((a, b) => a - b);
        out.set(lineId, upcoming);
      }
    }
  }
  return out;
}

// Legacy single-line variant: returns the union of ETAs at the stop.
// Correct only when the stop has one line (metros); kept for the
// metro arrivals path which has that property.
export async function fetchLineStopUpcoming(
  lineId: number,
  stopId: string | number,
): Promise<number[]> {
  const all = await fetchStopUpcomingByLine(stopId);
  const exact = all.get(lineId);
  if (exact) return exact;
  // Metro fallback: union across blocks when our line id isn't present
  // (some metro lines are split across multiple info.stb ids).
  const flat: number[] = [];
  for (const arr of all.values()) flat.push(...arr);
  return flat.sort((a, b) => a - b);
}

/* --------------------- Public API: stop catalog (bbox) --------------------- */

// `/lines/v2/home/stops/{south}/{west}/{north}/{east}` — protobuf, note
// the latitude-first order. Every stop info.stb knows inside the box:
// surface stations, metro stations and ticket offices, told apart by
// `type` ("STATION", "SUBWAY_STATION", "TICKET_OFFICE").
export type CatalogStop = { id: number; lat: number; lon: number; name: string; type: string };
export type Bbox = { south: number; west: number; north: number; east: number };

export async function fetchStopCatalog(b: Bbox): Promise<CatalogStop[]> {
  const res = await fetchWithBackoff(
    `${config.infoStb.homeStops}/${b.south}/${b.west}/${b.north}/${b.east}`,
    'protobuf',
  );
  if (!res.ok) throw new Error(`/lines/v2/home/stops returned ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const out: CatalogStop[] = [];
  for (const top of parseMessage(buf)) {
    if (top.fn !== 1 || !top.bytes) continue;
    let id = 0, lat = 0, lon = 0, name = '', type = '';
    for (const f of parseMessage(top.bytes)) {
      if (f.fn === 1 && f.varint != null) id = f.varint;
      else if (f.fn === 2 && f.dbl != null) lat = f.dbl;
      else if (f.fn === 3 && f.dbl != null) lon = f.dbl;
      else if (f.fn === 4) name = extractStringFromField(f) ?? '';
      else if (f.fn === 6 && f.bytes) type = asString(f.bytes);
    }
    if (id > 0) out.push({ id, lat, lon, name, type });
  }
  return out;
}

// `/lines/stops/{stopId}` — JSON detail card for one catalog stop. For a
// ticket office it carries the address (`description`) and the weekly
// opening hours; `lines` is always empty there.
export type StopDetails = {
  name?: string;
  description?: string;
  transport_type?: string;
  has_disability?: boolean | null;
  ticket_office?: {
    ticketOfficeSchedule?: { weekday?: string; saturday?: string; sunday?: string };
  } | null;
};

export async function fetchStopDetails(stopId: number | string): Promise<StopDetails> {
  const res = await fetchWithBackoff(
    `${config.infoStb.stopArrivals}/${encodeURIComponent(String(stopId))}?lang=ro`,
    'json',
  );
  if (!res.ok) throw new Error(`/lines/stops returned ${res.status}`);
  return (await res.json()) as StopDetails;
}

/* ----------------------- Public API: stop arrivals ------------------------- */

// Per-line per-stop data after parsing info.stb's /lines/stop legacy
// protobuf. Carries per-ETA live/scheduled flags so callers can keep
// the zip-onto-vehicles distinction honest.
export type StopArrivalsRaw = {
  description?: string;
  lines?: Array<{
    id: number;
    name: string;
    type: string;
    color: string;
    direction: number;
    direction_name?: string;
    arriving_time: number | null;
    arriving_times?: Array<{ sec: number; is_timetable: boolean }> | null;
    is_timetable: boolean;
    // Only the first arrival's step-free flag, not the line's (stepFree.ts).
    has_disability?: boolean | null;
  }>;
};

// Pulls a string out of a field that's sometimes encoded as a wrapped
// message — info.stb does this for some line names / headsigns where
// the value got truncated upstream. Best-effort: prefer the field's
// own bytes-as-string when printable; else descend into nested
// messages and return the longest printable string found.
function looksPrintable(s: string): boolean {
  if (s.length === 0) return false;
  // Reject if more than a quarter of chars are control bytes.
  let bad = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) bad++;
  }
  return bad * 4 < s.length;
}
function extractStringFromField(f: Field): string | null {
  if (!f.bytes) return null;
  const direct = decoder.decode(f.bytes);
  if (looksPrintable(direct)) return direct;
  let best: string | null = null;
  try {
    for (const inner of parseMessage(f.bytes)) {
      if (!inner.bytes) continue;
      const s = decoder.decode(inner.bytes);
      if (looksPrintable(s)) {
        if (best == null || s.length > best.length) best = s;
      } else {
        const deeper = extractStringFromField(inner);
        if (deeper && (best == null || deeper.length > best.length)) best = deeper;
      }
    }
  } catch { /* fall through */ }
  return best;
}

export async function fetchStopArrivals(stopId: string): Promise<StopArrivalsRaw> {
  const key = `s:${stopId}`;
  return stopArrivalsCache.get(key, async () => {
    const url = `${config.infoStb.stopArrivalsLegacy}?stop_id=${encodeURIComponent(stopId)}`;
    const res = await fetchWithBackoff(url, 'protobuf');
    if (!res.ok) throw new Error(`/lines/stop returned ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    return parseStopArrivalsLegacy(buf);
  });
}

// Parses the /lines/stop protobuf response into the same shape callers
// already consume from the JSON variant. The legacy proto carries
// per-ETA is_timetable flags and an honest has_disability, neither of
// which the JSON endpoint surfaced.
function parseStopArrivalsLegacy(buf: Uint8Array): StopArrivalsRaw {
  const out: StopArrivalsRaw = { lines: [] };
  for (const f of parseMessage(buf)) {
    if (f.fn === 2 && f.bytes) {
      const s = decoder.decode(f.bytes);
      if (looksPrintable(s)) out.description = s;
    } else if (f.fn === 10 && f.bytes) {
      const line = parseStopArrivalsLineBlock(f.bytes);
      if (line) out.lines!.push(line);
    }
  }
  return out;
}

function parseStopArrivalsLineBlock(buf: Uint8Array): StopArrivalsRaw['lines'] extends Array<infer L> ? L | null : never {
  let id: number | null = null;
  let name: string | null = null;
  let type: string | null = null;
  let color = '';
  let direction: number | null = null;
  let directionName: string | null = null;
  let arrivingTime: number | null = null;
  const arrivingTimes: Array<{ sec: number; is_timetable: boolean }> = [];
  let leadIsTimetable = false;
  let hasDisability = false;
  for (const f of parseMessage(buf)) {
    switch (f.fn) {
      case 1: name = extractStringFromField(f); break;
      case 2: if (f.varint != null) id = f.varint; break;
      case 3: type = extractStringFromField(f); break;
      case 4: if (f.bytes) { const s = decoder.decode(f.bytes); if (looksPrintable(s)) color = s; } break;
      case 5: directionName = extractStringFromField(f); break;
      case 6: if (f.varint != null) arrivingTime = f.varint; break;
      // 7 is is_timetable, not the direction (info.stb's own field list, see
      // foreign-apis/info-stb.md).
      case 8: if (f.varint != null) direction = f.varint; break;
      case 9: if (f.bytes) {
        // upcoming entry: { fn=1 is_timetable, fn=2 seconds, fn=3 has_disability }
        let secs: number | null = null;
        let isTt = false;
        for (const inner of parseMessage(f.bytes)) {
          if (inner.fn === 1 && inner.varint != null) isTt = inner.varint !== 0;
          else if (inner.fn === 2 && inner.varint != null) secs = inner.varint;
        }
        if (secs != null && secs >= 0) {
          if (arrivingTimes.length === 0) leadIsTimetable = isTt;
          arrivingTimes.push({ sec: secs, is_timetable: isTt });
        }
      } break;
      case 13: if (f.varint === 1) hasDisability = true; break;
    }
  }
  if (id == null) return null as never;
  return {
    id,
    name: name ?? String(id),
    type: type ?? '',
    color,
    direction: direction ?? 0,
    direction_name: directionName ?? undefined,
    arriving_time: arrivingTime,
    arriving_times: arrivingTimes.length > 0 ? arrivingTimes : null,
    is_timetable: leadIsTimetable,
    has_disability: hasDisability ? true : null,
  } as never;
}

