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

export const MAP_TILE = {
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  maxZoom: 19,
  // Pre-load a wider radius so a flyTo doesn't reveal seams over the
  // dimmed-tile bg while destination tiles fetch. updateWhenZooming kept
  // off so the tile container doesn't tear during animation.
  keepBuffer: 4,
  updateWhenZooming: false,
  // Defer tile fetches until the user stops panning. Leaflet's desktop
  // default is `false` (fetches continuously during drag), which spawns
  // many image decodes on the main thread and shows up as visible
  // stutter when several tiles arrive in the same frame. With `true`
  // the pan stays smooth and tiles fill in once the pan settles —
  // the keepBuffer above keeps already-fetched neighbours visible in
  // the meantime, so the gap is rarely noticeable on a city-scale map.
  updateWhenIdle: true,
  // Lets the browser route tile image decoding through its async
  // image pipeline. Without crossOrigin set, modern browsers fall
  // back to synchronous decode, blocking the main thread during the
  // burst that follows each tile-batch arrival.
  crossOrigin: 'anonymous',
} as const;
