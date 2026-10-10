import type L from 'leaflet';

// A tap on the map waits a moment before it acts (a tap on a stop, a
// vehicle or a mode badge opens it; a tap on the empty map closes the
// panel): a second tap in that time is a double tap, which zooms in
// instead, and a second touch that slides is a one-finger zoom
// (OneFingerZoom), which does neither.
export const DOUBLE_TAP_MS = 300;

let pending: { timer?: ReturnType<typeof setTimeout>; at: number; act: () => void; held: boolean } | null = null;

function later(act: () => void, ms = DOUBLE_TAP_MS) {
  if (pending) clearTimeout(pending.timer);
  pending = { at: Date.now(), act, held: false };
  pending.timer = setTimeout(() => { pending = null; act(); }, ms);
}

/** A tap on something on the map: act soon, or zoom in on a double tap. */
export function tapThenAct(map: L.Map, e: L.LeafletMouseEvent, act: () => void) {
  if (pending && (pending.held || Date.now() - pending.at < DOUBLE_TAP_MS)) {
    cancelTap();
    map.setZoomAround(e.containerPoint ?? map.latLngToContainerPoint(e.latlng), map.getZoom() + 1);
    return;
  }
  later(act);
}

/** A tap on the empty map: act soon unless cancelled (a double tap). */
export function delayTap(act: () => void) {
  later(act);
}

/** Cancels the waiting tap only if it's this act (a zoom started). */
export function cancelTapOf(act: () => void) {
  if (pending?.act === act) cancelTap();
}

export function cancelTap() {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

/** A second touch is down: the waiting tap waits for it to end. */
export function holdTap() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.held = true;
}

/** That touch ended without sliding: the waiting tap acts, unless the
 *  touch's own click (arriving right after) made it a double tap. */
export function releaseTap() {
  const p = pending;
  if (!p?.held) return;
  p.timer = setTimeout(() => { if (pending === p) { pending = null; p.act(); } }, 120);
}
