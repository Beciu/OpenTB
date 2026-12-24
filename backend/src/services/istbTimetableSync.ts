// info.stb per-(line, stop, direction) timetable: fetcher + cache.
//
// Wire format: info.stb's /lines/stop?stop_id=X&selected_line_id=Y&direction=Z
// returns protobuf (mislabeled application/json). We extract the line
// sub-message (fn=10), then its repeated fn=10 hour rows. Each hour
// row carries:
//   - fn=1: hour identifier — either an ASCII-encoded varint (digit
//           char codes 48-57 → "0"-"9") wrapped in a sub-message, OR a
//           string like "11" / "23".
//   - fn=2 (repeated): minute strings ("34", "44", ...) OR empty
//           sub-messages used as separators / continuation markers.
//
// We collapse the hour rows into a clean JSON shape and persist it in
// `info_stb_timetable_cache` keyed by (lineId, stopId, direction, day
// type). info.stb gives only today's timetable (it ignores any date), so
// the row of today's kind of day (weekday, Saturday, Sunday/holiday,
// services/dayType) is replaced, and the other two stay from the last
// day of their kind: a look-ahead window that runs into tomorrow uses
// tomorrow's kind. `cached_at_date` carries the local YMD the row was
// fetched on; reads check it to detect staleness across midnight.

import { config } from '../config.js';
import { sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { infoStbTimetableCache } from '../db/schema.js';
import { log } from '../log.js';
import * as upstreamHealth from './upstreamHealth.js';
import { makeSingleFlight } from './singleFlight.js';
import { fetchWithBackoff } from './stbInfo.js';
import { dayTypeOf, type DayType } from './dayType.js';
import { checkStbTimetable } from './stbGtfs.js';
import { fillGridGaps } from './stbGtfsMerge.js';
import { asServerJob } from '../middleware/rateLimit.js';
import { userRequestsInFlight } from './userActivity.js';

const decoder = new TextDecoder('utf8');

type Field = { fn: number; wt: number; varint?: number; dbl?: number; bytes?: Uint8Array };

function readVarint(buf: Uint8Array, i: number) {
  let value = 0;
  let shift = 0;
  for (; i < buf.length; i++) {
    const b = buf[i];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value, next: i + 1 };
    shift += 7;
  }
  return { value, next: i };
}

function readDouble(buf: Uint8Array, i: number): number {
  return new DataView(buf.buffer, buf.byteOffset + i, 8).getFloat64(0, true);
}

// Bounds-defensive protobuf wire-format parser. Any malformed or
// truncated wire (length-prefix runs past the buffer, fixed64 without
// 8 bytes left, etc.) terminates the parse and returns whatever
// fields we managed to extract before the corruption — never throws.
// info.stb occasionally returns abridged or non-protobuf bodies (e.g.
// HTML on a gateway timeout); without this guard the DataView ctor
// inside readDouble throws RangeError and the calling refresh fails
// loudly when it could have just degraded to an empty response.
function parseMessage(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  while (i < buf.length) {
    const tag = readVarint(buf, i);
    if (tag.next === i) break; // varint consumed no bytes ⇒ end-of-buf
    i = tag.next;
    const fn = tag.value >>> 3;
    const wt = tag.value & 0x7;
    if (wt === 0) {
      const v = readVarint(buf, i);
      if (v.next === i) break;
      i = v.next;
      out.push({ fn, wt, varint: v.value });
    } else if (wt === 1) {
      if (i + 8 > buf.length) break;
      out.push({ fn, wt, dbl: readDouble(buf, i) });
      i += 8;
    } else if (wt === 2) {
      const ln = readVarint(buf, i);
      if (ln.next === i) break;
      i = ln.next;
      if (ln.value < 0 || i + ln.value > buf.length) break;
      out.push({ fn, wt, bytes: buf.slice(i, i + ln.value) });
      i += ln.value;
    } else if (wt === 5) {
      if (i + 4 > buf.length) break;
      i += 4;
      out.push({ fn, wt });
    } else {
      break;
    }
  }
  return out;
}

export type TimetableHourRow = {
  hour: string;          // "5", "06", "23"
  minutes: string[];     // ["34", "44", "00"]
};
export type TimetableGrid = {
  hours: TimetableHourRow[];
};

// Decode one hour-row sub-message.
//
//   fn=1: hour identifier
//   fn=2: repeated minute (string OR empty sub-message)
function decodeHourRow(buf: Uint8Array): TimetableHourRow | null {
  const fields = parseMessage(buf);
  let hour: string | null = null;
  const minutes: string[] = [];
  for (const f of fields) {
    if (f.fn === 1) {
      // ASCII-encoded varint inside a sub-message OR a string.
      if (f.wt === 2 && f.bytes) {
        // First try parsing as a sub-message (the wrapped ASCII varint case).
        const sub = parseMessage(f.bytes);
        const inner = sub.find((s) => s.fn === 6);
        if (inner?.varint != null) {
          // Single ASCII char varint (e.g. 53 → '5')
          hour = String.fromCharCode(inner.varint);
        } else {
          // Fall back to direct string interpretation
          const s = decoder.decode(f.bytes).trim();
          if (s) hour = s;
        }
      }
    } else if (f.fn === 2 && f.wt === 2 && f.bytes) {
      // Minute entries are short strings; ignore empty-sub-message
      // separators (they have non-printable bytes and parse as a
      // protobuf sub-message rather than a plain ASCII string).
      const s = decoder.decode(f.bytes);
      if (/^\d{1,2}$/.test(s)) minutes.push(s.padStart(2, '0'));
    }
  }
  if (hour == null) return null;
  return { hour, minutes };
}

// Extract the timetable grid from a top-level /lines/stop response.
//
//   top.fn=10 → line sub-message
//     line.fn=10 (repeated) → hour rows
export function parseTimetableResponse(buf: Uint8Array): TimetableGrid {
  const top = parseMessage(buf);
  const lineMsg = top.find((f) => f.fn === 10)?.bytes;
  if (!lineMsg) return { hours: [] };
  const lineFields = parseMessage(lineMsg);
  const hours: TimetableHourRow[] = [];
  for (const f of lineFields) {
    if (f.fn !== 10 || f.wt !== 2 || !f.bytes) continue;
    const row = decodeHourRow(f.bytes);
    if (row) hours.push(row);
  }
  return { hours };
}

// Today's local-Bucharest YMD (YYYYMMDD). Anchored to the agency tz so
// the date rolls when STB's operational day rolls, not at UTC midnight.
const AGENCY_TZ = 'Europe/Bucharest';
const _ymdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: AGENCY_TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
});
export function todayLocalYmd(): string {
  const parts = Object.fromEntries(_ymdFmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

// Bucharest's UTC offset (seconds) at an instant.
const _wallFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: AGENCY_TZ,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});
function offsetSecAt(unix: number): number {
  const p = Object.fromEntries(_wallFmt.formatToParts(new Date(unix * 1000)).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) / 1000;
  return wall - unix;
}

// Unix seconds of a Bucharest wall-clock time on the YMD. Each time gets
// the offset in force at that moment, so the hours after a clock change
// land right. h may run past 23 (next day).
export function localWallToUnix(ymd: string, h: number, m: number): number {
  const wall = Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), h, m) / 1000;
  return wall - offsetSecAt(wall - offsetSecAt(wall));
}

// Unix-seconds of 00:00:00 local on the YMD (Europe/Bucharest).
export function localMidnightUnixForYmd(ymd: string): number {
  return localWallToUnix(ymd, 0, 0);
}

// Project a TimetableGrid onto one local day (YYYYMMDD, Bucharest):
// each (hour, minute) anchored to that day's local midnight. Returns
// absolute unix seconds within [fromUnix, toUnix], sorted ascending.
// Night lines list their hours as 0…5 then 23, 0: the small hours land
// at the start of the day, the late ones at its end.
function projectGridOnDay(payload: TimetableGrid, day: string, fromUnix: number, toUnix: number): number[] {
  const out = new Set<number>();
  for (const row of payload.hours) {
    const h = parseInt(row.hour, 10);
    if (!Number.isFinite(h)) continue;
    // Clocks change on the hour, so one lookup per hour is exact.
    const hourAt = localWallToUnix(day, h, 0);
    for (const minStr of row.minutes) {
      const m = parseInt(minStr, 10);
      if (!Number.isFinite(m)) continue;
      const t = hourAt + m * 60;
      if (t >= fromUnix && t <= toUnix) out.add(t);
    }
  }
  return [...out].sort((a, b) => a - b);
}

// The Bucharest date (YYYYMMDD) of an instant.
function ymdOf(unix: number): string {
  const parts = Object.fromEntries(_ymdFmt.formatToParts(new Date(unix * 1000)).map((p) => [p.type, p.value]));
  return `${parts.year}${parts.month}${parts.day}`;
}

// Every departure of one line at one stop in [fromUnix, toUnix], from
// its timetables. Today's from `tt` (getTimetable). A window that runs
// past midnight (late evening, or the 4 h / 8 h look-ahead) takes each
// following day from the timetable kept for that kind of day (a Friday
// night reaches Saturday's). With none kept (or an empty one), the
// local GTFS timetable for that day stands in (`gtfsFor`); when GTFS has
// nothing that day either, the line doesn't run then, unless GTFS
// doesn't know the line here at all (nothing today either): only then
// is today's timetable repeated, as a best guess. Sorted ascending,
// without duplicates.
export async function timetableTimesInWindow(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  tt: TimetableReadResult,
  fromUnix: number,
  toUnix: number,
  gtfsFor?: (fromUnix: number, toUnix: number) => Promise<number[]>,
): Promise<number[]> {
  const today = tt.degraded ? todayLocalYmd() : tt.cachedAtDate;
  const out = new Set(projectGridOnDay(tt.payload, today, fromUnix, toUnix));
  for (const t of await gapsFilled(lineId, stopId, direction, tt.payload, today, gtfsFor)) {
    if (t >= fromUnix && t <= toUnix) out.add(t);
  }
  // The following days the window reaches (DST days are 23 or 25 hours
  // long, hence each midnight re-derived from the date 36 h on).
  let day = today;
  for (let n = 0; n < 2; n++) {
    day = ymdOf(localMidnightUnixForYmd(day) + 36 * 3600);
    if (localMidnightUnixForYmd(day) > toUnix) break;
    for (const t of await wholeDay(lineId, stopId, direction, tt, today, day, gtfsFor)) {
      if (t >= fromUnix && t <= toUnix) out.add(t);
    }
  }
  return [...out].sort((a, b) => a - b);
}

// One following day's departures, worked out once per 10 minutes: the
// arrivals refresh every few seconds, and the GTFS stand-in is a query.
const DAY_CACHE_MS = 10 * 60_000;
const dayCache = new Map<string, { at: number; times: number[] }>();
async function wholeDay(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  tt: TimetableReadResult,
  today: string,
  day: string,
  gtfsFor?: (fromUnix: number, toUnix: number) => Promise<number[]>,
): Promise<number[]> {
  const key = `${lineId}|${stopId}|${direction}|${today}|${day}`;
  const hit = dayCache.get(key);
  if (hit && Date.now() - hit.at < DAY_CACHE_MS) return hit.times;
  const start = localMidnightUnixForYmd(day);
  const end = localMidnightUnixForYmd(ymdOf(start + 36 * 3600)) - 1;
  const kept = await readCached(lineId, stopId, direction, dayTypeOf(day));
  let times: number[];
  if (kept && kept.payload.hours.length > 0) {
    times = [...new Set([
      ...projectGridOnDay(kept.payload, day, start, end),
      ...await gapsFilled(lineId, stopId, direction, kept.payload, day, gtfsFor),
    ])].sort((a, b) => a - b);
  } else {
    times = gtfsFor ? await gtfsFor(start, end) : [];
    if (times.length === 0) {
      const todayStart = localMidnightUnixForYmd(today);
      const gtfsKnowsIt = gtfsFor ? (await gtfsFor(todayStart, start - 1)).length > 0 : false;
      if (!gtfsKnowsIt) times = projectGridOnDay(tt.payload, day, start, end);
    }
  }
  if (dayCache.size > 5_000) dayCache.clear();
  dayCache.set(key, { at: Date.now(), times });
  return times;
}

// info.stb's grid can be cut off (since December 2026 it often stops at
// 12:59, keeping only the last departure after that): the departures the
// GTFS stand-in has in the hours missing, when it agrees with the hours
// the grid has (services/stbGtfsMerge fillGridGaps). Once per 10 minutes
// a day, like wholeDay.
async function gapsFilled(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  grid: TimetableGrid,
  day: string,
  gtfsFor?: (fromUnix: number, toUnix: number) => Promise<number[]>,
): Promise<number[]> {
  if (!gtfsFor || grid.hours.length === 0) return [];
  const key = `fill|${lineId}|${stopId}|${direction}|${day}|${grid.hours.length}`;
  const hit = dayCache.get(key);
  if (hit && Date.now() - hit.at < DAY_CACHE_MS) return hit.times;
  const start = localMidnightUnixForYmd(day);
  const end = localMidnightUnixForYmd(ymdOf(start + 36 * 3600)) - 1;
  const gridMinutes = grid.hours.flatMap((row) =>
    row.minutes.map((m) => parseInt(row.hour, 10) * 60 + parseInt(m, 10))).filter(Number.isFinite);
  const stand = (await gtfsFor(start, end)).map((t) => ({ t, minute: Math.floor(((t + offsetSecAt(t)) % 86_400) / 60) }));
  const times = fillGridGaps(gridMinutes, stand);
  if (dayCache.size > 5_000) dayCache.clear();
  dayCache.set(key, { at: Date.now(), times });
  return times;
}

/* ----------------------------- public API ---------------------------------- */

// Build the timetable endpoint URL.
function timetableUrl(lineId: number, stopId: string, direction: 0 | 1): string {
  // info.stb's stop arrivals endpoint base ends at `/lines/stops`; the
  // timetable endpoint sits next to it at `/lines/stop` (singular).
  // Construct from the same host root rather than introducing another
  // config var.
  const base = config.infoStb.stopArrivals.replace(/\/lines\/stops$/, '/lines/stop');
  return `${base}?stop_id=${encodeURIComponent(stopId)}&selected_line_id=${lineId}&direction=${direction}`;
}

// Single-flight + failure-backoff wrapper. Per-key concurrency:
// concurrent reads for the same (line, stop, dir) tuple share a single
// upstream fetch and resolve together when the UPSERT commits.
const sf = makeSingleFlight<TimetableGrid>({ failureBackoffMs: 60_000 });

// Fetch + parse from info.stb. Pure: no DB write, no health-state
// observation beyond what the underlying fetch helper already does.
async function fetchOnce(lineId: number, stopId: string, direction: 0 | 1): Promise<TimetableGrid> {
  // Routed through the standard info.stb fetcher so worker-slot
  // assignment, token rotation, 412 cooldown, and health tracking all
  // apply consistently.
  const res = await fetchWithBackoff(timetableUrl(lineId, stopId, direction), 'protobuf');
  if (!res.ok) {
    throw new Error(`timetable fetch returned ${res.status}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  return parseTimetableResponse(buf);
}

// Read the cached row of one kind of day; with none given, the most
// recently fetched of any kind.
async function readCached(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  dayType?: DayType,
): Promise<{ payload: TimetableGrid; cachedAtDate: string } | null> {
  const rows = await db
    .select({
      payload: infoStbTimetableCache.payload,
      cachedAtDate: infoStbTimetableCache.cachedAtDate,
    })
    .from(infoStbTimetableCache)
    .where(sql`
      ${infoStbTimetableCache.infoStbLineId} = ${lineId}
      AND ${infoStbTimetableCache.infoStbStopId} = ${stopId}
      AND ${infoStbTimetableCache.direction} = ${direction}
      ${dayType ? sql`AND ${infoStbTimetableCache.dayType} = ${dayType}` : sql``}
    `)
    .orderBy(sql`${infoStbTimetableCache.refreshedAt} DESC`)
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return { payload: r.payload as TimetableGrid, cachedAtDate: r.cachedAtDate };
}

async function upsertRow(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  payload: TimetableGrid,
): Promise<void> {
  const today = todayLocalYmd();
  await db.execute(sql`
    INSERT INTO ${infoStbTimetableCache}
      (info_stb_line_id, info_stb_stop_id, direction, cached_at_date, day_type, payload, refreshed_at)
    VALUES (${lineId}, ${stopId}, ${direction}, ${today}, ${dayTypeOf(today)}, ${JSON.stringify(payload)}::jsonb, NOW())
    ON CONFLICT (info_stb_line_id, info_stb_stop_id, direction, day_type) DO UPDATE
    SET cached_at_date = EXCLUDED.cached_at_date,
        payload = EXCLUDED.payload,
        refreshed_at = NOW()
  `);
}

export type TimetableReadResult = {
  payload: TimetableGrid;
  cachedAtDate: string;     // today's YMD if fresh; older if degraded
  degraded: boolean;        // true if we couldn't refresh and cached_at_date != today
};

// One refresh from info.stb: fetched, kept, compared with STB's GTFS copy.
function refresh(lineId: number, stopId: string, direction: 0 | 1) {
  return sf.run(`istbTimetable:${lineId}:${stopId}:${direction}`, async () => {
    upstreamHealth.assertHealthy('info_stb');
    const fresh = await fetchOnce(lineId, stopId, direction);
    await upsertRow(lineId, stopId, direction, fresh);
    // Does STB's GTFS copy still have this line's timetable? (services/stbGtfs)
    void checkStbTimetable(lineId, stopId, fresh.hours.flatMap((row) =>
      row.minutes.map((m) => parseInt(row.hour, 10) * 60 + parseInt(m, 10)).filter(Number.isFinite)));
    return fresh;
  }).catch((err) => {
    log.warn('timetable refresh failed', { lineId, stopId, direction, err: String(err) });
    return null;
  });
}

// Refreshes that nobody waits for (staleOk below): one at a time, each once
// no rider is being answered. In the shared info.stb queue they would stand
// in front of the live positions of the very stop that asked for them.
const RIDER_WAIT_STEP_MS = 100;
const RIDER_WAIT_MAX_MS = 5_000;
const later = new Map<string, () => Promise<unknown>>();
let refreshing = false;
function refreshLater(lineId: number, stopId: string, direction: 0 | 1): void {
  const key = `${lineId}:${stopId}:${direction}`;
  if (!later.has(key)) later.set(key, () => refresh(lineId, stopId, direction));
  if (refreshing) return;
  refreshing = true;
  void asServerJob(async () => {
    // Jobs added meanwhile are reached too: a Map is walked live.
    for (const [k, job] of later) {
      const from = Date.now();
      do await new Promise((r) => setTimeout(r, RIDER_WAIT_STEP_MS));
      while (userRequestsInFlight() > 0 && Date.now() - from < RIDER_WAIT_MAX_MS);
      await job();
      later.delete(k);
    }
    refreshing = false;
  });
}

// How old a kept timetable may be to stand in while today's is fetched.
const STALE_OK_DAYS = 30;
const daysOld = (ymd: string, today: string) =>
  Math.round((localMidnightUnixForYmd(today) - localMidnightUnixForYmd(ymd)) / 86_400);

// Block-on-stale: if the cached row isn't today's, fetch fresh and
// return that. Concurrent readers for the same key share one fetch via
// the single-flight primitive. Failure-backoff prevents hammering a
// broken upstream.
//
// Returns null only if the cache is cold AND we can't reach info.stb.
// Otherwise always returns whatever data we managed to assemble, with
// `degraded` set to true when the row is stale.
//
// With `staleOk` (the stop page, which asks for every line at the stop) a
// row from an earlier day of today's kind is returned at once and today's
// is fetched afterwards (refreshLater): the next refresh of the page has it.
export async function getTimetable(
  lineId: number,
  stopId: string,
  direction: 0 | 1,
  { staleOk = false }: { staleOk?: boolean } = {},
): Promise<TimetableReadResult | null> {
  const today = todayLocalYmd();
  // Today's kind of day; failing a refresh, any kind kept (stale beats
  // nothing, flagged degraded).
  const sameKind = await readCached(lineId, stopId, direction, dayTypeOf(today));
  const cached = sameKind ?? await readCached(lineId, stopId, direction);
  if (cached && cached.cachedAtDate === today) {
    return { payload: cached.payload, cachedAtDate: today, degraded: false };
  }

  if (staleOk && sameKind && daysOld(sameKind.cachedAtDate, today) <= STALE_OK_DAYS) {
    refreshLater(lineId, stopId, direction);
    return { payload: sameKind.payload, cachedAtDate: sameKind.cachedAtDate, degraded: true };
  }

  // Stale or cold — single-flight refresh.
  const sfResult = await refresh(lineId, stopId, direction);

  if (sfResult && !('skipped' in sfResult)) {
    // Shouldn't happen — sf.run always returns {skipped, ...}. Defensive.
    return null;
  }
  if (sfResult && sfResult.skipped) {
    // Backoff cooldown — serve whatever's in cache, mark degraded
    return cached
      ? { payload: cached.payload, cachedAtDate: cached.cachedAtDate, degraded: true }
      : null;
  }
  if (sfResult && !sfResult.skipped) {
    return { payload: sfResult.result, cachedAtDate: today, degraded: false };
  }
  // sfResult is null (fetch errored). Fall back to cache or null.
  return cached
    ? { payload: cached.payload, cachedAtDate: cached.cachedAtDate, degraded: true }
    : null;
}
