// Sharing AC votes between OpenTB servers over public Nostr relays.
// See AC-SYNC-RESEARCH.md for the design; in short:
//   - each server has its own Nostr key (made once, kept in server_meta);
//   - every few minutes it signs one summary of its own votes per vehicle
//     (services/nostrSummary) and publishes it to the best-ranked public
//     relays (services/nostrRelays). It's a replaceable event, so relays
//     keep only the latest one per server and nothing piles up;
//   - it reads the latest summaries of the other OpenTB servers, checks
//     their signatures and contents, stores them (ac_remote_summaries)
//     and adds the ones that count (services/syncPolicy) to the vote;
//   - if no relay in use answers, it re-ranks the relays at once (at most
//     every RERANK_GAP_MS while the outage lasts) instead of waiting for
//     the 6-hourly check.
// Riders never talk to Nostr; only this server does, so traffic grows
// with the number of servers, not users. Off unless AC_SYNC=true.
// Heating votes travel the same way, in a summary of their own
// (nostrSummary.D_TAGS), stored and counted apart from the AC ones.

import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure';
import { SimplePool } from 'nostr-tools/pool';
import * as nip19 from 'nostr-tools/nip19';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { acRemoteSummaries, serverMeta } from '../db/schema.js';
import fs from 'node:fs';
import { config } from '../config.js';
import { log } from '../log.js';
import { REPORT_KINDS, applyRemoteChange, countedServers, serverReputations, type ReportKind } from './acVotes.js';
import { blockedKeys, openMode, trustedKeys } from './syncPolicy.js';
import { D_TAGS, SUMMARY_EXPIRY_S, SUMMARY_KIND, WORST_CASE_BYTES, buildSummary, parseSummary } from './nostrSummary.js';
import { climateMode } from './weather.js';
import { rankRelays, relayRanking, sizeBudget, usedRelays } from './nostrRelays.js';

const TICK_MS = 5 * 60_000;
// An unchanged summary is still re-sent this often, so relays that prune
// old messages always hold a fresh copy.
const REFRESH_MS = 6 * 3_600_000;
const WINDOW_S = 14 * 86_400;
const PUBLISH_TIMEOUT_MS = 10_000;
// How often to re-rank the relays while none of them answers.
const RERANK_GAP_MS = 15 * 60_000;
// Summaries read per relay in the open mode.
const READ_LIMIT = 500;

const pool = new SimplePool();
let secretKey: Uint8Array | null = null;
let publicKey = '';
const lastSent: Record<ReportKind, { at: number; key: string } | null> = { ac: null, heat: null };
let lastRerankAt = 0;
const state = {
  // Did the relays in use take the last summary? null until the first try.
  reachable: null as boolean | null,
  published: null as null | { at: number; ok: string[]; failed: string[]; bytes: number; budget: number; entries: number; left_out: number },
  read: { ac: null, heat: null } as Record<ReportKind, null | { at: number; peers: number; relays: string[] }>,
};

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

async function loadKeys(): Promise<void> {
  const [row] = await db.select().from(serverMeta).where(eq(serverMeta.key, 'nostr_secret_key'));
  if (row) {
    secretKey = Uint8Array.from(Buffer.from(row.value, 'hex'));
  } else {
    const sk = generateSecretKey();
    await db.insert(serverMeta).values({ key: 'nostr_secret_key', value: hex(sk) }).onConflictDoNothing();
    const [again] = await db.select().from(serverMeta).where(eq(serverMeta.key, 'nostr_secret_key'));
    secretKey = Uint8Array.from(Buffer.from(again!.value, 'hex'));
  }
  publicKey = getPublicKey(secretKey);
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// Publishes this server's summaries (AC, then heating) if they changed;
// false when no relay in use took one.
async function publish(): Promise<boolean> {
  let ok = true;
  for (const kind of REPORT_KINDS) ok = (await publishKind(kind)) && ok;
  return ok;
}

async function publishKind(kind: ReportKind): Promise<boolean> {
  const relays = usedRelays();
  if (!secretKey) return true;
  if (relays.length === 0) { state.reachable = false; return false; }
  const summary = await buildSummary(kind, sizeBudget());
  // The votes without the timestamp: unchanged votes needn't go out again.
  const key = summary.content.replace(/"at":\d+,/, '');
  const last = lastSent[kind];
  if (last && last.key === key && Date.now() - last.at < REFRESH_MS) return true;
  const event = finalizeEvent({
    kind: SUMMARY_KIND,
    created_at: summary.createdAt,
    tags: [['d', D_TAGS[kind]], ['expiration', String(summary.createdAt + SUMMARY_EXPIRY_S)], ['t', 'opentb']],
    content: summary.content,
  }, secretKey);
  const results = await Promise.allSettled(pool.publish(relays, event).map((p) => withTimeout(p, PUBLISH_TIMEOUT_MS)));
  const ok = relays.filter((_, i) => results[i]?.status === 'fulfilled');
  const failed = relays.filter((_, i) => results[i]?.status !== 'fulfilled');
  state.published = { at: Date.now(), ok, failed, bytes: summary.bytes, budget: summary.budget, entries: summary.entries, left_out: summary.left_out };
  if (ok.length > 0) lastSent[kind] = { at: Date.now(), key };
  state.reachable = ok.length > 0;
  log.info('ac sync: summary published', { kind, ok: ok.length, failed: failed.length, bytes: summary.bytes, entries: summary.entries });
  return ok.length > 0;
}

// No relay in use answers: rank them again now, at most every
// RERANK_GAP_MS while the outage lasts. True if it re-ranked.
async function rerankIfDue(): Promise<boolean> {
  if (Date.now() - lastRerankAt < RERANK_GAP_MS) return false;
  lastRerankAt = Date.now();
  log.warn('ac sync: no relay in use answered, re-ranking now');
  await rankRelays().catch(() => undefined);
  return true;
}

// The latest valid summary of one kind per server from the relays: from
// the given authors only, or from any server when authors is null (the open mode).
export async function fetchSummaries(relays: string[], authors: string[] | null, kind: ReportKind = 'ac'): Promise<Map<string, Event>> {
  const latest = new Map<string, Event>();
  if (relays.length === 0 || (authors && authors.length === 0)) return latest;
  const nowS = Date.now() / 1000;
  const events = await pool.querySync(relays, {
    kinds: [SUMMARY_KIND], '#d': [D_TAGS[kind]], since: Math.floor(nowS - WINDOW_S),
    ...(authors ? { authors } : { limit: READ_LIMIT }),
  }, { maxWait: 8_000 });
  for (const ev of events) {
    if ((authors && !authors.includes(ev.pubkey)) || !ev.tags.some((t) => t[0] === 'd' && t[1] === D_TAGS[kind]) || !verifyEvent(ev)) continue;
    const exp = Number(ev.tags.find((t) => t[0] === 'expiration')?.[1]);
    if (Number.isFinite(exp) && exp < nowS) continue;
    const prev = latest.get(ev.pubkey);
    if (!prev || ev.created_at > prev.created_at) latest.set(ev.pubkey, ev);
  }
  return latest;
}

export async function readTrustedSummaries(): Promise<void> {
  for (const kind of REPORT_KINDS) await readKind(kind);
}

const FUTURE_SLACK_S = 15 * 60;
const MAX_REMOTE_SERVERS = 200;

async function readKind(kind: ReportKind): Promise<void> {
  const relays = usedRelays();
  const trusted = [...trustedKeys()].filter((k) => k !== publicKey);
  const blocked = blockedKeys();
  const nowS = Math.floor(Date.now() / 1000);
  const touched = new Set<string>();

  // Summaries too old to count, from blocked servers, or (listed mode)
  // from servers not on the list, go.
  const all = await db.select({ pubkey: acRemoteSummaries.pubkey, createdAt: acRemoteSummaries.createdAt, totals: acRemoteSummaries.totals })
    .from(acRemoteSummaries).where(eq(acRemoteSummaries.kind, kind));
  const drop = all.filter((r) => r.createdAt < nowS - WINDOW_S || blocked.has(r.pubkey) || (!openMode() && !trusted.includes(r.pubkey)));
  if (drop.length) {
    await db.delete(acRemoteSummaries).where(and(eq(acRemoteSummaries.kind, kind), inArray(acRemoteSummaries.pubkey, drop.map((r) => r.pubkey))));
    for (const r of drop) Object.keys(r.totals as object).forEach((k) => touched.add(k));
  }

  const latest = await fetchSummaries(relays, openMode() ? null : trusted, kind);
  const stored = all.filter((r) => !drop.includes(r));
  for (const [pubkey, ev] of latest) {
    if (pubkey === publicKey || blocked.has(pubkey)) continue;
    const before = stored.find((s) => s.pubkey === pubkey);
    if (before && before.createdAt >= ev.created_at) continue;
    // From the future: it would never age out.
    if (ev.created_at > nowS + FUTURE_SLACK_S) continue;
    // Open mode: a bounded number of servers, so made-up keys can't grow
    // the table without end (those already stored keep updating).
    if (!before && stored.length >= MAX_REMOTE_SERVERS) continue;
    const parsed = parseSummary(ev.content);
    if (!parsed) { log.warn('ac sync: refused a malformed summary', { kind, from: pubkey.slice(0, 8) }); continue; }
    const totals = Object.fromEntries([...parsed.totals].map(([k, v]) => [k, [v.score, v.people, v.newest]]));
    // first_seen_at is set once, by the first summary from this server.
    if (!before) stored.push({ pubkey, createdAt: ev.created_at, totals });
    await db.insert(acRemoteSummaries)
      .values({ pubkey, kind, createdAt: ev.created_at, totals })
      .onConflictDoUpdate({ target: [acRemoteSummaries.pubkey, acRemoteSummaries.kind], set: { createdAt: ev.created_at, totals, receivedAt: new Date() } });
    Object.keys(totals).forEach((k) => touched.add(k));
    if (before) Object.keys(before.totals as object).forEach((k) => touched.add(k));
  }
  state.read[kind] = { at: Date.now(), peers: latest.size, relays };
  if (touched.size > 0) await applyRemoteChange(kind, [...touched]);
}

export async function startAcSync(): Promise<void> {
  if (!config.acSync.enabled) {
    log.info('ac sync off (AC_SYNC is not "true"): no contact with Nostr relays');
    return;
  }
  await loadKeys();
  log.info('ac sync on', { key: nip19.npubEncode(publicKey), mode: openMode() ? 'open' : 'listed' });
  await rankRelays().catch((err) => log.warn('nostr relay ranking failed', { err: String(err) }));
  lastRerankAt = Date.now();
  const tick = async () => {
    const ok = await publish().catch((err) => { log.warn('ac sync publish failed', { err: String(err) }); return false; });
    // Every relay in use silent: look for others now and try once more.
    if (!ok && (await rerankIfDue())) await publish().catch(() => false);
    await readTrustedSummaries().catch((err) => log.warn('ac sync read failed', { err: String(err) }));
  };
  await tick();
  setInterval(tick, TICK_MS).unref();
  setInterval(() => { rankRelays().catch(() => undefined); }, REFRESH_MS).unref();
}

// For GET /ac-reports/sharing.
// Where this server runs, so the AC tab shows admins the one command that
// turns sharing on there: Kubernetes sets KUBERNETES_SERVICE_HOST in every
// pod; the server install (server/install.sh) mounts /srv/opentb/local-data
// (seen in mountinfo, or OPENTB_INSTALL=server); else Docker, or neither.
export type Runtime = 'kubernetes' | 'server' | 'docker' | 'other';
function detectRuntime(): Runtime {
  if (process.env.KUBERNETES_SERVICE_HOST) return 'kubernetes';
  if (process.env.OPENTB_INSTALL === 'server') return 'server';
  try {
    const mount = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n')
      .map((l) => l.split(' ')).find((f) => f[4] === '/app/local-data');
    if (mount) return mount[3].endsWith('/srv/opentb/local-data') || mount[3] === '/opentb/local-data' ? 'server' : 'docker';
  } catch { /* not Linux */ }
  return fs.existsSync('/.dockerenv') ? 'docker' : 'other';
}
const runtime = detectRuntime();

// Servers and summaries are those of the season's kind (AC or heating).
export function syncStatus() {
  const enabled = config.acSync.enabled;
  const kind = climateMode();
  const recent = state.published && Date.now() - state.published.at < 2 * REFRESH_MS ? state.published : null;
  return {
    shared: enabled && state.reachable === true && !!recent,
    enabled,
    runtime,
    // On, but no relay in use answered the last time: reconnecting.
    relays_reachable: enabled ? state.reachable : null,
    // Right now: relays this server holds an open connection to, of all
    // the relays it knows (the ranked list).
    relays_connected: enabled ? [...pool.listConnectionStatus().values()].filter(Boolean).length : 0,
    relays_known: enabled ? relayRanking().relays.length : 0,
    public_key: publicKey ? nip19.npubEncode(publicKey) : null,
    mode: openMode() ? 'open' : 'listed',
    servers_counted: enabled ? countedServers(kind) : 0,
    // Influence each other server has earned by agreeing (0–1).
    servers: enabled ? serverReputations(kind).slice(0, 50).map((r) => ({
      key: nip19.npubEncode(r.pubkey), weight: Math.round(r.weight * 100) / 100, agree: r.agree, disagree: r.disagree, trusted: r.trusted,
    })) : [],
    summaries_received: state.read[kind]?.peers ?? 0,
    last_published: state.published,
    last_read: state.read[kind],
    worst_case_bytes: WORST_CASE_BYTES,
    relays: relayRanking(),
  };
}
