// Hourly weather for Bucharest, from Open-Meteo (open-meteo.com, free,
// no key, CC BY 4.0). Fetched here rather than in the browser so riders
// don't talk to a third party, and so every user shares one upstream
// call per refresh interval instead of making their own.
//
// Two days of hours are cached; each request slices the current
// Bucharest hour and the ones after it from that, so the answer moves
// on at the top of the hour even between refreshes.

import { log } from '../log.js';

// Piața Universității — the centre the map opens on.
const LAT = 44.4355;
const LON = 26.1025;
const TZ = 'Europe/Bucharest';
const URL =
  `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
  `&hourly=temperature_2m,weather_code,is_day&timezone=${encodeURIComponent(TZ)}&forecast_days=2`;

const REFRESH_MS = 15 * 60_000;
// After a failed refresh, wait this long before asking again (the
// previous forecast keeps being served meanwhile).
const FAILURE_BACKOFF_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;

export type WeatherHour = {
  // Local Bucharest time, "YYYY-MM-DDTHH:00".
  time: string;
  temp_c: number;
  // WMO weather interpretation code (0 clear … 99 thunderstorm with hail).
  weather_code: number;
  is_day: boolean;
};

type OpenMeteoHourly = {
  hourly?: { time?: string[]; temperature_2m?: number[]; weather_code?: number[]; is_day?: number[] };
};

let hours: WeatherHour[] | null = null;
let fetchedAt = 0;
let failedAt = 0;
let inflight: Promise<void> | null = null;

async function load(): Promise<void> {
  const res = await fetch(URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`open-meteo HTTP ${res.status}`);
  const h = ((await res.json()) as OpenMeteoHourly).hourly;
  const time = h?.time ?? [];
  const out: WeatherHour[] = [];
  time.forEach((t, i) => {
    const temp = h?.temperature_2m?.[i];
    const code = h?.weather_code?.[i];
    if (typeof temp !== 'number' || typeof code !== 'number') return;
    out.push({ time: t, temp_c: temp, weather_code: code, is_day: h?.is_day?.[i] === 1 });
  });
  if (out.length === 0) throw new Error('open-meteo returned no hours');
  hours = out;
  fetchedAt = Date.now();
}

async function refreshIfStale(): Promise<void> {
  const now = Date.now();
  if (now - fetchedAt < REFRESH_MS || now - failedAt < FAILURE_BACKOFF_MS) return;
  inflight ??= load()
    .catch((err) => {
      failedAt = Date.now();
      log.warn('weather refresh failed', { err: String(err) });
    })
    .finally(() => { inflight = null; });
  await inflight;
}

// "YYYY-MM-DDTHH:00" for the current hour in Bucharest, the same form
// Open-Meteo labels its hours with.
function currentHourKey(): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:00`;
}

// AC or heating season, for the AC tab and every vehicle's badge
// (vehicles.resolveAc): heating while the median of today's 24 hourly
// temperatures in Bucharest is below HEAT_BELOW_C.
export const HEAT_BELOW_C = 18;

export function todayMedianC(): number | null {
  void refreshIfStale();
  if (!hours) return null;
  const day = currentHourKey().slice(0, 10);
  const t = hours.filter((h) => h.time.startsWith(day)).map((h) => h.temp_c).sort((a, b) => a - b);
  if (t.length === 0) return null;
  const m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
}

export function climateMode(): 'ac' | 'heat' {
  const median = todayMedianC();
  if (median != null) return median < HEAT_BELOW_C ? 'heat' : 'ac';
  // shortcut: no forecast loaded yet (first seconds after a start, or Open-Meteo down): May–September is AC, the rest heating.
  const month = Number(currentHourKey().slice(5, 7));
  return month >= 5 && month <= 9 ? 'ac' : 'heat';
}

// The current hour and the `count - 1` after it; null when no forecast
// has ever loaded.
export async function getWeather(count: number): Promise<{ hours: WeatherHour[]; updated_at: string } | null> {
  await refreshIfStale();
  if (!hours) return null;
  const key = currentHourKey();
  const from = hours.findIndex((h) => h.time >= key);
  if (from < 0) return null;
  return { hours: hours.slice(from, from + count), updated_at: new Date(fetchedAt).toISOString() };
}
