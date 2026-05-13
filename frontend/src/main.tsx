import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { MapPage } from './pages/MapPage';
import { loadImageScaling } from './lib/imageScaling';
import './styles.css';

// Pull /image-scaling.json before mounting React so the first render
// of any vehicle marker (or other future scaled image) reads the
// configured percentages. Top-level await blocks initial paint by one
// fetch round-trip against the same origin — typically ~10 ms, much
// less than the cost of a markers-resize flash on first hit.
await loadImageScaling();

// Code-splitting. MapPage is the landing route (`/`) so it stays
// eager — pre-loading it lets the map render without a flicker on
// first paint. The other routes are user-driven (tab clicks) and
// load on demand; their chunks defer ~half the application JS until
// the user actually navigates there. LineDetailPage in particular
// is heavy (it also pulls Leaflet for the route map) and was
// previously bundled into the initial payload even for users who
// never opened a line detail.
const LinesPage = lazy(() => import('./pages/LinesPage').then((m) => ({ default: m.LinesPage })));
const LineDetailPage = lazy(() => import('./pages/LineDetailPage').then((m) => ({ default: m.LineDetailPage })));
const AlertsPage = lazy(() => import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage })));
const FaultyPage = lazy(() => import('./pages/FaultyPage').then((m) => ({ default: m.FaultyPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

// Touch-device detection. Tablets have viewport widths in the same
// range as desktop browsers (≥ 768 px), so the `md:` breakpoint alone
// makes them inherit the desktop sizing — too-small touch targets.
// Tag <html> with `data-touch="true"` for any touch-first browser; the
// `desktop:` Tailwind variant in styles.css then only activates when
// that attribute is absent, so phones AND tablets keep the larger
// mobile sizing regardless of viewport.
//
// We combine two signals because UA alone misses modern iPads — since
// iPadOS 13, mobile Safari reports a desktop UA by default. The
// maxTouchPoints fallback covers them (iPads expose ≥ 5 touch points)
// without false-positiving Windows laptops with touch screens, which
// the desktop UA still flags correctly as desktop.
const TOUCH_UA = /Mobile|Android|iPhone|iPad|iPod|Tablet|Silk|Kindle|PlayBook|BlackBerry|webOS|Opera Mini|IEMobile/i;
const isTouchDevice =
  typeof navigator !== 'undefined' &&
  (TOUCH_UA.test(navigator.userAgent) || navigator.maxTouchPoints > 1);
if (isTouchDevice) {
  document.documentElement.setAttribute('data-touch', 'true');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={null}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<MapPage />} />
            <Route path="/lines" element={<LinesPage />} />
            <Route path="/lines/:routeId" element={<LineDetailPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/faulty" element={<FaultyPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
