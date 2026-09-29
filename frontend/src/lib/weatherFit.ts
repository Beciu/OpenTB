import { useLayoutEffect, type RefObject } from 'react';
import { create } from 'zustand';
import { MAX_WEATHER_HOURS } from '../store';

// How many hours of weather fit in the map's top bar beside the
// wordmark, the search box and the favourites star. Measured on the map
// (useMeasureWeatherFit) and read by the strip, which shows no more than
// this, and by Settings, which says so when the chosen number is higher.
// Null until the map has been measured. Not persisted: it belongs to
// this screen, not to the device's settings.
export const useWeatherFit = create<{ fit: number | null }>(() => ({ fit: null }));

// The strip's geometry (WeatherStrip): each hour is a w-11 column, and
// the box adds px-1 either side plus its 1 px border.
const HOUR_PX = 44;
const STRIP_CHROME_PX = 10;
// The top bar's gap-2.
const GAP_PX = 8;
// The narrowest the search box may get on a phone, where it gives way
// to the weather: its magnifier and a sliver to tap.
const MIN_SEARCH_PX = 56;

// Watches the top bar and publishes how many hours fit. It expects the
// bar's children in order: wordmark, search box, then the group holding
// the star and the weather strip.
export function useMeasureWeatherFit(barRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measure = () => {
      const [wordmark, search, group] = Array.from(bar.children) as HTMLElement[];
      const star = group?.firstElementChild as HTMLElement | null;
      // While the search is open on a phone the wordmark and the group
      // step aside; what fits then says nothing about the closed bar.
      if (!wordmark || !search || !star || wordmark.offsetWidth === 0 || star.offsetWidth === 0) return;
      // A search box that grows (phones) only needs its minimum; a fixed
      // one (wider screens) keeps its width.
      const searchPx = getComputedStyle(search).flexGrow !== '0' ? MIN_SEARCH_PX : search.offsetWidth;
      const room = bar.clientWidth - wordmark.offsetWidth - searchPx - star.offsetWidth - 3 * GAP_PX - STRIP_CHROME_PX;
      const fit = Math.max(0, Math.min(MAX_WEATHER_HOURS, Math.floor(room / HOUR_PX)));
      if (useWeatherFit.getState().fit !== fit) useWeatherFit.setState({ fit });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    for (const child of Array.from(bar.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [barRef]);
}
