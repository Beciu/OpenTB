// Ticket offices and ticket vending machines, from info.stb. They sit in
// its stop catalog as type TICKET_OFFICE; each one's detail card adds the
// address and weekly opening hours. The set changes rarely, so it is
// loaded once after boot and refreshed daily, kept in memory.
//
// Detail cards are fetched one at a time on purpose: the info.stb worker
// pool is shared with live arrivals, and queueing ~140 calls at once
// would stall user requests behind them.

import { config } from '../config.js';
import { log } from '../log.js';
import { fetchStopCatalog, fetchStopDetails } from './stbInfo.js';

// Bucharest + Ilfov, generous enough to include every ticket point.
const REGION = { south: 44.3, west: 25.85, north: 44.62, east: 26.4 };

// "HH:MM-HH:MM" ("00:00-24:00" = non-stop); null = closed that day.
// Any value info.stb sends in another shape is passed through as-is.
export type OpeningHours = string | null;

export type TicketOffice = {
  id: string;
  name: string;
  // 'machine' for ticket vending machines (named "TVM …"), else 'office'.
  kind: 'office' | 'machine';
  address: string | null;
  lat: number;
  lon: number;
  // Null when info.stb didn't return this office's detail card.
  hours: { weekday: OpeningHours; saturday: OpeningHours; sunday: OpeningHours } | null;
  has_disability: boolean;
};

// info.stb writes "INCHIS" for closed days and sometimes "06.00-13.00".
function normaliseHours(raw: string | undefined): OpeningHours {
  const s = (raw ?? '').trim();
  if (!s || /^[îi]nchis$/i.test(s)) return null;
  const m = /^(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2})$/.exec(s);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}-${m[3].padStart(2, '0')}:${m[4]}` : s;
}

async function load(): Promise<TicketOffice[]> {
  const catalog = (await fetchStopCatalog(REGION)).filter((s) => s.type === 'TICKET_OFFICE');
  const out: TicketOffice[] = [];
  const before = new Map((offices ?? []).map((o) => [o.id, o]));
  for (const s of catalog) {
    let details = null;
    try {
      details = await fetchStopDetails(s.id);
    } catch (err) {
      log.warn('ticket office details failed', { id: s.id, err: String(err) });
      // Its details from the last load, rather than a day without hours.
      const kept = before.get(String(s.id));
      if (kept) { out.push({ ...kept, lat: s.lat, lon: s.lon }); continue; }
    }
    const schedule = details?.ticket_office?.ticketOfficeSchedule;
    const name = (details?.name || s.name).trim();
    out.push({
      id: String(s.id),
      name,
      kind: /^TVM\b/i.test(name) ? 'machine' : 'office',
      address: details?.description?.trim() || null,
      lat: s.lat,
      lon: s.lon,
      hours: schedule
        ? {
            weekday: normaliseHours(schedule.weekday),
            saturday: normaliseHours(schedule.saturday),
            sunday: normaliseHours(schedule.sunday),
          }
        : null,
      has_disability: details?.has_disability === true,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'ro'));
}

let offices: TicketOffice[] | null = null;
let loadedAt = 0;
let inflight: Promise<TicketOffice[]> | null = null;
let timer: NodeJS.Timeout | null = null;

// Latest list. Loads on first use and whenever older than the refresh
// interval; if a refresh fails, the previous list keeps being served.
export async function getTicketOffices(): Promise<TicketOffice[]> {
  if (offices && Date.now() - loadedAt < config.ticketOfficesRefreshMs) return offices;
  if (!inflight) {
    inflight = load()
      .then((list) => {
        offices = list;
        loadedAt = Date.now();
        log.info('ticket offices loaded', { count: list.length });
        return list;
      })
      .finally(() => { inflight = null; });
  }
  try {
    return await inflight;
  } catch (err) {
    if (offices) {
      log.warn('ticket offices refresh failed, serving previous list', { err: String(err) });
      return offices;
    }
    throw err;
  }
}

export function startTicketOfficeSync(): void {
  if (timer) return;
  const run = () => {
    getTicketOffices().catch((err) => log.warn('ticket offices load failed', { err: String(err) }));
  };
  run();
  timer = setInterval(run, config.ticketOfficesRefreshMs);
}
