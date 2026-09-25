import L from 'leaflet';
import type { Stop, TicketOffice } from '../types';
import { MODE_COLOR, PLACE_COLOR, REGIONAL_BUS_COLOR, SURFACE_MODES, type SurfaceMode } from './mapConfig';
import { SYMBOLS } from '../lib/materialSymbols';

// Places on the catalog map, all drawn on one canvas:
//
// - surface stops: a white dot ringed in the colour of what serves it
//   (tram red, trolleybus green, bus blue, regional bus purple). With
//   several modes the ring is split into one arc per mode with thin cuts
//   across the centre: two modes on the diagonal, three in a "Y", four
//   in an "X". Selected, the shares fill the dot like a pie.
// - metro stations: the Metrorex logo itself, with no circle or ring.
// - ticket offices and machines: the Material Symbols ticket
//   (confirmation_number), in STB green for offices and red for
//   machines (the colours STB's own map of sales points uses), with no
//   circle around it.

export const STOP_RADIUS = 6;
export const SELECTED_RADIUS = 10;
// Half the logo's width, give or take: its hit area and redraw box.
const METRO_RADIUS = 12;
const METRO_SELECTED_RADIUS = 17;
const ICON_RADIUS = 10;
const ICON_SELECTED_RADIUS = 13;
const RING = 2.5;
const PAPER = '#ECEEF2';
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

// A mode's colour at this stop: buses are purple where only regional
// lines call.
export function modeColor(s: Stop, mode: SurfaceMode): string {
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
  | { kind: 'metro' }
  | { kind: 'office' }
  | { kind: 'machine' };

export function stopLook(s: Stop): PlaceLook {
  if (s.classes?.includes('metro')) return { kind: 'metro' };
  const modes = stopModes(s);
  // No known mode (a stop the feed gives no service for): the old red.
  return { kind: 'ring', colors: modes.length ? modes.map((m) => modeColor(s, m)) : [PLACE_COLOR.surface] };
}

export function officeLook(o: TicketOffice): PlaceLook {
  return { kind: o.kind === 'machine' ? 'machine' : 'office' };
}

type PlaceOptions = L.CircleMarkerOptions & { look: PlaceLook; selected: boolean };

export function placeOptions(look: PlaceLook, selected: boolean): PlaceOptions {
  if (look.kind === 'metro') {
    // `weight` only widens Leaflet's redraw box to cover the logo's wings.
    return { look, selected, radius: selected ? METRO_SELECTED_RADIUS : METRO_RADIUS, weight: 4, color: PAPER, fillOpacity: 1 };
  }
  if (look.kind !== 'ring') {
    // `weight` only widens Leaflet's redraw box to cover the icon's halo.
    return { look, selected, radius: selected ? ICON_SELECTED_RADIUS : ICON_RADIUS, weight: 3, color: PAPER, fillOpacity: 1 };
  }
  const main = look.colors[0];
  const base: L.CircleMarkerOptions = selected
    ? { color: PAPER, fillColor: main, weight: 3, fillOpacity: 1 }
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
  ctx.beginPath();
  for (const p of parts) {
    const a = p.centre - p.half;
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = CUT;
  ctx.stroke();
  ctx.lineWidth = o.weight ?? RING;
  ctx.lineCap = 'butt';
  parts.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(x, y, rad, p.centre - p.half, p.centre + p.half);
    ctx.strokeStyle = colors[i];
    ctx.stroke();
  });
}

// The Metrorex logo (Wikimedia Commons, File:Metrorex_logo.svg) without
// its black outer ring and lettering, which don't read at marker size:
// grey wings, blue disc, red V, yellow M. Drawn centred on the blue
// disc, LOGO_W wide in its own units.
const LOGO_CX = 149.2;
const LOGO_CY = 90.75;
const LOGO_W = 300;
const LOGO_PARTS: Array<{ fill: string; d: string }> = [
  { fill: '#939598', d: 'M262.48 35.3L217.7 79.14h-30.13l44.77-43.86zM82.3 80.22L36.45 35.3h30.14l45.87 44.93z' },
  { fill: '#939598', d: 'M109 67.6L70.94 30.33H28.75L0 2.16H81.4l28.75 28.17L128.6 48.4z' },
  { fill: '#939598', d: 'M217 2.16h81.38l-28.75 28.17h-42.2L189.4 67.6l-19.6-19.2 18.44-18.07z' },
  { fill: '#2e3092', d: 'M149.2 36.8c29.8 0 53.94 24.15 53.94 53.95 0 29.8-24.15 53.95-53.95 53.95-29.8 0-53.96-24.16-53.96-53.95 0-29.8 24.15-53.96 53.95-53.96' },
  { fill: '#ed1d24', d: 'M234.3 62.94l-84.84 83.13L64.6 62.95h67.47l17.4 20.18 15.83-20.2z' },
  { fill: '#fff200', d: 'M76.12 137.96c-1-1.48-1.97-2.9-2.88-4.32-3.88-6.87-6.86-14.3-8.78-22.16l64.4-63.08 20.6 20.18 20.6-20.18 63.96 62.66c-2.3 9.63-6.2 18.64-11.4 26.73l-53.56-52.5-19.6 19.2-19.6-19.2z' },
];
let logoPaths: Array<{ path: Path2D; fill: string }> | null = null;
function metrorexLogo(): Array<{ path: Path2D; fill: string }> {
  logoPaths ??= LOGO_PARTS.map((p) => ({ fill: p.fill, path: new Path2D(p.d) }));
  return logoPaths;
}

// The same logo as an SVG string, for places outside the map (search).
export function metrorexLogoSvg(width: number): string {
  // Down to the bottom of the red V; the lettering below is left out.
  const h = 150;
  return `<svg width="${width}" height="${Math.round((width * h) / LOGO_W)}" viewBox="0 0 ${LOGO_W} ${h}" aria-hidden="true">`
    + LOGO_PARTS.map((p) => `<path fill="${p.fill}" d="${p.d}"/>`).join('') + '</svg>';
}

function drawMetro(ctx: CanvasRenderingContext2D, x: number, y: number, rad: number, selected: boolean): void {
  // The logo is as wide as the marker's hit circle plus a little.
  const k = (2 * rad + 4) / LOGO_W;
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.translate(-LOGO_CX, -LOGO_CY);
  if (selected) { ctx.shadowColor = 'rgb(0 0 0 / 0.55)'; ctx.shadowBlur = 8 / k; }
  for (const p of metrorexLogo()) {
    ctx.fillStyle = p.fill;
    ctx.fill(p.path);
  }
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
  else if (o.look.kind === 'metro') drawMetro(ctx, x, y, rad, o.selected);
  else drawIcon(ctx, x, y, rad, o.look.kind, o.selected);
  ctx.restore();
}

// A circle marker that draws the looks above; a plain single-colour ring
// is left to Leaflet's own circle drawing.
const circleUpdatePath = (L.CircleMarker.prototype as unknown as { _updatePath(): void })._updatePath;
const PlaceMarkerClass = L.CircleMarker.extend({
  _updatePath(this: CanvasInternals) {
    const look = this.options.look;
    if (look.kind === 'ring' && look.colors.length === 1) circleUpdatePath.call(this);
    else drawPlace.call(this);
  },
}) as unknown as new (latlng: L.LatLngExpression, options: PlaceOptions & { renderer?: L.Renderer }) => L.CircleMarker;

export function placeMarker(
  latlng: L.LatLngExpression,
  look: PlaceLook,
  selected: boolean,
  extra: L.CircleMarkerOptions,
): L.CircleMarker {
  return new PlaceMarkerClass(latlng, { ...placeOptions(look, selected), ...extra });
}
