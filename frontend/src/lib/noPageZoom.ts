import { isAndroidApp } from './androidApp';

// In the installed PWA and the Android app the page itself doesn't zoom:
// pinching or double-tapping the panels, tabs or Settings does nothing, as
// in a native app. The map still zooms: Leaflet handles its own pinch and
// double tap. A browser tab keeps page zoom.
const installed = (): boolean =>
  isAndroidApp()
  || ['standalone', 'fullscreen', 'minimal-ui'].some((m) => matchMedia(`(display-mode: ${m})`).matches)
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;

if (installed()) {
  const meta = document.querySelector('meta[name="viewport"]');
  meta?.setAttribute('content', `${meta.getAttribute('content') ?? ''}, maximum-scale=1, user-scalable=no`);
  document.documentElement.classList.add('opentb-no-zoom');
  // iOS ignores user-scalable; its pinch starts as a gesture event.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}
