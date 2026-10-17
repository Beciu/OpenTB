import { useEffect, useRef, useState } from 'react';
import { HOUR_PX } from '../lib/weatherFit';
import { fetchWeather } from '../api';
import { phoneMaker, phoneOs, type PhoneMaker } from '../lib/device';
import { isAndroidApp } from '../lib/androidApp';
import { useLang, useT, type Lang } from '../lib/i18n';
import type { WeatherHour } from '../types';

// The next hours of Bucharest weather (as many as Settings asks),
// floating on the map beside the favourites star, scrolling sideways when
// the top bar has no room for them all. Open-Meteo via the backend
// (routes/weather.ts), so the browser never calls a third party. Nothing is drawn until a
// forecast arrives, and it steps aside again if the backend loses it.
// A tap hands over to the phone's own weather app (weatherAppLink).

const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;

// Where a tap goes. There is no web link for "the default weather app",
// so each platform gets its own way in:
//  - iOS: weather:// opens Apple Weather.
//  - The Android app: an intent for the phone's weather app, which the
//    app looks up itself (WeatherApp.java), since most phones
//    mark none as CATEGORY_APP_WEATHER.
//  - Android browsers: the maker's weather app, through the one link it
//    takes from a browser (WEB_LINKS). Browsers only open apps that take
//    web links, one app per tap (a second try, even from the fallback
//    page, is refused), so the maker is guessed (phoneMaker), Samsung when
//    the browser hides it. No package is named, so a phone without that
//    app goes straight to the search below instead of an app store.
//  - Anything else: that search in a new tab, which shows a forecast.
//
// The top Android makers in Romania (StatCounter, Oct 2025–Sep 2026):
// Samsung, Xiaomi, Motorola, Huawei, Honor, Oppo, Google, OnePlus, Realme,
// Nokia. Of their weather apps only these take a web link (read from each
// app's manifest and code, Oct 2026); Moto Widget, ColorOS Weather (Oppo,
// Realme), OnePlus Weather, Pixel Weather and Nothing Weather take none,
// and Honor Weather couldn't be checked.
const WEB_LINKS: Record<PhoneMaker, { path: string; scheme: string }> = {
  // Samsung Weather 1.7.30.50: the forecast, or its city search with no city yet.
  samsung: { path: 'detail', scheme: 'samsungweather' },
  // Weather by Xiaomi 17.1.0.26: the main screen.
  xiaomi: { path: 'weather2.miui.com/main', scheme: 'weather' },
  // HUAWEI Weather 11.0.3: no route given, so the main screen.
  huawei: { path: 'www.huawei.com/totemweather', scheme: 'hww' },
};

type WeatherLink = { href: string; newTab: boolean; app: boolean };

function weatherAppLink(lang: Lang, maker: PhoneMaker | null): WeatherLink {
  const search = `https://www.google.com/search?q=${encodeURIComponent(lang === 'ro' ? 'vremea București' : 'weather Bucharest')}`;
  const fallback = `S.browser_fallback_url=${encodeURIComponent(search)};end`;
  if (isAndroidApp()) {
    return {
      href: `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.APP_WEATHER;${fallback}`,
      newTab: false,
      app: true,
    };
  }
  switch (phoneOs()) {
    case 'ios':
      return { href: 'weather://', newTab: false, app: true };
    case 'android': {
      const web = WEB_LINKS[maker ?? 'samsung'];
      return { href: `intent://${web.path}#Intent;scheme=${web.scheme};${fallback}`, newTab: false, app: true };
    }
    default:
      return { href: search, newTab: true, app: false };
  }
}

// The phone's maker, asked once (the model needs a promise).
let makerAsked: Promise<PhoneMaker | null> | null = null;

function useWeatherLink(lang: Lang): WeatherLink {
  const [maker, setMaker] = useState<PhoneMaker | null>(null);
  useEffect(() => {
    if (phoneOs() !== 'android' || isAndroidApp()) return;
    let live = true;
    makerAsked ??= phoneMaker();
    void makerAsked.then((m) => { if (live) setMaker(m); });
    return () => { live = false; };
  }, []);
  return weatherAppLink(lang, maker);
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

// `count` hours from the current one, `visible` of them in view at once;
// when that is fewer, the hours scroll sideways (touch, trackpad or the
// mouse wheel) and a slider under them shows where you are and drags
// through them. Nothing is drawn for 0 of either.
export function WeatherStrip({ count, visible, className = '' }: { count: number; visible: number; className?: string }) {
  const t = useT();
  const lang = useLang();
  const link = useWeatherLink(lang);
  const [hours, setHours] = useState<WeatherHour[] | null>(null);
  const scrollerRef = useRef<HTMLAnchorElement>(null);
  // Scroll position as a share of the way (0..1), for the slider.
  const [at, setAt] = useState(0);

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

  const shown = hours ? hours.slice(0, count) : [];
  const inView = Math.min(visible, shown.length);
  const scrolls = inView > 0 && shown.length > inView;

  // A mouse wheel turned over the hours scrolls them sideways (the page
  // itself doesn't scroll). Not passive, so it can stop the page.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !scrolls) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollBy({ left: e.deltaY > 0 ? HOUR_PX : -HOUR_PX, behavior: 'smooth' });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scrolls]);

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setAt(max > 0 ? el.scrollLeft / max : 0);
  };

  // Dragging (or tapping) the slider's track moves through the hours.
  const onSlider = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    const track = e.currentTarget;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const thumb = inView / shown.length;
    const go = (clientX: number) => {
      const r = track.getBoundingClientRect();
      // Centre the thumb under the finger.
      const k = Math.min(1, Math.max(0, ((clientX - r.left) / r.width - thumb / 2) / (1 - thumb)));
      el.scrollLeft = k * (el.scrollWidth - el.clientWidth);
    };
    track.setPointerCapture(e.pointerId);
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => {
      track.removeEventListener('pointermove', move);
      track.removeEventListener('pointerup', up);
      track.removeEventListener('pointercancel', up);
    };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
    track.addEventListener('pointercancel', up);
  };

  if (!hours || count < 1 || inView < 1) return null;
  const summary = shown
    .map((h) => `${h.time.slice(11, 16)} ${t(SKY_LABEL[skyOf(h.weather_code)])} ${Math.round(h.temp_c)}°C`)
    .join(', ');

  const thumbShare = inView / shown.length;

  return (
    <div
      className={`
        pointer-events-auto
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
      <a
        ref={scrollerRef}
        href={link.href}
        {...(link.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        aria-label={link.app
          ? t('Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens your weather app', { summary })
          : t('Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens a forecast page', { summary })}
        title={link.app ? t('Forecast by Open-Meteo · tap to open your weather app') : t('Forecast by Open-Meteo · tap for a forecast page')}
        onScroll={scrolls ? onScroll : undefined}
        style={{ width: inView * HOUR_PX }}
        className={`
          flex items-stretch
          ${scrolls ? 'overflow-x-auto snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}
        `}
      >
        {shown.map((h, i) => {
          const sky = skyOf(h.weather_code);
          return (
            <div
              key={h.time}
              className={`
                w-11 shrink-0 snap-start flex flex-col items-center gap-0.5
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
      {scrolls && (
        <div
          role="scrollbar"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(at * 100)}
          aria-label={t('Scroll through the weather hours')}
          onPointerDown={onSlider}
          // Tall enough to catch a finger; the visible track is thin.
          className="mt-1 mx-1 h-3 flex items-center cursor-pointer touch-none"
        >
          <div className="relative w-full h-1 rounded-full bg-[color:var(--color-line)]">
            <div
              className="absolute top-0 h-1 rounded-full bg-[color:var(--color-text-2)]"
              style={{ width: `${thumbShare * 100}%`, left: `${at * (1 - thumbShare) * 100}%` }}
            />
          </div>
        </div>
      )}
    </div>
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
