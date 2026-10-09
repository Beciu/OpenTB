// Whose AC summaries count (services/acSync, acVotes). By default any
// OpenTB server's summary counts, with no list to keep, under rules that
// make faking the vote expensive rather than free:
//   - a new server counts only after publishing for PROBATION_MS, so a
//     swarm of fresh fake keys can't take over at once;
//   - a server's say on any one vehicle is at most SERVER_CAP (as much
//     as that many fresh reports), times its weight: influence it earns
//     by agreeing with everyone else (reputations below);
//   - at most MAX_SERVERS other servers count, longest-running first, so
//     new keys can't push established servers out;
//   - NOSTR_BLOCKED_KEYS never count (an emergency brake).
// NOSTR_TRUSTED_KEYS always count, from the start, uncapped, at full
// weight.
// NOSTR_TRUST=listed turns the open mode off: only trusted keys count.

import * as nip19 from 'nostr-tools/nip19';
import { config } from '../config.js';

export const PROBATION_MS = 2 * 86_400_000;
export const SERVER_CAP = 10;
export const MAX_SERVERS = 100;
// Weight of a server with too little to judge it by yet.
export const START_WEIGHT = 0.2;
// Agreeing comparisons for full weight; fewer than MIN_JUDGED: no verdict yet.
const FULL_WEIGHT_AT = 20;
const MIN_JUDGED = 3;
// A vote this strong (in fresh reports) counts as an opinion.
const CLEAR = 0.5;
const ROUNDS = 3;

function toHex(list: string[]): Set<string> {
  const out = new Set<string>();
  for (const k of list) {
    try {
      const h = k.startsWith('npub') ? (nip19.decode(k as `npub1${string}`).data as string) : k.toLowerCase();
      if (/^[0-9a-f]{64}$/.test(h)) out.add(h);
    } catch { /* malformed: ignored */ }
  }
  return out;
}

export const trustedKeys = () => toHex(config.acSync.trustedKeys);
export const blockedKeys = () => toHex(config.acSync.blockedKeys);
export const openMode = () => config.acSync.trust !== 'listed';

export type Counted = { pubkey: string; cap: number };

export type Reputation = { pubkey: string; weight: number; agree: number; disagree: number; trusted: boolean };

// Influence earned by agreeing. Each server's clear votes are compared
// with a reference: this server's own riders where they have a clear
// verdict on that vehicle, otherwise all the other servers together,
// each counted with its current weight. From agreements a and
// disagreements d (n = a + d):
//   n < MIN_JUDGED          weight START_WEIGHT (new, not judged yet)
//   mostly disagreeing      weight 0: it stops counting
//   mostly agreeing         0.2 + 0.8 × (2r − 1) × min(1, n / 20),
//                           r = (a + 1) / (n + 2)
// so influence grows with both how often it agrees and how much evidence
// there is: about 20 agreeing comparisons for (nearly) full weight.
// Trusted servers keep weight 1. Weights depend on each other, so this
// runs a few rounds, each from the previous round's weights. Nothing is
// stored: it's worked out again from the current summaries each time.
// `scores`: each server's current (faded, capped) vote per vehicle;
// `local`: this server's own vote per vehicle.
export function reputations(
  servers: Array<{ pubkey: string; trusted: boolean; scores: Map<string, number> }>,
  local: Map<string, number>,
): Map<string, Reputation> {
  const weight = new Map(servers.map((s) => [s.pubkey, s.trusted ? 1 : START_WEIGHT]));
  let out = new Map<string, Reputation>();
  for (let round = 0; round < ROUNDS; round++) {
    const total = new Map<string, number>();
    for (const s of servers) {
      const w = weight.get(s.pubkey)!;
      for (const [v, x] of s.scores) total.set(v, (total.get(v) ?? 0) + w * x);
    }
    out = new Map();
    for (const s of servers) {
      let agree = 0, disagree = 0;
      const own = weight.get(s.pubkey)!;
      for (const [v, x] of s.scores) {
        if (Math.abs(x) < CLEAR) continue;
        const mine = local.get(v) ?? 0;
        const ref = Math.abs(mine) >= CLEAR ? mine : (total.get(v) ?? 0) - own * x;
        if (Math.abs(ref) < CLEAR) continue;
        if (Math.sign(ref) === Math.sign(x)) agree++; else disagree++;
      }
      const n = agree + disagree;
      const r = (agree + 1) / (n + 2);
      const w = s.trusted ? 1
        : n < MIN_JUDGED ? START_WEIGHT
        : r <= 0.5 ? 0
        : START_WEIGHT + (1 - START_WEIGHT) * (2 * r - 1) * Math.min(1, n / FULL_WEIGHT_AT);
      out.set(s.pubkey, { pubkey: s.pubkey, weight: w, agree, disagree, trusted: s.trusted });
    }
    for (const [k, rep] of out) weight.set(k, rep.weight);
  }
  return out;
}

// Which stored summaries count right now, and with what cap.
export function selectCounted(rows: Array<{ pubkey: string; firstSeenAt: Date }>, now = Date.now()): Counted[] {
  const trusted = trustedKeys(), blocked = blockedKeys();
  const out: Counted[] = [];
  for (const r of rows) if (trusted.has(r.pubkey) && !blocked.has(r.pubkey)) out.push({ pubkey: r.pubkey, cap: Infinity });
  if (!openMode()) return out;
  const open = rows
    .filter((r) => !trusted.has(r.pubkey) && !blocked.has(r.pubkey) && now - r.firstSeenAt.getTime() >= PROBATION_MS)
    .sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime())
    .slice(0, MAX_SERVERS);
  for (const r of open) out.push({ pubkey: r.pubkey, cap: SERVER_CAP });
  return out;
}
