// Watches the Leaflet map container for size changes and calls
// `map.invalidateSize()` whenever it resizes. Leaflet caches container
// dimensions at init and doesn't observe DOM resizes itself, so layout
// shifts (viewport breakpoint crossings, side panels appearing /
// disappearing, parent flex changes) leave the map drawing with stale
// width/height — the visible symptom is gray space where the map
// should be after the page rearranges around it.
//
// Drop one inside any `<MapContainer>` to get auto-invalidation; it
// uses `useMap()` so it must live as a child of MapContainer.

import { useEffect } from 'react';
import { useMap } from 'react-leaflet';

export function MapAutoInvalidate() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      // animate=false → snap to the new size, no zoom animation.
      // The user's view center stays put.
      map.invalidateSize({ animate: false, pan: false });
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [map]);
  return null;
}
