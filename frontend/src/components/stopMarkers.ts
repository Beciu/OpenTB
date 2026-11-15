import L from 'leaflet';
import type { Stop, TicketOffice } from '../types';
import {
  BIG_HIT_SCALE, bigHitsAt,
  METRO_LINE_COLOR, MODE_COLOR, PLACE_COLOR, REGIONAL_BUS_COLOR, STAR_GOLD, STAR_PATH, SURFACE_MODES,
  isMetroLine, metroLineColors, metroSignLines, type StopMode, type SurfaceMode,
} from './mapConfig';
import { SYMBOLS } from '../lib/materialSymbols';

// Places on the catalog map, all drawn on one canvas:
//
// - surface stops: a white dot ringed in the colour of what serves it
//   (tram red, trolleybus green, bus blue, regional bus purple). With
//   several modes the ring is split into one arc per mode, with a short
//   dark cut across the ring between arcs. Selected, the shares fill the
//   dot like a pie. Dots shrink as the map zooms out (stopScale).
// - metro stations: the "M" of the signs at station entrances on white
//   in a double-ruled square, letter and rules in the line's colour (M1
//   yellow, M2 blue, M3 red, M4 green, M5 orange). A station on several
//   lines is split into upright bands, one per line, left to right.
// - ticket offices and machines: the Material Symbols ticket
//   (confirmation_number), in STB green for offices and red for
//   machines (the colours STB's own map of sales points uses), with no
//   circle around it.
// - favourite stops: the gold star of the favourites button, whatever
//   serves them, and at every zoom (MapView keeps them out of the bubbles).

// A stop's size at the closest zooms; further out it shrinks with the map
// (stopScale), down to 0.4.8's size, so stops don't cover the streets.
export const STOP_RADIUS = 9;
export const SELECTED_RADIUS = 15;
// Half the sign's width, give or take: its hit area and redraw box.
export const METRO_RADIUS = 12;
export const METRO_SELECTED_RADIUS = 17;
const ICON_RADIUS = 10;
const ICON_SELECTED_RADIUS = 13;
const RING = 3.5;
const PAPER = '#ECEEF2';

/** Stop dots: full size from zoom 17 in, smaller one zoom step out, smallest (radius 7) from 15 out. */
export function stopScale(zoom: number): number {
  const z = Math.round(zoom);
  return z >= 17 ? 1 : z === 16 ? 8 / 9 : 7 / 9;
}
// The cuts inside a split dot.
const CUT = '#3A4250';

// Only top-level stops and stations are drawn; entrances, platforms and
// boarding areas live under them.
export function isMapPlace(s: Stop): boolean {
  if (!Number.isFinite(s.stop_lat) || !Number.isFinite(s.stop_lon)) return false;
  const lt = s.location_type ?? '';
  if (lt !== '' && lt !== '0' && lt !== '1') return false;
  return !s.parent_station;
}

export function stopModes(s: Stop): SurfaceMode[] {
  return SURFACE_MODES.filter((m) => s.classes?.includes(m));
}

// What a stop's badges on the map offer (ModeBadges), one per spot of
// segments(): a metro station its lines, any other stop its surface
// modes. The spots never move; at a station each takes the line of the
// sign band on its side: the spots from left to right get the bands from
// left to right (Unirii: yellow left, blue on top, red right). The rule
// for every station (the user's call, 2026-11-15).
export function badgeModes(s: Stop): StopMode[] {
  if (!s.classes?.includes('metro')) return stopModes(s);
  const lines = metroSignLines(s.metro_lines);
  const spots = segments(lines.length);
  const leftToRight = spots.map((_, i) => i).sort((a, b) => Math.cos(spots[a].centre) - Math.cos(spots[b].centre) || a - b);
  const out: StopMode[] = [];
  leftToRight.forEach((spot, k) => { out[spot] = lines[k]; });
  return out;
}

// A mode's colour at this stop: buses are purple where only regional
// lines call; a metro line wears its own colour.
export function modeColor(s: Stop, mode: StopMode): string {
  if (isMetroLine(mode)) return METRO_LINE_COLOR[mode];
  return mode === 'bus' && s.regional_bus_only ? REGIONAL_BUS_COLOR : MODE_COLOR[mode];
}

// Each mode's share of the outline, as a centre angle and half-width in
// radians (canvas angles: 0 points right, positive turns clockwise). The
// first share sits at the top; with two, the cut runs from bottom-left
// to top-right, so the first half is the upper-left one.
export function segments(n: number): Array<{ centre: number; half: number }> {
  const base = n === 2 ? -0.75 * Math.PI : -0.5 * Math.PI;
  const step = (2 * Math.PI) / n;
  return Array.from({ length: n }, (_, i) => ({ centre: base + i * step, half: step / 2 }));
}

export type PlaceLook =
  | { kind: 'ring'; colors: string[] }
  | { kind: 'metro'; colors: string[] }
  | { kind: 'office' }
  | { kind: 'machine' }
  | { kind: 'favourite' };

export function stopLook(s: Stop): PlaceLook {
  if (s.classes?.includes('metro')) return { kind: 'metro', colors: metroLineColors(s.metro_lines) };
  const modes = stopModes(s);
  // No known mode (a stop the feed gives no service for): the old red.
  return { kind: 'ring', colors: modes.length ? modes.map((m) => modeColor(s, m)) : [PLACE_COLOR.surface] };
}

export const FAVOURITE_LOOK: PlaceLook = { kind: 'favourite' };

export function sameLook(a: PlaceLook, b: PlaceLook): boolean {
  if (a.kind !== b.kind) return false;
  const ca = 'colors' in a ? a.colors : [];
  const cb = 'colors' in b ? b.colors : [];
  return ca.length === cb.length && ca.every((c, i) => c === cb[i]);
}

export function officeLook(o: TicketOffice): PlaceLook {
  return { kind: o.kind === 'machine' ? 'machine' : 'office' };
}

type PlaceOptions = L.CircleMarkerOptions & { look: PlaceLook; selected: boolean };

export function placeOptions(look: PlaceLook, selected: boolean): PlaceOptions {
  if (look.kind === 'metro') {
    // `weight` only widens Leaflet's redraw box to cover the sign's shadow.
    return { look, selected, radius: selected ? METRO_SELECTED_RADIUS : METRO_RADIUS, weight: 4, color: PAPER, fillOpacity: 1 };
  }
  if (look.kind === 'favourite') {
    // `weight` only widens Leaflet's redraw box to cover the star's points
    // and shadow.
    return { look, selected, radius: selected ? ICON_SELECTED_RADIUS : ICON_RADIUS, weight: selected ? 10 : 6, color: PAPER, fillOpacity: 1 };
  }
  if (look.kind !== 'ring') {
    // `weight` only widens Leaflet's redraw box to cover the icon's halo.
    return { look, selected, radius: selected ? ICON_SELECTED_RADIUS : ICON_RADIUS, weight: 3, color: PAPER, fillOpacity: 1 };
  }
  const main = look.colors[0];
  const base: L.CircleMarkerOptions = selected
    ? { color: PAPER, fillColor: main, weight: 4, fillOpacity: 1 }
    : { color: main, fillColor: PAPER, weight: RING, fillOpacity: 1 };
  return { ...base, radius: selected ? SELECTED_RADIUS : STOP_RADIUS, look, selected };
}

// ---- drawing --------------------------------------------------------------

// Canvas internals the custom drawing needs (Leaflet doesn't type them).
type CanvasInternals = {
  _renderer: { _ctx: CanvasRenderingContext2D; _drawing: boolean };
  _point: L.Point;
  _radius: number;
  _empty(): boolean;
  options: PlaceOptions;
};

function drawSplit(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, o: PlaceOptions, colors: string[]): void {
  const parts = segments(colors.length);
  if (o.selected) {
    parts.forEach((p, i) => {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, rad, p.centre - p.half, p.centre + p.half);
      ctx.closePath();
      ctx.fillStyle = colors[i];
      ctx.fill();
    });
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, 2 * Math.PI);
    ctx.lineWidth = o.weight ?? 3;
    ctx.strokeStyle = PAPER;
    ctx.stroke();
    return;
  }
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, 2 * Math.PI);
  ctx.fillStyle = PAPER;
  ctx.fill();
  ctx.lineWidth = o.weight ?? RING;
  ctx.lineCap = 'butt';
  parts.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(x, y, rad, p.centre - p.half, p.centre + p.half);
    ctx.strokeStyle = colors[i];
    ctx.stroke();
  });
  // Dividing lines from the centre out through the ring, between its
  // colours: with two colours one line crosses the whole circle (the user
  // wants it across, not just short cuts on the ring).
  const w = o.weight ?? RING;
  ctx.beginPath();
  for (const p of parts) {
    const a = p.centre - p.half;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * (rad + w / 2 + 0.5), y + Math.sin(a) * (rad + w / 2 + 0.5));
  }
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = CUT;
  ctx.stroke();
}

// The Metrorex logo (Wikimedia Commons, File:Metrorex_logo.svg) without
// its black outer ring and lettering, which don't read at small size:
// grey wings, blue disc, red V, yellow M. LOGO_W wide in its own units.
// Shown on the metro lines' pills in the arrivals panel.
const LOGO_W = 300;
const LOGO_PARTS: Array<{ fill: string; d: string }> = [
  { fill: '#939598', d: 'M262.48 35.3L217.7 79.14h-30.13l44.77-43.86zM82.3 80.22L36.45 35.3h30.14l45.87 44.93z' },
  { fill: '#939598', d: 'M109 67.6L70.94 30.33H28.75L0 2.16H81.4l28.75 28.17L128.6 48.4z' },
  { fill: '#939598', d: 'M217 2.16h81.38l-28.75 28.17h-42.2L189.4 67.6l-19.6-19.2 18.44-18.07z' },
  { fill: '#2e3092', d: 'M149.2 36.8c29.8 0 53.94 24.15 53.94 53.95 0 29.8-24.15 53.95-53.95 53.95-29.8 0-53.96-24.16-53.96-53.95 0-29.8 24.15-53.96 53.95-53.96' },
  { fill: '#ed1d24', d: 'M234.3 62.94l-84.84 83.13L64.6 62.95h67.47l17.4 20.18 15.83-20.2z' },
  { fill: '#fff200', d: 'M76.12 137.96c-1-1.48-1.97-2.9-2.88-4.32-3.88-6.87-6.86-14.3-8.78-22.16l64.4-63.08 20.6 20.18 20.6-20.18 63.96 62.66c-2.3 9.63-6.2 18.64-11.4 26.73l-53.56-52.5-19.6 19.2-19.6-19.2z' },
];

export function metrorexLogoSvg(width: number): string {
  // Down to the bottom of the red V; the lettering below is left out.
  const h = 150;
  return `<svg width="${width}" height="${Math.round((width * h) / LOGO_W)}" viewBox="0 0 ${LOGO_W} ${h}" aria-hidden="true">`
    + LOGO_PARTS.map((p) => `<path fill="${p.fill}" d="${p.d}"/>`).join('') + '</svg>';
}

// The station-entrance sign: an M on white inside a square with a
// second, thinner rule just inside it. On a 24-unit grid. The white stays
// white; the letter and both rules take the line colours, one upright
// band per line.
const SIGN_W = 24;
const SIGN_M = 'M6.6 17.6V6.4h3.1l2.3 4.9 2.3-4.9h3.1v11.2h-2.6v-6.9l-2.1 4.3h-1.4l-2.1-4.3v6.9z';

// Each line's band: left and right edges, splitting the sign evenly.
function bands(n: number): Array<[number, number]> {
  const w = SIGN_W / n;
  return Array.from({ length: n }, (_, i) => [i * w, (i + 1) * w]);
}

let clipIds = 0;

export function metroSignSvg(size: number, colors: string[]): string {
  const ink = (c: string) =>
    `<rect x="1" y="1" width="22" height="22" rx="1.5" fill="none" stroke="${c}" stroke-width="2"/>`
    + `<rect x="3.6" y="3.6" width="16.8" height="16.8" fill="none" stroke="${c}" stroke-width="0.9"/>`
    + `<path fill="${c}" d="${SIGN_M}"/>`;
  // Clip ids unique per drawing: several signs share one page.
  const id = `metro-sign-${++clipIds}-`;
  const parts = colors.length === 1 ? ink(colors[0]) : bands(colors.length).map(([a, b], i) =>
    `<clipPath id="${id}${i}"><rect x="${a}" y="0" width="${b - a}" height="${SIGN_W}"/></clipPath>`
    + `<g clip-path="url(#${id}${i})">${ink(colors[i])}</g>`).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${SIGN_W} ${SIGN_W}" aria-hidden="true">`
    + `<rect x="1" y="1" width="22" height="22" rx="1.5" fill="#fff"/>${parts}</svg>`;
}

let signM: Path2D | null = null;

function drawMetro(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, colors: string[], selected: boolean): void {
  // The sign fits inside the marker's hit circle's square.
  const k = (2 * rad) / SIGN_W;
  ctx.translate(x - rad, y - rad);
  ctx.scale(k, k);
  if (selected) { ctx.shadowColor = 'rgb(0 0 0 / 0.55)'; ctx.shadowBlur = 8 / k; }
  ctx.beginPath();
  ctx.roundRect(1, 1, 22, 22, 1.5);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  const m = (signM ??= new Path2D(SIGN_M));
  bands(colors.length).forEach(([a, b], i) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(a, 0, b - a, SIGN_W);
    ctx.clip();
    ctx.strokeStyle = colors[i];
    ctx.fillStyle = colors[i];
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(1, 1, 22, 22, 1.5);
    ctx.stroke();
    ctx.lineWidth = 0.9;
    ctx.strokeRect(3.6, 3.6, 16.8, 16.8);
    ctx.fill(m);
    ctx.restore();
  });
}

// Ticket places: office green, machine red.
const TICKET_COLOR = { office: PLACE_COLOR.ticket, machine: '#D9534F' } as const;
let ticketPath: Path2D | null = null;

function drawIcon(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, kind: 'office' | 'machine', selected: boolean): void {
  ticketPath ??= new Path2D(SYMBOLS.confirmation_number.fill);
  // The symbol's grid is 960 units (viewBox 0 -960 960 960); fit it to
  // the place's hit circle.
  const size = 2 * rad + 2;
  const k = size / 960;
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(k, k);
  ctx.translate(0, 960);
  if (selected) { ctx.shadowColor = 'rgb(0 0 0 / 0.5)'; ctx.shadowBlur = 6 / k; }
  // A white halo under the ticket keeps it legible on any tile.
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.4 / k;
  ctx.strokeStyle = PAPER;
  ctx.stroke(ticketPath);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = TICKET_COLOR[kind];
  ctx.fill(ticketPath);
}

let starPath: Path2D | null = null;
// The star's middle on its grid, and its width there.
const STAR_MID = { x: 12, y: 11.6 };
const STAR_W = 16.5;

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, selected: boolean): void {
  starPath ??= new Path2D(STAR_PATH);
  // A little wider than the hit circle: a star's points leave room.
  const k = (2.2 * rad) / STAR_W;
  ctx.translate(x - STAR_MID.x * k, y - STAR_MID.y * k);
  ctx.scale(k, k);
  ctx.shadowColor = selected ? 'rgb(0 0 0 / 0.55)' : 'rgb(0 0 0 / 0.35)';
  ctx.shadowBlur = (selected ? 8 : 3) / k;
  // A white halo, as round the tickets, keeps it clear on any tile.
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.6 / k;
  ctx.strokeStyle = PAPER;
  ctx.stroke(starPath);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = STAR_GOLD;
  ctx.fill(starPath);
}

// The favourite star on another canvas (the bubbles' layer paints the
// favourites over them), at its unselected size.
export const FAVOURITE_HIT_RADIUS = ICON_RADIUS + 2;
export function drawFavouriteStar(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  drawStar(ctx, x, y, ICON_RADIUS, false);
  ctx.restore();
}

function drawPlace(this: CanvasInternals): void {
  const r = this._renderer;
  if (!r._drawing || this._empty()) return;
  const ctx = r._ctx;
  const { x, y } = this._point;
  const rad = Math.max(Math.round(this._radius), 1);
  const o = this.options;
  ctx.save();
  ctx.globalAlpha = 1;
  if (o.look.kind === 'ring') drawSplit(ctx, x, y, rad, o, o.look.colors);
  else if (o.look.kind === 'metro') drawMetro(ctx, x, y, rad, o.look.colors, o.selected);
  else if (o.look.kind === 'favourite') drawStar(ctx, x, y, rad, o.selected);
  else drawIcon(ctx, x, y, rad, o.look.kind, o.selected);
  ctx.restore();
}

// A circle marker that draws the looks above; a plain single-colour ring
// is left to Leaflet's own circle drawing.
const circleUpdatePath = (L.CircleMarker.prototype as unknown as { _updatePath(): void })._updatePath;
const circleProject = (L.CircleMarker.prototype as unknown as { _project(): void })._project;
const PlaceMarkerClass = L.CircleMarker.extend({
  // Stop dots take their size from the zoom; Leaflet projects every
  // marker again after each zoom and each style change.
  _project(this: CanvasInternals & { _map: L.Map }) {
    const base = this.options.radius ?? STOP_RADIUS;
    this._radius = this.options.look.kind === 'ring' ? base * stopScale(this._map.getZoom()) : base;
    circleProject.call(this);
  },
  _updatePath(this: CanvasInternals) {
    const look = this.options.look;
    if (look.kind === 'ring' && look.colors.length === 1) circleUpdatePath.call(this);
    else drawPlace.call(this);
  },
  // Taps land within the drawn size, or twice it at the zoom where every
  // place is first drawn on its own (mapConfig bigHitsAt).
  _containsPoint(this: CanvasInternals & { _map?: L.Map; _clickTolerance(): number }, p: L.Point) {
    const k = this._map && bigHitsAt(this._map.getZoom()) ? BIG_HIT_SCALE : 1;
    return p.distanceTo(this._point) <= this._radius * k + this._clickTolerance();
  },
}) as unknown as new (latlng: L.LatLngExpression, options: PlaceOptions & { renderer?: L.Renderer }) => L.CircleMarker;

// With tap areas grown past the drawing, two neighbours' areas overlap:
// a tap goes to the place nearest it, not to whichever was drawn last
// (Leaflet's rule). Patches the click and hover lookups of one canvas.
type HitRenderer = L.Canvas & {
  _map: L.Map;
  _drawFirst: { layer: L.Path & { _point: L.Point; _containsPoint(p: L.Point): boolean }; next: HitRenderer['_drawFirst'] } | null;
  _fireEvent(layers: L.Layer[] | false, e: Event, type?: string): void;
  _handleMouseHover(e: MouseEvent, point: L.Point): void;
  _handleMouseOut(e: MouseEvent): void;
  _hoveredLayer?: L.Layer | null;
  _mouseHoverThrottled?: boolean;
  _container: HTMLElement;
};

export function nearestHits<R extends L.Canvas>(renderer: R): R {
  const r = renderer as unknown as HitRenderer;
  const nearest = (point: L.Point, e: Event) => {
    let best: L.Layer | null = null;
    let bestD = Infinity;
    for (let o = r._drawFirst; o; o = o.next) {
      const layer = o.layer;
      if (!layer.options.interactive || !layer._containsPoint(point)) continue;
      if ((e.type === 'click' || e.type === 'preclick') && (r._map as unknown as { _draggableMoved(l: L.Layer): boolean })._draggableMoved(layer)) continue;
      const d = point.distanceTo(layer._point);
      // Ties go to the later one, as before (stops over ticket offices).
      if (d <= bestD) { bestD = d; best = layer; }
    }
    return best;
  };
  (r as unknown as { _onClick(e: MouseEvent): void })._onClick = function (e: MouseEvent) {
    const hit = nearest(r._map.mouseEventToLayerPoint(e), e);
    r._fireEvent(hit ? [hit] : false, e);
  };
  r._handleMouseHover = function (e: MouseEvent, point: L.Point) {
    if (r._mouseHoverThrottled) return;
    const hit = nearest(point, e);
    if (hit !== r._hoveredLayer) {
      r._handleMouseOut(e);
      if (hit) {
        L.DomUtil.addClass(r._container, 'leaflet-interactive');
        r._fireEvent([hit], e, 'mouseover');
        r._hoveredLayer = hit;
      }
    }
    r._fireEvent(r._hoveredLayer ? [r._hoveredLayer] : false, e);
    r._mouseHoverThrottled = true;
    setTimeout(() => { r._mouseHoverThrottled = false; }, 32);
  };
  return renderer;
}

export function placeMarker(
  latlng: L.LatLngExpression,
  look: PlaceLook,
  selected: boolean,
  extra: L.CircleMarkerOptions,
): L.CircleMarker {
  return new PlaceMarkerClass(latlng, { ...placeOptions(look, selected), ...extra });
}
