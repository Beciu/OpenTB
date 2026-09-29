import { useEffect, useState } from 'react';
import { fetchWeather } from '../api';
import { phoneOs } from '../lib/device';
import { useLang, useT, type Lang } from '../lib/i18n';
import type { WeatherHour } from '../types';

// The next hours of Bucharest weather (as many as Settings asks and the
// top bar has room for), floating on the map beside the favourites star. Open-Meteo via the backend (routes/weather.ts),
// so the browser never calls a third party. Nothing is drawn until a
// forecast arrives, and it steps aside again if the backend loses it.
// A tap hands over to the phone's own weather app (weatherAppLink).

const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;

// Where a tap goes. There is no web link for "the default weather app",
// so each platform gets its own way in:
//  - iOS: weather:// opens Apple Weather.
//  - Android: an intent for whichever app the phone has marked as its
//    weather app (CATEGORY_APP_WEATHER, Android 12+). Chrome opens the
//    search below instead when nothing answers to it.
//  - Anything else: that search in a new tab, which shows a forecast.
function weatherAppLink(lang: Lang): { href: string; newTab: boolean } {
  const search = `https://www.google.com/search?q=${encodeURIComponent(lang === 'ro' ? 'vremea București' : 'weather Bucharest')}`;
  switch (phoneOs()) {
    case 'ios':
      return { href: 'weather://', newTab: false };
    case 'android':
      return {
        href: 'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.APP_WEATHER;'
          + `S.browser_fallback_url=${encodeURIComponent(search)};end`,
        newTab: false,
      };
    default:
      return { href: search, newTab: true };
  }
}

type Sky = 'clear' | 'mostly-clear' | 'partly-cloudy' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'thunder';

// WMO weather interpretation codes, as Open-Meteo documents them.
function skyOf(code: number): Sky {
  if (code === 0) return 'clear';
  if (code === 1) return 'mostly-clear';
  if (code === 2) return 'partly-cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'thunder';
  return 'rain';
}

const SKY_LABEL: Record<Sky, string> = {
  clear: 'Clear sky',
  'mostly-clear': 'Mostly clear',
  'partly-cloudy': 'Partly cloudy',
  cloudy: 'Cloudy',
  fog: 'Fog',
  drizzle: 'Drizzle',
  rain: 'Rain',
  snow: 'Snow',
  thunder: 'Thunderstorm',
};

// `count` hours from the current one; nothing is drawn for 0.
export function WeatherStrip({ count, className = '' }: { count: number; className?: string }) {
  const t = useT();
  const lang = useLang();
  const [hours, setHours] = useState<WeatherHour[] | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = () => {
      fetchWeather(ctrl.signal)
        .then((r) => {
          setHours(r.hours.length > 0 ? r.hours : null);
          timer = setTimeout(load, REFRESH_MS);
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          timer = setTimeout(load, RETRY_MS);
        });
    };
    load();
    return () => { ctrl.abort(); if (timer) clearTimeout(timer); };
  }, []);

  if (!hours || count < 1) return null;
  const shown = hours.slice(0, count);
  const summary = shown
    .map((h) => `${h.time.slice(11, 16)} ${t(SKY_LABEL[skyOf(h.weather_code)])} ${Math.round(h.temp_c)}°C`)
    .join(', ');

  const link = weatherAppLink(lang);

  return (
    <a
      href={link.href}
      {...(link.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      aria-label={t('Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens your weather app', { summary })}
      title={t('Forecast by Open-Meteo · tap to open your weather app')}
      className={`
        pointer-events-auto
        flex items-stretch
        bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)]
        rounded-[var(--radius-xl)]
        shadow-[var(--shadow-pop)]
        px-1 py-1.5
        hover:bg-[color:var(--color-surface)]
        transition-colors
        ${className}
      `}
    >
      {shown.map((h, i) => {
        const sky = skyOf(h.weather_code);
        return (
          <div
            key={h.time}
            className={`
              w-11 flex flex-col items-center gap-0.5
              ${i > 0 ? 'border-l border-[color:var(--color-line-soft)]' : ''}
            `}
          >
            <span className="text-[11px] leading-none font-semibold tabular-nums text-[color:var(--color-text-3)]">
              {h.time.slice(11, 13)}
            </span>
            <SkyIcon sky={sky} day={h.is_day} />
            <span className="text-[13px] leading-none font-semibold tabular-nums text-[color:var(--color-text-1)]">
              {Math.round(h.temp_c)}°
            </span>
          </div>
        );
      })}
    </a>
  );
}

// Drawn on a 24-unit grid in the stroke style of the app's other icons.
// Sun and lightning in gold like live data, rain and snow in the AC blue.
const SUN = 'var(--color-gold)';
const CLOUD = 'var(--color-text-2)';
const WATER = 'var(--color-ac)';

const CLOUD_PATH = 'M7 18.5h10a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 7.7 10.1 4.2 4.2 0 0 0 7 18.5Z';
// The same cloud, lifted to leave room for what falls from it.
const RAIN_CLOUD_PATH = 'M7 15h10a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 7.7 6.6 4.2 4.2 0 0 0 7 15Z';

function SkyIcon({ sky, day }: { sky: Sky; day: boolean }) {
  return (
    <svg
      width="24" height="24" viewBox="0 0 24 24" fill="none"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden
      className="my-0.5"
    >
      {sky === 'clear' && (day ? <Sun cx={12} cy={12} r={4} /> : <Moon />)}
      {(sky === 'mostly-clear' || sky === 'partly-cloudy') && (
        <>
          {day ? <Sun cx={9} cy={9} r={3} /> : <Moon small />}
          <path
            d={sky === 'mostly-clear'
              ? 'M11 19h7a2.6 2.6 0 0 0 .3-5.18 3.7 3.7 0 0 0-7.1-.9A3.1 3.1 0 0 0 11 19Z'
              : 'M8 19.5h9a3.2 3.2 0 0 0 .35-6.38 4.5 4.5 0 0 0-8.7-1.2A3.8 3.8 0 0 0 8 19.5Z'}
            stroke={CLOUD}
            fill="var(--color-canvas-2)"
          />
        </>
      )}
      {sky === 'cloudy' && <path d={CLOUD_PATH} stroke={CLOUD} />}
      {sky === 'fog' && (
        <>
          <path d="M7 12.5h10a3.5 3.5 0 0 0 .4-6.98A5 5 0 0 0 7.7 4.1 4.2 4.2 0 0 0 7 12.5Z" stroke={CLOUD} />
          <path d="M4 16h14M7 19.5h13" stroke={CLOUD} />
        </>
      )}
      {(sky === 'drizzle' || sky === 'rain') && (
        <>
          <path d={RAIN_CLOUD_PATH} stroke={CLOUD} />
          <path d={sky === 'rain' ? 'M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5' : 'M9 18.5v.01M13 18.5v.01M17 18.5v.01M11 21v.01M15 21v.01'}
            stroke={WATER} strokeWidth={sky === 'rain' ? 1.8 : 2.4} />
        </>
      )}
      {sky === 'snow' && (
        <>
          <path d={RAIN_CLOUD_PATH} stroke={CLOUD} />
          <path d="M9 18.5v.01M13 18.5v.01M17 18.5v.01M11 21.5v.01M15 21.5v.01" stroke={WATER} strokeWidth="2.8" />
        </>
      )}
      {sky === 'thunder' && (
        <>
          <path d={RAIN_CLOUD_PATH} stroke={CLOUD} />
          <path d="M12.5 15.5l-2 3.5h3l-2 3.5" stroke={SUN} />
        </>
      )}
    </svg>
  );
}

function Sun({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return `M${cx + c * (r + 2.2)} ${cy + s * (r + 2.2)}L${cx + c * (r + 3.6)} ${cy + s * (r + 3.6)}`;
  }).join('');
  return (
    <>
      <circle cx={cx} cy={cy} r={r} stroke={SUN} />
      <path d={rays} stroke={SUN} />
    </>
  );
}

function Moon({ small = false }: { small?: boolean }) {
  return small
    ? <path d="M13.5 10.5A5 5 0 1 1 7.5 4.5a4 4 0 0 0 6 6Z" stroke={CLOUD} />
    : <path d="M19 14.5A7.5 7.5 0 1 1 9.5 5a6 6 0 0 0 9.5 9.5Z" stroke={CLOUD} />;
}
