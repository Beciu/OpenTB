import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import type { Map as LeafletMap } from 'leaflet';

// Leaflet ignores a new zoom (wheel tick, pinch, double tap) while the
// previous zoom animation is still running, so zooming fast lost every
// other step and a quick second pinch did nothing. Here a new zoom first
// finishes the running animation on the spot, then starts its own: the map
// follows the fingers or the wheel as fast as they go. Tiles still load
// in their own time; until they arrive the scaled previous ones show.

type Internals = LeafletMap & {
  _animatingZoom?: boolean;
  _onZoomTransitionEnd(): void;
  _tryAnimatedZoom(...args: unknown[]): boolean;
  touchZoom: LeafletMap['touchZoom'] & { _onTouchStart(e: TouchEvent): void };
};

export function FastZoom() {
  const map = useMap() as Internals;
  useEffect(() => {
    const finish = () => { if (map._animatingZoom) map._onZoomTransitionEnd(); };

    const tryZoom = map._tryAnimatedZoom;
    map._tryAnimatedZoom = function (this: Internals, ...args: unknown[]) {
      finish();
      return tryZoom.apply(this, args);
    };

    // The pinch handler is bound when it's enabled: re-enable it so the
    // patched one is used.
    const touch = map.touchZoom;
    const touchStart = touch._onTouchStart;
    const wasOn = touch.enabled();
    if (wasOn) touch.disable();
    touch._onTouchStart = function (this: unknown, e: TouchEvent) {
      if (e.touches?.length === 2) finish();
      touchStart.call(this, e);
    };
    if (wasOn) touch.enable();

    return () => {
      map._tryAnimatedZoom = tryZoom;
      const on = touch.enabled();
      if (on) touch.disable();
      touch._onTouchStart = touchStart;
      if (on) touch.enable();
    };
  }, [map]);
  return null;
}
