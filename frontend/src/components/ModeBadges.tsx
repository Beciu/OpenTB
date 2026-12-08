import { useEffect, useRef, type MutableRefObject } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { Stop } from '../types';
import { BIG_HIT_SCALE, bigHitsAt, isMetroLine, type StopMode } from './mapConfig';
import { modeIconSvg } from './modeIcons';
import { tapThenAct } from '../lib/mapTap';
import {
  METRO_RADIUS, METRO_SELECTED_RADIUS, SELECTED_RADIUS, STOP_RADIUS,
  badgeModes, isMapPlace, modeColor, segments, stopScale,
} from './stopMarkers';
import type { DrawnPlaces } from './MapView';

// Mode badges for stops served by more than one mode, and for metro
// stations on more than one line: there each badge is a metro train on
// its line's colour (M1 yellow, M3 red...), and picking one narrows the
// arrivals to that line. The station's sign itself is left as it is.
//
// Idle: once the map has sat still for IDLE_MS, each stop in view that
// is drawn on its own sends out a badge per mode, whatever the filter:
// every stop from MIN_ZOOM on, and further out the ones the grouping
// leaves alone (most metro stations under the Metro filter) as long as
// their badges clear the green bubbles and the other places drawn. Each
// badge is the vehicle's icon on an opaque disc in that mode's colour,
// gliding out of its share of the stop's outline to four times the
// dot's size. Any pan, tap, scroll or key press pulls them back in, much
// faster than they came out, so they keep up with a moving map; a zoom
// takes them away at once.
//
// Pinned: the selected stop keeps its badges out whatever the map does
// (tapping a stop whose badges are out keeps them out rather than pulling
// them in and sending them out again). Tapping a badge picks that stop
// and mode (onPickMode); the picked badge grows with a halo in its colour
// and the others shrink back a little. While any stop is selected no
// other stop's badges come out; they resume once it is closed.

const IDLE_MS = 1500;
// Clustering stops at this zoom (MapView's CLUSTER_OFF_ZOOM).
const MIN_ZOOM = 16;
// Four times the dot's 12 px diameter.
// The badges' own size; it no longer follows STOP_RADIUS, which doubled.
const BADGE = 48;
const GAP = 4;
// Badges of neighbouring stops mustn't pile up: a stop whose badges
// would overlap ones already out keeps them in. Pinned badges and stops
// nearest the middle of the view go first.
const CLEARANCE = 4;
// Below MIN_ZOOM badges also keep this far from the green bubbles (their
// 21 px radius) and the other lone places (dot or metro sign, up to 12).
const BUBBLE_RADIUS = 21;
const PLACE_RADIUS = 12;
const OBSTACLE_CLEARANCE = 4;
// A picked badge grows (styles.css .is-active), so keep more room.
const PINNED_CLEARANCE = 14;
const STAGGER_MS = 70;
// Match the transitions in styles.css.
const GLIDE_MS = 320;
const RETRACT_MS = 140;
// A press this close to a stop's dot or sign is a tap on it.
const TAP_SLOP = 6;
const PANE = 'opentbModeBadges';

type Props = {
  stops: Stop[];
  selectedId: string | null;
  selectedMode: StopMode | null;
  onPickMode: (stop: Stop, mode: StopMode) => void;
  // What the places layer drew below MIN_ZOOM (MapView's DrawnPlaces).
  drawn?: MutableRefObject<DrawnPlaces>;
};

type BadgeSet = { stop: Stop; modes: StopMode[]; markers: L.Marker[] };

const isMetro = (s: Stop) => !!s.classes?.includes('metro');

// Badges are full size (BADGE) from FULL_SIZE_ZOOM in, three steps short
// of the map's closest zoom, and never grow past it; further out they
// shrink with the map, so they don't cover the streets around the stop.
const FULL_SIZE_ZOOM = 16;
export function badgeScale(zoom: number): number {
  const z = Math.round(zoom);
  return z >= FULL_SIZE_ZOOM ? 1 : z === FULL_SIZE_ZOOM - 1 ? 0.75 : 0.6;
}

export function ModeBadges({ stops, selectedId, selectedMode, onPickMode, drawn }: Props) {
  const map = useMap();
  // Handlers set up once read the latest props from here.
  const live = useRef({ stops, selectedId, selectedMode, onPickMode, drawn });
  live.current = { stops, selectedId, selectedMode, onPickMode, drawn };
  const syncRef = useRef<() => void>(() => {});
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    // Below vehicle markers (600) so an arriving vehicle stays on top.
    const pane = map.getPane(PANE) ?? map.createPane(PANE);
    pane.style.zIndex = '590';

    let idle: BadgeSet[] = [];
    let pinned: BadgeSet | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const eligible = (s: Stop) => isMapPlace(s) && badgeModes(s).length > 1;

    // The radius of what the badges come out of: the dot, or the
    // bigger metro sign.
    const dotOf = (s: Stop) => {
      const sel = s.stop_id === live.current.selectedId;
      if (isMetro(s)) return sel ? METRO_SELECTED_RADIUS : METRO_RADIUS;
      return (sel ? SELECTED_RADIUS : STOP_RADIUS) * stopScale(map.getZoom());
    };

    // Where each badge sits.
    const spots = (stop: Stop, n: number) => {
      const dot = dotOf(stop);
      // Four badges need a little more room to sit side by side.
      const reach = dot + GAP + BADGE / 2 + (n > 3 ? 6 : 0);
      // Positions as before 0.4.5 (the user's call): out of the stop's
      // middle, round it; only their size follows the zoom (badgeScale).
      return segments(n).map((p) => ({ dx: Math.cos(p.centre) * reach, dy: Math.sin(p.centre) * reach, sx: 0, sy: 0 }));
    };
    const place = (disc: HTMLElement, at: { dx: number; dy: number; sx: number; sy: number }) => {
      disc.style.setProperty('--dx', `${at.dx.toFixed(1)}px`);
      disc.style.setProperty('--dy', `${at.dy.toFixed(1)}px`);
      disc.style.setProperty('--sx', `${at.sx.toFixed(1)}px`);
      disc.style.setProperty('--sy', `${at.sy.toFixed(1)}px`);
      disc.style.setProperty('--s', String(badgeScale(map.getZoom())));
    };

    const discOf = (m: L.Marker) => m.getElement()?.firstElementChild as HTMLElement | null | undefined;

    // Stop ids come from upstream data and go into HTML (L.divIcon).
    const attr = (v: string) => v.replace(/[&"<>]/g, (ch) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[ch]!);

    const build = (stop: Stop): BadgeSet => {
      const modes = badgeModes(stop);
      const at = spots(stop, modes.length);
      const markers = modes.map((mode, i) => {
        const color = modeColor(stop, mode);
        const icon = L.divIcon({
          className: 'opentb-mode-badge',
          iconSize: [0, 0],
          html: `<div class="opentb-mode-badge-disc" data-stop="${attr(stop.stop_id)}" data-mode="${mode}" style="background:${color};--mode:${color};`
            + `transition-delay:${i * STAGGER_MS}ms">`
            + `${modeIconSvg(isMetroLine(mode) ? 'metro' : mode, color, Math.round(BADGE * 0.64))}</div>`,
        });
        const marker = L.marker([stop.stop_lat, stop.stop_lon], {
          icon, pane: PANE, keyboard: false, bubblingMouseEvents: false,
        });
        marker.on('add', () => { const d = discOf(marker); if (d) place(d, at[i]); });
        marker.on('click', (e) => tapThenAct(map, e, () => live.current.onPickMode(stop, mode)));
        return marker.addTo(map);
      });
      // Two frames so the start position is painted before the glide;
      // then drop the stagger so later changes (the pick) are immediate.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        for (const m of markers) m.getElement()?.classList.add('is-out');
      }));
      setTimeout(() => {
        for (const m of markers) { const d = discOf(m); if (d) d.style.transitionDelay = '0ms'; }
      }, GLIDE_MS + STAGGER_MS * modes.length);
      return { stop, modes, markers };
    };

    const retract = (set: BadgeSet, animate: boolean) => {
      if (!animate) { set.markers.forEach((m) => m.remove()); return; }
      for (const m of set.markers) {
        const el = m.getElement();
        el?.classList.add('is-back');
        el?.classList.remove('is-out');
      }
      setTimeout(() => set.markers.forEach((m) => m.remove()), RETRACT_MS);
    };

    const hideIdle = (animate: boolean, keep?: BadgeSet) => {
      for (const set of idle) if (set !== keep) retract(set, animate);
      idle = keep ? [keep] : [];
    };

    const show = () => {
      timer = null;
      if (live.current.selectedId) return;
      // Rounded like the cluster layer rounds it (15.5 clusters as 16).
      const near = Math.round(map.getZoom()) >= MIN_ZOOM;
      const drawnNow = live.current.drawn?.current;
      if (!near && !drawnNow) return;
      // Further out: only lone stops, and badges clear of what is drawn.
      const obstacles: Array<{ x: number; y: number; r: number; key?: string }> = [];
      if (!near && drawnNow) {
        for (const [lat, lon] of drawnNow.bubbles()) {
          const p = map.latLngToContainerPoint([lat, lon]);
          obstacles.push({ x: p.x, y: p.y, r: BUBBLE_RADIUS });
        }
        for (const [key, [lat, lon]] of drawnNow.lone) {
          const p = map.latLngToContainerPoint([lat, lon]);
          obstacles.push({ x: p.x, y: p.y, r: PLACE_RADIUS, key });
        }
      }
      // Close in, every stop is drawn: badges keep clear of the other
      // stops, so none hides under a badge where it can't be tapped.
      if (near) {
        const area = map.getBounds().pad(0.1);
        for (const s of live.current.stops) {
          if (!isMapPlace(s) || !area.contains([s.stop_lat, s.stop_lon])) continue;
          const p = map.latLngToContainerPoint([s.stop_lat, s.stop_lon]);
          obstacles.push({ x: p.x, y: p.y, r: dotOf(s), key: `s:${s.stop_id}` });
        }
      }
      const drawnAlone = (s: Stop) => near || !!drawnNow?.lone.has(`s:${s.stop_id}`);
      const badge = BADGE * badgeScale(map.getZoom());
      const clear = (s: Stop, p: { x: number; y: number }) => obstacles.every((o) =>
        o.key === `s:${s.stop_id}` || Math.hypot(p.x - o.x, p.y - o.y) >= badge / 2 + o.r + OBSTACLE_CLEARANCE);
      const view = map.getBounds().pad(0.05);
      const size = map.getSize();
      const mid = { x: size.x / 2, y: size.y / 2 };
      const placed: Array<{ x: number; y: number; room: number }> = [];
      const addSpots = (stop: Stop, n: number, room: number) => {
        const c = map.latLngToContainerPoint([stop.stop_lat, stop.stop_lon]);
        return spots(stop, n).map((d) => ({ x: c.x + d.dx, y: c.y + d.dy, room }));
      };
      if (pinned) placed.push(...addSpots(pinned.stop, pinned.modes.length, PINNED_CLEARANCE));
      const shown = new Set([pinned?.stop.stop_id, ...idle.map((b) => b.stop.stop_id)]);
      for (const b of idle) placed.push(...addSpots(b.stop, b.modes.length, CLEARANCE));

      const inView = live.current.stops
        .filter((s) => eligible(s) && drawnAlone(s) && !shown.has(s.stop_id) && view.contains([s.stop_lat, s.stop_lon]))
        .map((s) => ({ s, at: map.latLngToContainerPoint([s.stop_lat, s.stop_lon]) }))
        .sort((a, b) => Math.hypot(a.at.x - mid.x, a.at.y - mid.y) - Math.hypot(b.at.x - mid.x, b.at.y - mid.y));
      for (const { s } of inView) {
        const mine = addSpots(s, badgeModes(s).length, CLEARANCE);
        const fits = mine.every((p) => clear(s, p)
          && placed.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= badge + Math.max(p.room, q.room)));
        if (!fits) continue;
        placed.push(...mine);
        idle.push(build(s));
      }
    };

    const wait = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(show, IDLE_MS);
    };

    // The selected stop's badges: take over its idle ones if they're out
    // (so they stay put), otherwise send them out; move them clear of the
    // bigger selected dot; mark the picked mode.
    let hadSelection = false;
    const sync = () => {
      const { selectedId: id, selectedMode: mode, stops: all } = live.current;
      const stop = id ? all.find((s) => s.stop_id === id && eligible(s)) : undefined;
      if (pinned && pinned.stop.stop_id !== stop?.stop_id) { retract(pinned, true); pinned = null; }
      if (stop && !pinned) {
        const i = idle.findIndex((b) => b.stop.stop_id === stop.stop_id);
        pinned = i >= 0 ? idle.splice(i, 1)[0] : build(stop);
      }
      // Any stop selected: only its own badges stay; the rest go in.
      if (id) hideIdle(true);
      // Closed: the idle badges may come out again once the map is still.
      else if (hadSelection) wait();
      hadSelection = id != null;
      if (!pinned) return;
      const at = spots(pinned.stop, pinned.modes.length);
      pinned.markers.forEach((m, i) => {
        const disc = discOf(m);
        if (disc) place(disc, at[i]);
        const el = m.getElement();
        el?.classList.toggle('is-active', mode === pinned!.modes[i]);
        el?.classList.toggle('is-dim', mode != null && mode !== pinned!.modes[i]);
      });
    };
    syncRef.current = sync;

    const box = map.getContainer();
    const onPointerDown = (e: PointerEvent) => {
      // A press on a badge is a pick (handled by its click).
      if ((e.target as Element | null)?.closest?.('.opentb-mode-badge')) { wait(); return; }
      // A press on a stop whose badges are out keeps them out: if it
      // turns into a tap, that stop gets selected and they stay pinned.
      const p = map.mouseEventToContainerPoint(e as unknown as MouseEvent);
      const keep = idle.find((b) => {
        const c = map.latLngToContainerPoint([b.stop.stop_lat, b.stop.stop_lon]);
        return Math.hypot(c.x - p.x, c.y - p.y) <= dotOf(b.stop) * (bigHitsAt(map.getZoom()) ? BIG_HIT_SCALE : 1) + TAP_SLOP;
      });
      hideIdle(true, keep);
      wait();
    };
    const onInput = () => { hideIdle(true); wait(); };
    // A zoom animation rescales the map under idle badges, which would
    // lag behind it: take them away at once. Pinned ones are markers and
    // follow the zoom.
    const onZoomStart = () => { if (timer) clearTimeout(timer); hideIdle(false); };
    // The pinned badges take the new zoom's size and reach.
    const onZoomEnd = () => sync();
    const onMoveStart = () => { if (timer) clearTimeout(timer); hideIdle(true); };

    map.on('zoomstart', onZoomStart);
    map.on('zoomend', onZoomEnd);
    map.on('movestart', onMoveStart);
    map.on('moveend', wait);
    box.addEventListener('pointerdown', onPointerDown);
    box.addEventListener('wheel', onInput, { passive: true });
    box.addEventListener('keydown', onInput);
    // A filter change swaps the stops: the idle badges go in and come out
    // again for the new set once the map is still.
    refreshRef.current = () => { hideIdle(true); wait(); };
    sync();
    wait();

    return () => {
      if (timer) clearTimeout(timer);
      hideIdle(false);
      if (pinned) retract(pinned, false);
      syncRef.current = () => {};
      refreshRef.current = () => {};
      map.off('zoomstart', onZoomStart);
      map.off('zoomend', onZoomEnd);
      map.off('movestart', onMoveStart);
      map.off('moveend', wait);
      box.removeEventListener('pointerdown', onPointerDown);
      box.removeEventListener('wheel', onInput);
      box.removeEventListener('keydown', onInput);
    };
  }, [map]);

  useEffect(() => { syncRef.current(); }, [selectedId, selectedMode, stops]);
  useEffect(() => { refreshRef.current(); }, [stops]);

  return null;
}
