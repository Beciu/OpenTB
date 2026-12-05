// Lines that share a mode colour on the map (several blue bus lines,
// several red tram lines) each get their own shade of it, so a coloured
// path and the number above its vehicles can be matched at a glance.
// The first line of a colour (by number) keeps the exact colour.
//
// Shades are picked by how different they look, not by hex steps, using
// CIEDE2000 (the standard measure of perceived colour difference): each
// new shade must differ by at least SHADE_DE from the shades already used
// for that colour, and by at least RESERVED_DE from every other line
// colour on the map (tram, trolleybus, bus, night, regional, City Tour),
// so a lighter bus blue never passes for City Tour or a darker one for a
// night bus. Candidates keep the colour's hue within ±16°, and nothing
// too dark to see on the dark map or too light for the white number.
// Among those that qualify, the one closest to the mode colour wins.
// A colour has room for 3-8 clearly different shades; past that, lines
// share them (the numbers on the lines still tell them apart). A line
// keeps its shade while it stays on the map (shadeLines' memory).
// Vehicles still finishing the other direction (dashed paths) count as a
// line of their own, so their dashes get a shade apart from the line's
// solid path.

import { CITY_TOUR_COLOR, MODE_COLOR, NIGHT_BUS_COLOR, REGIONAL_BUS_COLOR } from '../components/mapConfig';

const LINE_COLORS = [MODE_COLOR.tram, MODE_COLOR.trolleybus, MODE_COLOR.bus, NIGHT_BUS_COLOR, REGIONAL_BUS_COLOR, CITY_TOUR_COLOR];
const SHADE_DE = 12;
const RESERVED_DE = 15;
const MIN_L = 30;
const MAX_L = 64;
const HUE_STEPS = [-16, -8, 0, 8, 16];

type Lab = [number, number, number];

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toLab(hex: string): Lab | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

// CIEDE2000.
export function deltaE([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h1p = ((Math.atan2(b1, a1p) / rad) + 360) % 360, h2p = ((Math.atan2(b2, a2p) / rad) + 360) % 360;
  const dL = L2 - L1, dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) dh = Math.abs(h2p - h1p) <= 180 ? h2p - h1p : h2p > h1p ? h2p - h1p - 360 : h2p - h1p + 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad);
  const Lb = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hb = h1p + h2p;
  if (C1p * C2p !== 0) hb = Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2), SC = 1 + 0.045 * Cbp, SH = 1 + 0.015 * Cbp * T;
  const RT = -2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hb - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

function hexToHsl(hex: string): [number, number, number] | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function hslToHex(h: number, s: number, l: number): string {
  const sl = s / 100, ll = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sl * Math.min(ll, 1 - ll);
  const f = (n: number) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

// The mode colour's clearly different shades, in the order they're handed
// out. `borrow`: other line colours whose family may be used too, and
// which then stop being kept away from (night lines borrowing the
// regular bus blue once regular buses are done for the night).
const cache = new Map<string, string[]>();
export function shadesOf(base: string, borrow: string[] = []): string[] {
  const key = `${base}|${borrow.join(',')}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const baseLab = toLab(base);
  if (!baseLab) return [base];
  const lower = [base, ...borrow].map((c) => c.toLowerCase());
  const reserved = LINE_COLORS.filter((c) => !lower.includes(c.toLowerCase())).map((c) => toLab(c)!);
  // Near the colour's hue (and the borrowed colours' hues); lightness and
  // saturation varied. A borrowed family ranks after the own one.
  const candidates: { hex: string; lab: Lab; penalty: number }[] = [];
  [base, ...borrow].forEach((family, fi) => {
    const hsl = hexToHsl(family);
    if (!hsl) return;
    if (fi > 0) candidates.push({ hex: family, lab: toLab(family)!, penalty: 40 });
    for (const dh of HUE_STEPS) {
      for (let l = 10; l <= 84; l += 2) {
        for (const sk of [1, 0.85, 0.7, 1.15]) {
          const hex = hslToHex((hsl[0] + dh + 360) % 360, Math.min(100, hsl[1] * sk), l);
          const lab = toLab(hex)!;
          if (lab[0] < MIN_L || lab[0] > MAX_L) continue;
          candidates.push({ hex, lab, penalty: Math.abs(dh) * 0.6 + (fi > 0 ? 40 : 0) });
        }
      }
    }
  });
  const closeness = (c: { lab: Lab; penalty: number }) => deltaE(c.lab, baseLab) + c.penalty;
  const chosen: { hex: string; lab: Lab }[] = [{ hex: base, lab: baseLab }];
  for (;;) {
    const ok = candidates
      .filter((c) => chosen.every((o) => deltaE(c.lab, o.lab) >= SHADE_DE) && reserved.every((r) => deltaE(c.lab, r) >= RESERVED_DE))
      .sort((a, b) => closeness(a) - closeness(b));
    if (ok.length === 0) break;
    chosen.push(ok[0]);
  }
  const hexes = chosen.map((c) => c.hex);
  cache.set(key, hexes);
  return hexes;
}

const byNumber = (a: string, b: string) => {
  const an = parseInt(a, 10), bn = parseInt(b, 10);
  if (!Number.isNaN(an) && !Number.isNaN(bn) && an !== bn) return an - bn;
  return a.localeCompare(b);
};

// Remembers each line's shade (route_id → colour) for as long as the map
// is open, so lines already drawn keep theirs when others appear.
export type ShadeMemory = Map<string, string>;

// Gives each vehicle its line's shade as `line_color`, keeping the mode
// colour as `mode_color` (it orders the stripes on shared streets).
//   - a line that had a shade keeps it while that shade is still on offer
//     and no other line on the map took it first;
//   - a new line gets the first shade no line on the map uses (lines
//     arriving together go in number order); only when every shade is in
//     use does it share the least-used one;
//   - with `nightBorrowsBus` (no regular bus left in the stop's timetable),
//     night lines may also use shades of the regular bus blue.
export function shadeLines<T extends { route_id: string; route_name: string; line_color: string; returning?: true }>(
  vehicles: T[],
  memory: ShadeMemory = new Map(),
  opts: { nightBorrowsBus?: boolean } = {},
): (T & { mode_color: string })[] {
  const keyOf = (v: T) => (v.returning ? `${v.route_id}|turning` : v.route_id);
  const lines = new Map<string, Map<string, string>>(); // colour → line key → name
  for (const v of vehicles) {
    let m = lines.get(v.line_color);
    if (!m) lines.set(v.line_color, (m = new Map()));
    m.set(keyOf(v), v.route_name);
  }
  const shadeOf = new Map<string, string>();
  for (const [color, routes] of lines) {
    const borrow = opts.nightBorrowsBus && color.toLowerCase() === NIGHT_BUS_COLOR.toLowerCase() ? [MODE_COLOR.bus] : [];
    const palette = shadesOf(color, borrow);
    const used = new Map<string, number>(palette.map((h) => [h, 0]));
    // The solid path keeps the line's usual shade; its dashes come after.
    const turning = (k: string) => (k.endsWith('|turning') ? 1 : 0);
    const sorted = [...routes.entries()].sort((a, b) => byNumber(a[1], b[1]) || turning(a[0]) - turning(b[0]));
    const fresh: string[] = [];
    for (const [routeId] of sorted) {
      const had = memory.get(routeId);
      if (had && used.get(had) === 0) { shadeOf.set(routeId, had); used.set(had, 1); }
      else fresh.push(routeId);
    }
    for (const routeId of fresh) {
      const free = palette.find((h) => used.get(h) === 0);
      const pick = free ?? palette.reduce((a, b) => (used.get(b)! < used.get(a)! ? b : a));
      shadeOf.set(routeId, pick);
      used.set(pick, used.get(pick)! + 1);
    }
  }
  for (const [routeId, hex] of shadeOf) memory.set(routeId, hex);
  return vehicles.map((v) => ({ ...v, mode_color: v.line_color, line_color: shadeOf.get(keyOf(v)) ?? v.line_color }));
}
