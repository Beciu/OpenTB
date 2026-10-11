// Subtle extension of Leaflet's bottom-right attribution credit.
// Renders an extra line alongside the OpenStreetMap credit naming
// which transit-data upstreams contributed to the current view —
// e.g. "Transit data: info.stb · mo-bi" for a mode-A line detail page,
// "Transit data: GTFS · mo-bi" for a mode-B one, or a multi-source
// label on the catalog map. Always visible (not gated on debugMode);
// the goal is honest disclosure of who's serving the bytes.
//
// Lives inside a <MapContainer> child so `useMap()` can hand us the
// Leaflet map's existing attribution control — adding/removing our
// string through that control means we inherit the OSM credit's
// styling for free (no custom CSS, no positioning).

import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import { useT, type Translate } from '../lib/i18n';

export type TransitSource = 'info.stb' | 'mo-bi' | 'GTFS';

// Canonical upstream pages for each source. Each link points to the
// authority that actually publishes the data we render, not to our own
// /api/* surface — the goal is credit / discoverability for the
// upstream maintainers, same convention as the OpenStreetMap link.
const SOURCE_URL: Record<TransitSource, string> = {
  'info.stb': 'https://info.stb.ro',
  'mo-bi':    'https://mo-bi.ro',
  'GTFS':     'https://gtfs.tpbi.ro',
};

// Leaflet's attribution control passes the string through as raw HTML
// (same way the OSM credit works). Each source becomes an `<a>` with
// `target="_blank"` and `rel="noopener noreferrer"` so the click opens
// the upstream's site in a new tab without leaking the back-reference.
// The link colour comes from `.leaflet-control-attribution a` in
// styles.css (--color-primary-text), so it follows the theme instead of
// carrying a hardcoded green that went unreadable on the light palette.
function formatSources(sources: TransitSource[], t: Translate): string {
  const seen = new Set<TransitSource>();
  const ordered: TransitSource[] = [];
  for (const s of sources) {
    if (seen.has(s)) continue;
    seen.add(s);
    ordered.push(s);
  }
  if (ordered.length === 0) return '';
  const links = ordered.map((s) =>
    `<a href="${SOURCE_URL[s]}" target="_blank" rel="noopener noreferrer">${s}</a>`,
  );
  return t('Transit data: {sources}', { sources: links.join(' | ') });
}

// The weather strip's forecast (WeatherStrip), credited on the map it
// floats over. Open-Meteo's data is CC BY 4.0, which asks for this.
export function WeatherAttribution() {
  const t = useT();
  const map = useMap();
  const text = t('Weather: {source}', {
    source: '<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>',
  });
  useEffect(() => {
    const ctrl = map.attributionControl;
    if (!ctrl) return;
    ctrl.addAttribution(text);
    return () => {
      ctrl.removeAttribution(text);
    };
  }, [map, text]);
  return null;
}

export function DataSourceAttribution({ sources }: { sources: TransitSource[] }) {
  const t = useT();
  const map = useMap();
  const text = formatSources(sources, t);
  useEffect(() => {
    if (!text) return;
    const ctrl = map.attributionControl;
    if (!ctrl) return;
    ctrl.addAttribution(text);
    return () => {
      ctrl.removeAttribution(text);
    };
  }, [map, text]);
  return null;
}
