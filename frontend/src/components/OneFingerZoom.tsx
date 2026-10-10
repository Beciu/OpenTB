import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { DOUBLE_TAP_MS, cancelTap, holdTap, releaseTap } from '../lib/mapTap';

// One-finger zoom, as in Google Maps: tap, then touch again and, without
// lifting the finger, slide down to zoom in or up to zoom out, around the
// spot touched. A second touch that doesn't slide stays a double tap.
// The map moves the way a pinch moves it (Leaflet's TouchZoom).

type Internals = L.Map & {
  _stop(): void;
  _moveStart(zoomChanged: boolean, noMoveStart: boolean): void;
  _move(center: L.LatLng, zoom: number, data?: object, supressEvent?: boolean): void;
  _animateZoom(center: L.LatLng, zoom: number, startAnim: boolean, noUpdate?: unknown): void;
  _limitZoom(zoom: number): number;
};

// How far the finger slides for one zoom level.
const PX_PER_ZOOM = 120;
// How far it slides before it counts as a slide, not a second tap.
const SLIDE_PX = 8;
// A tap: lifted soon, without moving.
const TAP_MS = 300;
const TAP_PX = 12;
// The second touch is near the first.
const NEAR_PX = 48;

export function OneFingerZoom() {
  const map = useMap() as Internals;
  useEffect(() => {
    const box = map.getContainer();
    let down: { t: number; x: number; y: number } | null = null;
    let lastTap: { t: number; x: number; y: number } | null = null;
    let armed: { x: number; y: number } | null = null;
    let zoom: {
      startZoom: number; anchor: L.Point; anchorLatLng: L.LatLng; zoom: number; center: L.LatLng;
    } | null = null;
    let frame = 0;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) { armed = null; down = null; return; }
      const t = e.touches[0];
      down = { t: Date.now(), x: t.clientX, y: t.clientY };
      if (lastTap && down.t - lastTap.t < DOUBLE_TAP_MS
        && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < NEAR_PX) {
        armed = { x: t.clientX, y: t.clientY };
        // The first tap's action waits until this touch is a tap or a slide.
        holdTap();
        // Leaflet doesn't start dragging the map with this touch.
        e.stopPropagation();
      } else {
        armed = null;
      }
    };

    const onMove = (e: TouchEvent) => {
      if (!armed) return;
      if (e.touches.length !== 1) { armed = null; return; }
      const t = e.touches[0];
      const dy = t.clientY - armed.y;
      if (!zoom) {
        if (Math.abs(dy) < SLIDE_PX) return;
        // It's a slide: no tap (opening a stop, closing a panel) follows.
        cancelTap();
        map._stop();
        const anchor = map.mouseEventToContainerPoint({ clientX: armed.x, clientY: armed.y } as MouseEvent);
        const startZoom = map.getZoom();
        zoom = { startZoom, anchor, anchorLatLng: map.containerPointToLatLng(anchor), zoom: startZoom, center: map.getCenter() };
        map._moveStart(true, false);
      }
      e.preventDefault();
      e.stopPropagation();
      const z = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), zoom.startZoom + dy / PX_PER_ZOOM));
      const offset = zoom.anchor.subtract(map.getSize().divideBy(2));
      zoom.zoom = z;
      zoom.center = map.unproject(map.project(zoom.anchorLatLng, z).subtract(offset), z);
      L.Util.cancelAnimFrame(frame);
      const { center } = zoom;
      frame = L.Util.requestAnimFrame(() => map._move(center, z, { pinch: true, round: false }), undefined, true);
    };

    const onEnd = (e: TouchEvent) => {
      if (zoom) {
        e.stopPropagation();
        L.Util.cancelAnimFrame(frame);
        map._animateZoom(zoom.center, map._limitZoom(zoom.zoom), true, map.options.zoomSnap);
        zoom = null;
        armed = null;
        lastTap = null;
        down = null;
        return;
      }
      if (e.touches.length === 0 && down) {
        const t = e.changedTouches[0];
        const tap = Date.now() - down.t < TAP_MS && Math.hypot(t.clientX - down.x, t.clientY - down.y) < TAP_PX;
        // A second tap ends the pair; a lone tap may start one.
        lastTap = tap && !armed ? { t: Date.now(), x: t.clientX, y: t.clientY } : null;
      }
      if (armed) releaseTap();
      armed = null;
      down = null;
    };

    // Capture: seen before Leaflet's own handlers on the map's panes.
    const opts = { capture: true, passive: false } as const;
    box.addEventListener('touchstart', onStart, opts);
    box.addEventListener('touchmove', onMove, opts);
    box.addEventListener('touchend', onEnd, opts);
    box.addEventListener('touchcancel', onEnd, opts);
    return () => {
      L.Util.cancelAnimFrame(frame);
      box.removeEventListener('touchstart', onStart, opts);
      box.removeEventListener('touchmove', onMove, opts);
      box.removeEventListener('touchend', onEnd, opts);
      box.removeEventListener('touchcancel', onEnd, opts);
    };
  }, [map]);
  return null;
}
