// User-Info tokens for info.stb.ro. We keep multiple independent
// tokens, one per "slot key" — primarily so that the worker pool can
// hold a separate token per worker. info.stb's per-token request budget
// is ~25-30 calls; when a token gets flagged with a 412, that single
// token is dead and must be rotated. With per-worker tokens, a 412
// only kills the offending worker's token; the others keep working.
//
// Slot keys are arbitrary strings. The worker pool uses `slot:0`,
// `slot:1`, etc. Non-pool callers (alerts poller, one-shot probes)
// share the `default` slot key.

import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { log } from '../log.js';

// Headers replicated from info.stb.ro's own SPA bundle. Don't change without
// testing — RADCOM's API rejects requests missing any of these with HTTP 400.
// The App-key comes from .env (config.infoStb).
//
// App-Id: info.stb's web app makes a random UUID per browser, and info.stb
// counts its request budget per App-Id. On 21 Dec 2026 the one fixed App-Id
// OpenTB sent got 412 after 1-2 calls even on a fresh token, while a random
// one per token got 10 of 12 calls through. So every token gets a new
// App-Id, sent when it is minted and on every call made with it.
const AUTH_HEADERS: Record<string, string> = {
  'App-key': config.infoStb.appKey,
  'Source': 'ro.radcom.smartcity.web',
  'OS-Type': 'Web',
  'App-Version': '1.0.0',
  'Device-Name': 'Chrome',
  'OS-Version': 'Linux',
  'Lang': 'ro',
  'Accept': 'application/json',
};

if (!config.infoStb.appKey) {
  log.error('INFO_STB_APP_KEY is not set in .env: every info.stb call will fail');
}

const TOKEN_TTL_MS = 30 * 60 * 1000; // refresh comfortably ahead of upstream expiry
const RETRY_AFTER_FAILURE_MS = 2 * 60 * 1000;
const DEFAULT_KEY = 'default';

type TokenState = {
  userInfo: string;
  // The App-Id the token was minted with.
  appId: string;
  nextAuthAt: number;
  inflight: Promise<void> | null;
};

const tokens = new Map<string, TokenState>();

function getState(key: string): TokenState {
  let s = tokens.get(key);
  if (!s) {
    s = { userInfo: '', appId: '', nextAuthAt: 0, inflight: null };
    tokens.set(key, s);
  }
  return s;
}

async function refreshOne(key: string): Promise<void> {
  const s = getState(key);
  if (s.inflight) return s.inflight;
  s.inflight = (async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.upstreamTimeoutMs);
    const appId = randomUUID();
    try {
      const res = await fetch(config.infoStb.auth, { headers: { ...AUTH_HEADERS, 'App-Id': appId }, signal: ctrl.signal });
      if (!res.ok) throw new Error(`auth returned ${res.status}`);
      const body = (await res.json()) as { user_info?: string };
      if (!body.user_info) throw new Error('auth response missing user_info');
      s.userInfo = body.user_info;
      s.appId = appId;
      s.nextAuthAt = Date.now() + TOKEN_TTL_MS;
      log.info('STB auth refreshed', { slot: key });
    } catch (err) {
      // Don't burn the existing token on transient failure — keep it; just
      // schedule another attempt sooner.
      s.nextAuthAt = Date.now() + RETRY_AFTER_FAILURE_MS;
      log.warn('STB auth refresh failed', { slot: key, err: String(err) });
    } finally {
      clearTimeout(timer);
      s.inflight = null;
    }
  })();
  return s.inflight;
}

export async function getUserInfo(key: string = DEFAULT_KEY): Promise<string> {
  const s = getState(key);
  // Refresh only when our scheduled next-auth time has passed. nextAuthAt
  // starts at 0, so the first-ever call always refreshes; a successful
  // refresh pushes it 30 min ahead, a failed one pushes it 2 min ahead.
  // Honouring this means callers may briefly see an empty userInfo when
  // upstream is sick — preferable to hammering the upstream with a fresh
  // attempt on every getUserInfo() call.
  if (Date.now() >= s.nextAuthAt) await refreshOne(key);
  return s.userInfo;
}

// Force a re-auth for one slot's token on the next call. Returns `true`
// if a token was actually cleared, `false` if it was already empty.
// Used by 412-handler logic: a banned token can be invalidated for just
// the affected worker without disturbing the rest.
export function invalidateUserInfo(key: string = DEFAULT_KEY): boolean {
  const s = getState(key);
  const had = !!s.userInfo;
  s.userInfo = '';
  s.nextAuthAt = 0;
  return had;
}

// Headers every authenticated info.stb.ro call needs. The slot key
// determines which token is used. Built fresh per call because the
// token can rotate between calls.
export async function buildHeaders(
  extra: Record<string, string> = {},
  key: string = DEFAULT_KEY,
): Promise<Record<string, string>> {
  const tok = await getUserInfo(key);
  return {
    ...AUTH_HEADERS,
    'App-Id': getState(key).appId,
    'User-Info': tok,
    ...extra,
  };
}

// Worker-pool helper: build the slot-key from a numeric slot id.
export function slotKey(slotId: number): string {
  return `slot:${slotId}`;
}

export function warmStbAuth(): void {
  refreshOne(DEFAULT_KEY).catch(() => undefined);
}
