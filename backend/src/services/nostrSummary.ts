// The AC summary one OpenTB server shares with the others over Nostr
// (services/acSync; see AC-SYNC-RESEARCH.md). One
// replaceable event per server (kind 30078, d = "opentb-ac"), holding the
// server's own vote per vehicle (acVotes.localVoteTotals), replaced as it
// changes. Relays keep only the latest one, so nothing accumulates.
// Heating votes go in a second event of their own (d = "opentb-heat"),
// in the same format; servers that don't know it never ask for it.
//
// Size, and why it can never pass 1 MB:
//   content = {"v":1,"at":<unix>,"r":{"<fleet>":[<score×100>,<people>,<newest unix>],…}}
//   - one entry per vehicle, and a fleet number is 1–9999
//     (routes/acReports), so at most 9,999 entries, however many reports
//     come in or however long the server runs;
//   - the longest entry, escaped inside the event's JSON, is
//     "\"9999\":[-999999,99999,9999999999]," ≈ 38 bytes;
//   - so the whole message (["EVENT", {id, pubkey, sig, tags, content…}])
//     is at most ≈ 9,999 × 38 + ~400 ≈ 380 KB, checked by WORST_CASE_BYTES
//     below. A realistic fleet (~2,500 vehicles with reports) is ~90 KB.
// On top of that every summary is measured before it goes out and, if it
// would pass the budget (1 MB, or less when a relay in use accepts less),
// the weakest votes are left out first until it fits.

import { localVoteTotals, type ReportKind, type VoteTotal } from './acVotes.js';

export const MAX_MESSAGE_BYTES = 1_000_000;
export const SUMMARY_KIND = 30078;
export const SUMMARY_D_TAG = 'opentb-ac';
export const D_TAGS: Record<ReportKind, string> = { ac: SUMMARY_D_TAG, heat: 'opentb-heat' };
// Relays drop a summary its server stopped refreshing (NIP-40).
export const SUMMARY_EXPIRY_S = 30 * 86_400;
const MAX_FLEET = 9_999;

type Entry = [number, number, number];

function encode(entries: VoteTotal[], at: number): string {
  const r: Record<string, Entry> = {};
  for (const e of entries) {
    r[e.vehicleId] = [
      Math.max(-999_999, Math.min(999_999, Math.round(e.score * 100))),
      Math.min(99_999, e.people),
      Math.floor(e.newest.getTime() / 1000),
    ];
  }
  return JSON.stringify({ v: 1, at, r });
}

// Bytes of the whole relay message carrying this content, exactly: the
// id, key and signature have fixed lengths, so placeholders measure right.
export function messageBytes(content: string, at: number, dTag = SUMMARY_D_TAG): number {
  const event = {
    id: '0'.repeat(64),
    pubkey: '0'.repeat(64),
    created_at: at,
    kind: SUMMARY_KIND,
    tags: [['d', dTag], ['expiration', String(at + SUMMARY_EXPIRY_S)], ['t', 'opentb']],
    content,
    sig: '0'.repeat(128),
  };
  return Buffer.byteLength(JSON.stringify(['EVENT', event]), 'utf8');
}

// The largest summary possible: every fleet number 1–9999, each written
// at full width, every field at its widest, under the longer d tag.
export const WORST_CASE_BYTES = (() => {
  const at = 9_999_999_999;
  const r: Record<string, Entry> = {};
  for (let i = 1; i <= MAX_FLEET; i++) r[String(i).padStart(4, '0')] = [-999_999, 99_999, at];
  return messageBytes(JSON.stringify({ v: 1, at, r }), at, D_TAGS.heat);
})();
if (WORST_CASE_BYTES >= MAX_MESSAGE_BYTES) {
  throw new Error(`AC summary worst case ${WORST_CASE_BYTES} B is over the ${MAX_MESSAGE_BYTES} B limit`);
}

export type Summary = {
  content: string;
  createdAt: number;
  bytes: number;
  budget: number;
  entries: number;
  left_out: number;
};

// This server's summary, fitted to `budget` bytes (never above 1 MB):
// strongest votes first, the weakest left out if it doesn't fit.
export async function buildSummary(kind: ReportKind, budget = MAX_MESSAGE_BYTES, now = Date.now()): Promise<Summary> {
  const cap = Math.min(budget, MAX_MESSAGE_BYTES);
  const at = Math.floor(now / 1000);
  const d = D_TAGS[kind];
  const totals = (await localVoteTotals(kind, now)).sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
  let n = totals.length;
  let content = encode(totals, at);
  if (messageBytes(content, at, d) > cap) {
    // Largest prefix that fits.
    let lo = 0, hi = totals.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (messageBytes(encode(totals.slice(0, mid), at), at, d) <= cap) lo = mid;
      else hi = mid - 1;
    }
    n = lo;
    content = encode(totals.slice(0, n), at);
  }
  return { content, createdAt: at, bytes: messageBytes(content, at, d), budget: cap, entries: n, left_out: totals.length - n };
}

export type RemoteTotals = { at: number; totals: Map<string, { score: number; people: number; newest: number }> };

// Reads another server's summary, strictly: anything malformed, out of
// range, from the future or older than the vote window is refused (null).
export function parseSummary(content: string, now = Date.now(), windowDays = 14): RemoteTotals | null {
  if (content.length > MAX_MESSAGE_BYTES) return null;
  let raw: unknown;
  try { raw = JSON.parse(content); } catch { return null; }
  const o = raw as { v?: unknown; at?: unknown; r?: unknown };
  if (!o || o.v !== 1 || typeof o.at !== 'number' || typeof o.r !== 'object' || o.r === null) return null;
  const nowS = now / 1000;
  if (o.at > nowS + 600 || o.at < nowS - windowDays * 86_400) return null;
  const totals = new Map<string, { score: number; people: number; newest: number }>();
  for (const [k, v] of Object.entries(o.r as Record<string, unknown>)) {
    if (!/^[1-9]\d{0,3}$/.test(k) || !Array.isArray(v) || v.length !== 3) continue;
    const [score, people, newest] = v as unknown[];
    if (typeof score !== 'number' || typeof people !== 'number' || typeof newest !== 'number') continue;
    if (!Number.isFinite(score) || Math.abs(score) > 999_999 || people < 1 || people > 99_999) continue;
    if (newest > nowS + 600) continue;
    totals.set(k, { score: score / 100, people, newest });
    if (totals.size > MAX_FLEET) return null;
  }
  return { at: o.at, totals };
}
