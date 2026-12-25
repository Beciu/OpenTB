// The hand-over of favourites and settings between the app's two addresses
// (lib/appState). The stores import it too: a store can land in a chunk
// that runs before this file's own code.
import './lib/appState';
// This device's id, taken from the Android app's #fragment before the
// phone's name is read from it.
import './lib/deviceId';
// A link carrying an admin link code is redeemed as the page opens.
import './lib/adminAuth';
// Battery saver, as the Android app reports it in the #fragment.
import './lib/powerSave';
import './lib/purifyLinks';
// No page zoom in the installed app; the map still zooms.
import './lib/noPageZoom';
// Leaflet flights cut short end properly (lines redrawn at the new zoom).
import './lib/flyEnd';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom';
import { Layout } from './components/Layout';
import { loadPage } from './components/PageLoad';
import { MapPage } from './pages/MapPage';
import { loadImageScaling } from './lib/imageScaling';
import { applyBrand } from './lib/brand';
import { resolveLang } from './lib/i18n';
import { useSettings } from './store';
import { startPushSync } from './lib/push';
import { startAppUpdates } from './lib/appUpdate';
import { startApkUpdates } from './lib/apkUpdate';
import { fetchRoutes } from './api';
import { syncAppIcon, takeDeviceNameFromApp } from './lib/androidApp';
import { startDeviceNameSync } from './components/DeviceNameDialog';
import './styles.css';
import { startAccessWatch } from './lib/access';

// Asked for first, so it is in before the first vehicles, which need
// answers of their own. Not waited for: that held up the first paint by a
// round trip to the server.
void loadImageScaling();

// Tab icon, touch icon and manifest follow the logo chosen in Settings;
// <html lang> follows the chosen language and data-theme the palette.
// The browser's own UI colour (address bar, PWA splash) tracks the
// canvas so a light-themed app doesn't sit under a dark bar.
const THEME_COLOR: Record<string, string> = { dark: '#1c2027', light: '#F4F6F9', amoled: '#000000' };
const applySettings = (s: ReturnType<typeof useSettings.getState>) => {
  applyBrand(s.logoStyle);
  // In the Android app, the home-screen icon follows the logo too.
  syncAppIcon(s.logoStyle);
  document.documentElement.lang = resolveLang(s.language);
  document.documentElement.dataset.theme = s.theme;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLOR[s.theme] ?? THEME_COLOR.dark);
};
applySettings(useSettings.getState());
takeDeviceNameFromApp(useSettings.getState().deviceName, (n) => useSettings.getState().setDeviceName(n));
useSettings.subscribe(applySettings);
startDeviceNameSync();
startAccessWatch();
window.addEventListener('languagechange', () => applySettings(useSettings.getState()));
startPushSync();
startAppUpdates();
startApkUpdates();

// Code-splitting. MapPage is the landing route (`/`) so it stays
// eager — pre-loading it lets the map render without a flicker on
// first paint. The other routes are user-driven (tab clicks) and
// load on demand; their chunks defer ~half the application JS until
// the user actually navigates there. LineDetailPage in particular
// is heavy (it also pulls Leaflet for the route map) and was
// previously bundled into the initial payload even for users who
// never opened a line detail.
// A tab that fails to load after an update reloads once (PageLoad).
// The tabs people tap most are loaded once the map is up, along with the
// list of lines, so a tap finds them ready.
const loadLines = () => import('./pages/LinesPage').then((m) => ({ default: m.LinesPage }));
const LinesPage = lazy(loadPage(loadLines));
const loadLineDetail = () => import('./pages/LineDetailPage').then((m) => ({ default: m.LineDetailPage }));
const LineDetailPage = lazy(loadPage(loadLineDetail));
const loadAlerts = () => import('./pages/AlertsPage').then((m) => ({ default: m.AlertsPage }));
const AlertsPage = lazy(loadPage(loadAlerts));
const loadFaulty = () => import('./pages/FaultyPage').then((m) => ({ default: m.FaultyPage }));
const FaultyPage = lazy(loadPage(loadFaulty));
const loadSettings = () => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }));
const SettingsPage = lazy(loadPage(loadSettings));
const PlatesPage = lazy(loadPage(() => import('./pages/PlatesPage').then((m) => ({ default: m.PlatesPage }))));
const GuidePage = lazy(loadPage(() => import('./pages/GuidePage').then((m) => ({ default: m.GuidePage }))));
const NotFoundPage = lazy(loadPage(() => import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))));
setTimeout(() => {
  for (const load of [loadLines, loadLineDetail, fetchRoutes, loadAlerts, loadFaulty, loadSettings]) load().catch(() => undefined);
}, 3000);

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
// Safari on iOS only applies :active (the pressed look that stands in for
// hover colours on touchscreens, see styles.css) when the page listens for
// touches.
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* A tap answers at once. As a transition (the default) the new page is
      * built in spare moments, and on a phone nothing moved for a second. */}
    <BrowserRouter useTransitions={false}>
      <Suspense fallback={null}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<MapPage />} />
            <Route path="/lines" element={<LinesPage />} />
            <Route path="/lines/:routeId" element={<LineDetailPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/report" element={<FaultyPage />} />
            {/* The AC tab's old addresses: bookmarks and installed apps still land on them. */}
            <Route path="/ac-report" element={<Navigate to="/report" replace />} />
            <Route path="/faulty" element={<Navigate to="/report" replace />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/settings/:page" element={<SettingsPage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/plates" element={<PlatesPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);
