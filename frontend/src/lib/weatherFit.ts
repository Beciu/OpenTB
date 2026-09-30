import { useLayoutEffect, type RefObject } from 'react';
import { create } from 'zustand';
import { MAX_WEATHER_HOURS, useSettings } from '../store';

// How the map's top bar shares its width between the wordmark, the stop
// search, the favourites star and the weather strip. Worked out on the
// map (useMeasureTopBar) and read by the search, the strip and Settings.
//  - searchCompact: the full search bar doesn't fit beside the weather at
//    its usual three hours, so it shrinks to a round button like the star
//    and opens to full width when tapped.
//  - fit: how many hours of weather are in view at once; more than that
//    and the strip scrolls sideways with a slider under it. Null until
//    the map has been measured. Not persisted: it belongs to this screen.
export const useWeatherFit = create<{ fit: number | null; searchCompact: boolean }>(() => ({
  fit: null,
  searchCompact: false,
}));

// The strip's geometry (WeatherStrip): each hour is a w-11 column, and
// the box adds px-1 either side plus its 1 px border.
export const HOUR_PX = 44;
const STRIP_CHROME_PX = 10;
// The top bar's gap-2, also between the star and the strip.
const GAP_PX = 8;
// The search bar at full size: md:w-[360px] on wider screens; on phones,
// where it stretches, the narrowest that still reads "Search for a stop".
const SEARCH_WIDE_PX = 360;
const SEARCH_MIN_PX = 170;
// The round search button, as big as the star.
const SEARCH_BUTTON_PX = 40;
// Hours of weather the full search bar has to leave room for.
const WEATHER_USUAL_HOURS = 3;

const stripPx = (hours: number) => (hours > 0 ? GAP_PX + STRIP_CHROME_PX + hours * HOUR_PX : 0);

// Watches the top bar and publishes the split. It expects the bar's
// children in order: wordmark, search, then the group holding the star
// and the weather strip.
export function useMeasureTopBar(barRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      const [wordmark, , group] = Array.from(bar.children) as HTMLElement[];
      const star = group?.firstElementChild as HTMLElement | null;
      // While the search is open on a phone the wordmark and the group
      // step aside; what fits then says nothing about the closed bar.
      if (!wordmark || !star || wordmark.offsetWidth === 0 || star.offsetWidth === 0) return;
      const hours = useSettings.getState().weatherHours;
      const wide = window.matchMedia('(min-width: 48rem)').matches;
      // Room for the search and the strip, around the wordmark and star.
      const room = bar.clientWidth - wordmark.offsetWidth - star.offsetWidth - 2 * GAP_PX;
      const searchFull = wide ? SEARCH_WIDE_PX : SEARCH_MIN_PX;
      const searchCompact = room - stripPx(Math.min(hours, WEATHER_USUAL_HOURS)) < searchFull;
      const searchPx = searchCompact ? SEARCH_BUTTON_PX : searchFull;
      const fit = Math.max(0, Math.min(MAX_WEATHER_HOURS,
        Math.floor((room - searchPx - GAP_PX - STRIP_CHROME_PX) / HOUR_PX)));
      const now = useWeatherFit.getState();
      if (now.fit !== fit || now.searchCompact !== searchCompact) useWeatherFit.setState({ fit, searchCompact });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    for (const child of Array.from(bar.children)) ro.observe(child);
    // A different number of hours changes whether the search fits.
    const unsubscribe = useSettings.subscribe((s, prev) => { if (s.weatherHours !== prev.weatherHours) measure(); });
    return () => { ro.disconnect(); unsubscribe(); };
  }, [barRef]);
}
