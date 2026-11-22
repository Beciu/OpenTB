// Which public Nostr relays the AC sync (services/acSync) uses, and in
// what order. Checked at start-up and every few hours after (acSync):
//   1. each candidate's published rules (NIP-11): relays that want
//      payment, a login, or only let some people write are out;
//   2. a real round trip: open the connection, ask for nothing, time the
//      answer. Unreachable relays are out;
//   3. the rest are ordered by reputation tier (the big, long-running
//      relays first), then by speed. The best NOSTR_MAX_RELAYS are used.
// The summary's size budget is the smallest limit among the relays used,
// never above 1 MB (services/nostrSummary).

import { config } from '../config.js';
import { log } from '../log.js';
import { MAX_MESSAGE_BYTES } from './nostrSummary.js';

// Tier 1: the large, well-known relays most Nostr apps default to.
// Tier 2: smaller, long-standing community relays. All are free and open
// to write (checked 2026-10-08); paid or restricted relays such as
// nostr.wine or nostr.land would be filtered out by the check anyway.
const CANDIDATES: Array<{ url: string; tier: 1 | 2 }> = [
  { url: 'wss://relay.damus.io', tier: 1 },
  { url: 'wss://relay.primal.net', tier: 1 },
  { url: 'wss://nos.lol', tier: 1 },
  { url: 'wss://relay.snort.social', tier: 1 },
  { url: 'wss://relay.nostr.band', tier: 1 },
  { url: 'wss://nostr.mom', tier: 2 },
  { url: 'wss://offchain.pub', tier: 2 },
  { url: 'wss://relay.nostr.net', tier: 2 },
  { url: 'wss://nostr.oxtr.dev', tier: 2 },
  { url: 'wss://nostr.bitcoiner.social', tier: 2 },
  { url: 'wss://nostr-pub.wellorder.net', tier: 2 },
];
// A relay that doesn't say how much it accepts is assumed to take the
// common 128 KiB.
const UNKNOWN_LIMIT = 131_072;
const TIMEOUT_MS = 6_000;

export type RelayCheck = {
  url: string;
  tier: number;
  usable: boolean;
  used: boolean;
  latency_ms: number | null;
  max_bytes: number;
  note: string;
};

let ranked: RelayCheck[] = [];
let checkedAt: number | null = null;

async function rules(url: string): Promise<{ max: number; blocked: string | null }> {
  const res = await fetch(url.replace(/^ws/, 'http'), {
    headers: { Accept: 'application/nostr+json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const info = (await res.json().catch(() => ({}))) as { limitation?: Record<string, unknown> };
  const l = info.limitation ?? {};
  const blocked = l.payment_required === true ? 'wants payment'
    : l.auth_required === true ? 'wants a login'
    : l.restricted_writes === true ? 'only some may write'
    : null;
  const max = typeof l.max_message_length === 'number' && l.max_message_length > 0 ? l.max_message_length : UNKNOWN_LIMIT;
  return { max, blocked };
}

const MIN_RELAY_LIMIT = 65_536;

// Time for a full request/answer: connect, ask for nothing, wait for EOSE.
function roundTrip(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const ws = new WebSocket(url);
    const fail = (why: string) => { try { ws.close(); } catch { /* closed */ } reject(new Error(why)); };
    const timer = setTimeout(() => fail('timeout'), TIMEOUT_MS);
    ws.onerror = () => { clearTimeout(timer); fail('connection failed'); };
    ws.onopen = () => ws.send(JSON.stringify(['REQ', 'opentb-check', { kinds: [30078], limit: 0 }]));
    ws.onmessage = (m) => {
      const msg = (() => { try { return JSON.parse(String(m.data)) as unknown[]; } catch { return null; } })();
      if (!msg || (msg[0] !== 'EOSE' && msg[0] !== 'CLOSED')) return;
      clearTimeout(timer);
      try { ws.send(JSON.stringify(['CLOSE', 'opentb-check'])); ws.close(); } catch { /* closed */ }
      if (msg[0] === 'CLOSED') reject(new Error(`refused: ${String(msg[2] ?? '')}`.slice(0, 80)));
      else resolve(Math.round(performance.now() - t0));
    };
  });
}

async function check(c: { url: string; tier: number }): Promise<RelayCheck> {
  const base = { url: c.url, tier: c.tier, used: false };
  try {
    const [r, latency] = await Promise.all([rules(c.url).catch(() => ({ max: UNKNOWN_LIMIT, blocked: null })), roundTrip(c.url)]);
    if (r.blocked) return { ...base, usable: false, latency_ms: latency, max_bytes: r.max, note: r.blocked };
    // A relay too small for the summary is skipped; its limit must not
    // shrink what every other relay gets.
    if (r.max < MIN_RELAY_LIMIT) return { ...base, usable: false, latency_ms: latency, max_bytes: r.max, note: 'limit too small' };
    return { ...base, usable: true, latency_ms: latency, max_bytes: r.max, note: 'ok' };
  } catch (err) {
    return { ...base, usable: false, latency_ms: null, max_bytes: 0, note: (err as Error).message };
  }
}

export async function rankRelays(): Promise<RelayCheck[]> {
  const candidates = config.acSync.relays.length
    ? config.acSync.relays.map((url) => ({ url, tier: 1 }))
    : CANDIDATES;
  const checks = await Promise.all(candidates.map(check));
  checks.sort((a, b) =>
    Number(b.usable) - Number(a.usable)
    || a.tier - b.tier
    || (a.latency_ms ?? 1e9) - (b.latency_ms ?? 1e9));
  checks.forEach((c, i) => { c.used = c.usable && i < config.acSync.maxRelays; });
  ranked = checks;
  checkedAt = Date.now();
  log.info('nostr relays ranked', { used: checks.filter((c) => c.used).map((c) => `${c.url} ${c.latency_ms}ms`) });
  return checks;
}

export const relayRanking = () => ({ checked_at: checkedAt, relays: ranked });
export const usedRelays = () => ranked.filter((r) => r.used).map((r) => r.url);

// The size budget for a summary: 1 MB, or less if a relay in use takes less.
export function sizeBudget(): number {
  const used = ranked.filter((r) => r.used);
  return Math.min(MAX_MESSAGE_BYTES, ...used.map((r) => r.max_bytes));
}
