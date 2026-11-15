// Shared Leaflet map config so the two map surfaces (MapPage,
// LineDetailPage) stay in sync without copy-paste drift.

export const BUCHAREST_CENTER: [number, number] = [44.4268, 26.1025];

// Hard pan limit: the user can't drag the map further than 50 km from
// Bucharest's centroid. Keeps focus on the service area and avoids the
// usual "I'm lost in the middle of the Atlantic" mishaps. Derived from
// haversine: 50 km ≈ 0.45° latitude; longitude scales by cos(lat).
const MAX_RADIUS_KM = 50;
const EARTH_KM = 6_371;
const dLat = (MAX_RADIUS_KM / EARTH_KM) * (180 / Math.PI);
const dLon = dLat / Math.cos((BUCHAREST_CENTER[0] * Math.PI) / 180);
export const BUCHAREST_MAX_BOUNDS: [[number, number], [number, number]] = [
  [BUCHAREST_CENTER[0] - dLat, BUCHAREST_CENTER[1] - dLon],
  [BUCHAREST_CENTER[0] + dLat, BUCHAREST_CENTER[1] + dLon],
];

// Whether a point lies inside that pan limit, i.e. somewhere the map
// can actually show.
export function inServiceArea(lat: number, lon: number): boolean {
  const [[s, w], [n, e]] = BUCHAREST_MAX_BOUNDS;
  return lat >= s && lat <= n && lon >= w && lon <= e;
}

// Stop outline colours on both maps: surface stops (bus, tram,
// trolleybus) red, metro stations blue, ticket offices green. A selected
// stop is filled with its own colour.
export const PLACE_COLOR = {
  surface: '#E0352B',
  metro: '#1F6FE0',
  ticket: '#33AA44',
} as const;

// The catalog map colours a surface stop by what serves it, in the
// colours STB gives each mode's lines (the tiles on the Lines tab): tram
// red, trolleybus green, bus blue. A stop served by several has its
// outline split between them — see stopMarkers.ts.
export const MODE_COLOR = {
  tram: '#BE1622',
  trolleybus: '#008D36',
  bus: '#1D71B8',
} as const;
export type SurfaceMode = keyof typeof MODE_COLOR;
// Regional bus lines (the 4xx into Ilfov) are purple on the Lines tab; a
// stop only they call at is purple too (Stop.regional_bus_only).
export const REGIONAL_BUS_COLOR = '#662483';
export const SURFACE_MODES: SurfaceMode[] = ['tram', 'trolleybus', 'bus'];

// Metro lines in the colours of Metrorex's own network map (2024 edition,
// metrorex.ro), as its lines are drawn there; M2 is the map's line blue,
// not its legend's slate. Used wherever a metro line shows: station signs
// and badges on the map, pills in arrivals, the Lines tab and line pages.
export const METRO_LINE_COLOR = {
  M1: '#FAC800',
  M2: '#0457A6',
  M3: '#DE212F',
  M4: '#4B887B',
  M5: '#F49C00',
} as const;
export type MetroLine = keyof typeof METRO_LINE_COLOR;

export function isMetroLine(x: string | null | undefined): x is MetroLine {
  return !!x && x in METRO_LINE_COLOR;
}

// "M5 → Râul Doamnei" and "M5" are both line M5; null when not metro.
export function metroLineOf(name: string): MetroLine | null {
  const m = /^M\d+/i.exec(name.trim())?.[0].toUpperCase();
  return isMetroLine(m) ? m : null;
}

// What a stop's badges on the map offer to narrow its arrivals to: a
// surface mode, or at a metro station one of its lines.
export type StopMode = SurfaceMode | MetroLine;
// The sign's own navy, for a metro stop with no known line.
export const METRO_SIGN_NAVY = '#2e3092';

// A metro line's colour by its name ("M2", "M5 → Râul Doamnei"); null
// when it isn't one of the known lines.
export function metroColorOf(name: string | null | undefined): string | null {
  const m = name ? metroLineOf(name) : null;
  return m ? METRO_LINE_COLOR[m] : null;
}

// A station's lines as its sign shows them, bands left to right: in line
// order (Unirii: M1 yellow, M2 blue, M3 red), except where SIGN_ORDER
// says otherwise. Keyed by the station's lines in line order; each set
// belongs to one station. Eroilor: orange M5, yellow M1, red M3 (the
// user's call, 2026-11-15).
const SIGN_ORDER: Record<string, MetroLine[]> = { 'M1,M3,M5': ['M5', 'M1', 'M3'] };
export function metroSignLines(lines: string[] | undefined): MetroLine[] {
  const sorted = [...new Set((lines ?? []).filter(isMetroLine))].sort();
  return SIGN_ORDER[sorted.join(',')] ?? sorted;
}

// The sign's band colours, left to right.
export function metroLineColors(lines: string[] | undefined): string[] {
  const colors = metroSignLines(lines).map((l) => METRO_LINE_COLOR[l]);
  return colors.length > 0 ? colors : [METRO_SIGN_NAVY];
}

// Night lines (N...) and the Bucharest City Tour keep their own Lines-tab
// colours too.
export const NIGHT_BUS_COLOR = '#2D2E83';
export const CITY_TOUR_COLOR = '#00B0F0';
const OWN_COLOR_BUS_LINES = [REGIONAL_BUS_COLOR, NIGHT_BUS_COLOR, CITY_TOUR_COLOR];

// A line's mode colour: tram red, trolleybus green, bus blue, metro blue;
// regional, night and City Tour bus lines keep their Lines-tab colour.
// Null for a class with no mode colour.
export function lineModeColor(cls: string | undefined, routeColor: string | null | undefined): string | null {
  if (cls === 'metro') return PLACE_COLOR.metro;
  if (cls === 'bus') {
    const own = OWN_COLOR_BUS_LINES.find((c) => c.slice(1) === routeColor?.replace('#', '').toUpperCase());
    if (own) return own;
  }
  return cls && cls in MODE_COLOR ? MODE_COLOR[cls as SurfaceMode] : null;
}

// Clustering is active below this zoom (MapView). At this zoom, the first
// with every place drawn on its own and at their smallest, everything on
// the catalog map takes taps over twice its size (BIG_HIT_SCALE): stops,
// stations, ticket offices and vehicles.
export const CLUSTER_OFF_ZOOM = 16;
export const BIG_HIT_SCALE = 2;
export const bigHitsAt = (zoom: number) => Math.round(zoom) === CLUSTER_OFF_ZOOM;

// The favourites star: the button at the top of the map and the saved
// stops on it (stopMarkers). On a 24-unit grid.
export const STAR_GOLD = '#F5B400';
export const STAR_PATH = 'M12 3.6l2.55 5.2 5.7.83-4.13 4.02.98 5.68L12 16.64l-5.1 2.69.98-5.68L3.75 9.63l5.7-.83z';

export const MAP_TILE = {
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  // The maps stop at zoom 19, but a pinch carries on past it before it
  // bounces back, and a tile layer drops every tile above its maxZoom:
  // the map went grey. Past 19 the zoom-19 tiles are enlarged instead.
  maxZoom: 22,
  maxNativeZoom: 19,
  // Pre-load a wider radius so a flyTo doesn't reveal seams over the
  // dimmed-tile bg while destination tiles fetch. updateWhenZooming kept
  // off so the tile container doesn't tear during animation.
  keepBuffer: 4,
  updateWhenZooming: false,
  // Fetch tiles while the map is still being dragged (at most every
  // updateInterval ms), not only once it's let go: Leaflet's default on
  // phones waits for the finger to lift, which left grey squares at the
  // edges for the whole drag. crossOrigin below keeps their decoding off
  // the main thread, which is what used to make panning stutter.
  updateWhenIdle: false,
  updateInterval: 150,
  // Lets the browser route tile image decoding through its async
  // image pipeline. Without crossOrigin set, modern browsers fall
  // back to synchronous decode, blocking the main thread during the
  // burst that follows each tile-batch arrival.
  crossOrigin: 'anonymous',
} as const;
