import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { BUCHAREST_CENTER, inServiceArea } from './mapConfig';
import { isAndroidApp } from '../lib/androidApp';
import { phoneOs } from '../lib/device';
import { savingPower } from '../lib/powerSave';
import { useT } from '../lib/i18n';

// The phone's position on a map: the blue dot, the locate-me button's
// icon, and the state behind them. Shared by the map and line pages.

export type LatLon = { lat: number; lon: number };

// One watch of the phone's position for the whole app, kept from page to
// page. Safari asks again for every new request unless the site is
// allowed for good (aA → Website Settings → Location), and each page
// started its own, and restarted it when the position went quiet (every
// 30 s standing still): iPhones asked over and over. Now the browser is
// asked once per visit, and asked again only where that asks the rider
// nothing (askFree).
const geo = {
  watchId: null as number | null,
  rewatch: null as ReturnType<typeof setTimeout> | null,
  // The newest fix, its own time (a late reply to an older request must
  // not move the dot back) and when it came.
  last: null as GeolocationPosition | null,
  lastTime: 0,
  seen: 0,
  lastRefresh: 0,
  // The pages showing the position.
  users: new Set<(p: GeolocationPosition) => void>(),
  // The blue dots on screen (UserMarker): moved on every fix directly,
  // without re-rendering the pages.
  dots: new Set<(p: GeolocationPosition) => void>(),
  // Stops the watch a while after the last page showing the position
  // closed (stopWatchSoon).
  idleStop: null as ReturnType<typeof setTimeout> | null,
};

function takeFix(p: GeolocationPosition): boolean {
  // A clock running ahead could otherwise hold every later fix back.
  const at = Math.min(p.timestamp, Date.now());
  if (at < geo.lastTime) return false;
  const prev = geo.last;
  // GPS jitter (a few metres, no better accuracy) is not passed on. Still
  // one every 15 s.
  if (prev && at - geo.lastTime < 15_000 && p.coords.accuracy >= prev.coords.accuracy - 5
    && metresBetween(prev.coords, p.coords) < 4) {
    geo.seen = Date.now();
    return true;
  }
  // A much rougher fix right after a good one (the network position
  // answering after the GPS, or the GPS losing the sky for a moment) would
  // throw the dot hundreds of metres away. It's skipped while good fixes
  // are recent.
  if (prev && at - geo.lastTime < WORSE_HOLD_MS && p.coords.accuracy > prev.coords.accuracy * 2 + 30) {
    geo.seen = Date.now();
    return true;
  }
  geo.lastTime = at;
  geo.seen = Date.now();
  geo.last = p;
  for (const f of [...geo.dots]) f(p);
  for (const f of [...geo.users]) f(p);
  return true;
}

// The newest fix, where the map can show it (null outside the map's pan
// limit, as for the pages).
function latestFix(): { lat: number; lon: number; accuracy: number } | null {
  const p = geo.last;
  if (!p || !inServiceArea(p.coords.latitude, p.coords.longitude)) return null;
  return { lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy };
}

function metresBetween(a: GeolocationCoordinates, b: GeolocationCoordinates): number {
  const k = 111_320;
  const dx = (a.longitude - b.longitude) * k * Math.cos((a.latitude * Math.PI) / 180);
  return Math.hypot(dx, (a.latitude - b.latitude) * k);
}

// A fix too rough to stay centred on: wider than this, or older (a
// cached one). The precise one that follows centres the map again.
const ROUGH_M = 100;
const ROUGH_AGE_MS = 30_000;
const isRough = (p: GeolocationPosition) =>
  p.coords.accuracy > ROUGH_M || Date.now() - p.timestamp > ROUGH_AGE_MS;
// How long after a rough centring a precise fix may still centre: a GPS
// starting cold indoors often needs more than 20 s. FlyToUser still skips
// it once the rider has moved the map or opened something.
const REFINE_MS = 60_000;

// Whether a new request asks the rider nothing: the Android app (it has
// its own permission), or the browser keeps the permission as given.
async function askFree(): Promise<boolean> {
  if (isAndroidApp()) return true;
  try {
    const perms = (navigator as Navigator & {
      permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> }
    }).permissions;
    if (!perms?.query) return false;
    return (await perms.query({ name: 'geolocation' as PermissionName })).state === 'granted';
  } catch {
    return false;
  }
}

function stopWatch() {
  if (geo.idleStop) { clearTimeout(geo.idleStop); geo.idleStop = null; }
  if (geo.rewatch) { clearTimeout(geo.rewatch); geo.rewatch = null; }
  if (geo.watchId != null) {
    navigator.geolocation.clearWatch(geo.watchId);
    geo.watchId = null;
  }
}

// Follows the phone as it moves. High accuracy: the low-accuracy
// position on Android is the network one, which can sit still for
// minutes while the rider walks or rides. No timeout, so a slow fix
// isn't an error. A watch keeps running after an error (GPS lost for a
// moment), but in case the browser let it die, no fix within
// REWATCH_MS of one starts it again, where that asks nothing.
function startWatch() {
  if (geo.idleStop) { clearTimeout(geo.idleStop); geo.idleStop = null; }
  if (geo.watchId != null) return;
  geo.watchId = navigator.geolocation.watchPosition(
    (pp) => {
      if (geo.rewatch) { clearTimeout(geo.rewatch); geo.rewatch = null; }
      takeFix(pp);
    },
    (err) => {
      if (err.code === 1) { stopWatch(); return; }
      if (geo.rewatch) return;
      geo.rewatch = setTimeout(() => {
        geo.rewatch = null;
        void askFree().then((free) => {
          if (!free || geo.watchId == null) return;
          stopWatch();
          startWatch();
        });
      }, REWATCH_MS);
    },
    { enableHighAccuracy: true, maximumAge: 5_000 },
  );
}

// The last page showing the position closed. The watch keeps going for
// IDLE_STOP_MS, so a rider switching tabs, lines or vehicles comes back
// to a GPS already locked on instead of one starting cold; with battery
// saver on (lib/powerSave) it stops at once. It stops only where starting
// it again asks nothing.
function stopWatchSoon() {
  if (geo.idleStop) clearTimeout(geo.idleStop);
  geo.idleStop = setTimeout(() => {
    geo.idleStop = null;
    if (geo.users.size > 0) return;
    void askFree().then((free) => { if (free && geo.users.size === 0) stopWatch(); });
  }, savingPower() ? 0 : IDLE_STOP_MS);
}

/**
 * `centreOnOpen`: the map flies to the first fix of the visit (the main
 * map). The line page keeps its view on the route and only shows the dot
 * until the button is tapped.
 */
export function useMyLocation({ centreOnOpen }: { centreOnOpen: boolean }) {
  // Primitive lat/lon (not a {lat,lon} object) so React setState
  // bails on unchanged coordinates from watchPosition.
  const [userLat, setUserLat] = useState<number | null>(null);
  const [userLon, setUserLon] = useState<number | null>(null);
  const userLoc = useMemo<LatLon | null>(
    () => (userLat == null || userLon == null ? null : { lat: userLat, lon: userLon }),
    [userLat, userLon],
  );
  // A fix outside the map's pan limit counts as no position: there is
  // nowhere on the map to put the dot, and nothing near it to rank or
  // frame. Flying "to the user" then shows the whole city (FlyToUser).
  const setUserLoc = (p: LatLon | null) => {
    if (p == null || !inServiceArea(p.lat, p.lon)) { setUserLat(null); setUserLon(null); return; }
    setUserLat(p.lat); setUserLon(p.lon);
  };
  // Bumped to fly the map to the user (FlyToUser).
  const [userVersion, setUserVersion] = useState(0);
  // Bumped only by the locate button (not the centring on open): the
  // camera is then the user's (MapView's FollowApproach stops following).
  const [tapVersion, setTapVersion] = useState(0);
  // The map recentres itself on the first fix of each visit once the
  // permission is already granted — no second tap on the locate button
  // after the very first grant. Only the first fix: later watchPosition
  // updates must not yank the map back while the user is panning.
  const autoCentredRef = useRef(false);
  // When the centring on open used a rough fix: the first precise one
  // within REFINE_MS centres again (FlyToUser still skips it once the
  // rider has moved the map or opened something).
  const roughAtRef = useRef(0);
  const centreOnFirstFix = useCallback(() => {
    if (!centreOnOpen || autoCentredRef.current) return;
    autoCentredRef.current = true;
    if (geo.last && isRough(geo.last)) roughAtRef.current = Date.now();
    setUserVersion((v) => v + 1);
  }, [centreOnOpen]);
  const [locating, setLocating] = useState(false);
  // Why the last tap found nothing, shown for a while (LocateError).
  const [locateError, setLocateError] = useState<LocateFailure | null>(null);
  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showError = (e: LocateFailure) => {
    setLocateError(e);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setLocateError(null), 8_000);
  };
  const geoSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  // Browsers give a position only to https pages (and localhost): the
  // home network's http address can't locate at all.
  const secure = typeof window === 'undefined' || window.isSecureContext !== false;
  // The latest attempt (locate); an older one's late reply only moves
  // the dot.
  const attemptRef = useRef(0);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The attempt waiting for a first fix: the watch's fixes count for it.
  const fixRef = useRef<((p: GeolocationPosition) => void) | null>(null);
  // False once the page is gone, so a fix arriving late starts no watch.
  const aliveRef = useRef(true);

  // A followed position that went quiet: the watch starts again and a
  // one-shot fix is asked for, which is what opening the page does (a
  // restarted watch alone can stay silent for minutes, leaving the dot
  // where the rider was before switching apps). Quietly: no spinner, no
  // flying the map. Only where that asks the rider nothing (askFree).
  const refresh = () => {
    if (!aliveRef.current || geo.watchId == null) return;
    if (Date.now() - geo.lastRefresh < REFRESH_GAP_MS) return;
    geo.lastRefresh = Date.now();
    void askFree().then((free) => {
      if (!free || !aliveRef.current) return;
      stopWatch();
      startWatch();
      navigator.geolocation.getCurrentPosition(
        takeFix,
        (err) => {
          if (err.code === 1) return;
          navigator.geolocation.getCurrentPosition(takeFix, () => {},
            { enableHighAccuracy: false, timeout: 15_000, maximumAge: 30_000 });
        },
        { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 },
      );
    });
  };

  // This page hears the shared watch's fixes (geo). React can run this
  // cleanup and the setup again while the page stays (seen in WebKit), so
  // the setup marks it alive afresh.
  // The position the page last re-rendered for (hear).
  const shownRef = useRef<GeolocationCoordinates | null>(null);
  useEffect(() => {
    aliveRef.current = true;
    const hear = (p: GeolocationPosition) => {
      // The dot follows every fix by itself (UserMarker). The page uses the
      // position for what's near (search ranking, ticket offices, the last
      // line), so it re-renders only every PAGE_STEP_M: a whole map page
      // redrawn once a second on a moving bus made the map stutter.
      const was = shownRef.current;
      if (!was || metresBetween(was, p.coords) >= PAGE_STEP_M) {
        shownRef.current = p.coords;
        setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
      }
      if (roughAtRef.current && !isRough(p)) {
        if (Date.now() - roughAtRef.current < REFINE_MS) setUserVersion((v) => v + 1);
        roughAtRef.current = 0;
      }
      const f = fixRef.current;
      if (f) { fixRef.current = null; f(p); }
    };
    geo.users.add(hear);
    // Back from the background (another app, the screen off), browsers
    // may have paused or dropped the watch. Some don't tell the page it
    // was hidden at all (an app's web view can stay "visible"), so a
    // watch with no fix for STALE_MS is refreshed too.
    // A watch that is still delivering is left alone: restarting it
    // sends some phones' GPS back to a cold start.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - geo.seen > QUIET_MS) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('pageshow', onVisible);
    const staleCheck = setInterval(() => {
      if (document.visibilityState === 'visible' && geo.seen
        && Date.now() - geo.seen > STALE_MS) refresh();
    }, STALE_CHECK_MS);
    return () => {
      aliveRef.current = false;
      geo.users.delete(hear);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('pageshow', onVisible);
      clearInterval(staleCheck);
      if (errorTimer.current) clearTimeout(errorTimer.current);
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      // The next page showing the position takes the watch over.
      if (geo.users.size === 0) stopWatchSoon();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `auto`: the on-open attempt, which fails quietly unless the position
  // is unavailable (Location switched off; the Android app asks about that
  // itself). With `watchNow` it follows the phone from the start, without
  // waiting for the first fix: for when the browser won't ask the rider
  // anything (the permission is given), so two requests can't ask twice.
  // A tap that finds
  // nothing says why (LocateError) and keeps the button for another try:
  // on iPhones and Macs the site can be allowed while the system's own
  // Location Services still refuse Safari, and a first fix can take
  // longer than one try.
  //
  // Each tap starts afresh, even mid-attempt: Safari can leave a request
  // unanswered (an on-open one whose question it never showed), and a
  // tap is a request it does ask about. Whatever the browser does, the
  // spinner stops after LOCATE_WATCHDOG_MS.
  function locate(auto = false, watchNow = false) {
    if (!geoSupported) return;
    if (!secure) {
      if (!auto) showError('insecure');
      return;
    }
    const id = ++attemptRef.current;
    const current = () => id === attemptRef.current && aliveRef.current;
    setLocating(true);
    if (!auto) setLocateError(null);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      if (!current()) return;
      setLocating(false);
      if (!auto) showError('failed');
    }, LOCATE_WATCHDOG_MS);
    const settle = () => {
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      setLocating(false);
    };

    // The first fix, from this attempt or the watch (`hear`).
    let found = false;
    const onSuccess = () => {
      if (aliveRef.current) startWatch();
      if (!current()) return;
      found = true;
      if (fixRef.current === onSuccess) fixRef.current = null;
      settle();
      if (auto) centreOnFirstFix();
      else { autoCentredRef.current = true; roughAtRef.current = 0; setUserVersion((v) => v + 1); setTapVersion((v) => v + 1); }
    };

    let unavailable = false;
    const giveUp = (err: GeolocationPositionError) => {
      // The quick request found the rider already.
      if (!current() || found) return;
      if (fixRef.current === onSuccess) fixRef.current = null;
      settle();
      if (!auto) showError(err.code === 1 ? 'denied' : 'failed');
      else if ((unavailable || err.code === 2) && !isAndroidApp()) showError('failed');
    };
    fixRef.current = onSuccess;
    if (watchNow) startWatch();
    const got = (p: GeolocationPosition) => {
      takeFix(p);
      // Not heard as the newest fix (an older one came first): still the
      // answer to this attempt.
      if (fixRef.current === onSuccess) { fixRef.current = null; onSuccess(); }
    };

    // Try high-accuracy first; on non-permission failures retry coarse
    // before giving up. Some Chromium builds only route the coarse
    // path through their OS resolver.
    navigator.geolocation.getCurrentPosition(
      got,
      (err) => {
        if (err.code === 1) { giveUp(err); return; }
        unavailable = err.code === 2;
        navigator.geolocation.getCurrentPosition(
          got,
          giveUp,
          { enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 },
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
    // Alongside, where it asks nothing more (`watchNow`: allowed already):
    // the network or a recent cached position, usually there within a
    // second while the GPS can take ten or more. Far off ones are dropped.
    // It shows with its accuracy circle and frames that circle (FlyToUser);
    // the GPS fix that follows takes over. Two minutes old was up to a
    // kilometre off for a rider who had just been on a bus.
    if (watchNow) {
      navigator.geolocation.getCurrentPosition(
        (p) => { if (p.coords.accuracy <= 1_500) got(p); },
        () => {},
        { enableHighAccuracy: false, timeout: 5_000, maximumAge: 60_000 },
      );
    }
  }

  // On open, locate right away, as the Android app does: the phone's
  // position is what the map is for. The browser asks first when it has
  // no answer kept (Firefox keeps one only when "remember" was ticked, so
  // waiting for `granted` left the button to tap on every visit). Only a
  // permission already refused skips it. The button stays either way: a
  // tap then says how to allow location (LocateError). Hiding it left
  // iPhone users with a button that vanished when tapped, and no reason.
  //
  // Followed already (from another page, the map or a line): no new
  // request, which Safari asks about again unless the site is allowed
  // for good (aA → Website Settings), on every page opened.
  useEffect(() => {
    if (!geoSupported || !secure) return;
    if (geo.watchId != null) {
      const p = geo.last;
      if (p) {
        shownRef.current = p.coords;
        setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
        centreOnFirstFix();
      } else {
        fixRef.current = () => centreOnFirstFix();
      }
      return;
    }
    if (isAndroidApp()) { locate(true, true); return; }
    const perms = (navigator as Navigator & {
      permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> }
    }).permissions;
    if (!perms?.query) { locate(true); return; }
    let cancelled = false;
    perms.query({ name: 'geolocation' as PermissionName })
      .then((res) => { if (!cancelled && res.state !== 'denied') locate(true, res.state === 'granted'); })
      .catch(() => { if (!cancelled) locate(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoSupported, secure, centreOnFirstFix]);

  /**
   * The locate-me button: fly to the fix we have, or get one. A fix gone
   * quiet is asked for afresh too: where that would ask the rider, it
   * isn't refreshed by itself (refresh), and a tap may ask.
   */
  const onLocateTap = () => {
    if (userLoc && !locating && Date.now() - geo.seen <= STALE_MS) { roughAtRef.current = 0; setUserVersion((v) => v + 1); setTapVersion((v) => v + 1); }
    else locate();
  };

  return {
    userLoc,
    userVersion,
    tapVersion,
    locating,
    canLocate: geoSupported,
    onLocateTap,
    locateError,
  };
}

export type LocateFailure = 'denied' | 'failed' | 'insecure';

// Past this, a locate attempt with no answer counts as failed: both tries'
// timeouts, plus time to answer the browser's question.
const LOCATE_WATCHDOG_MS = 25_000;
// A watch that errored and then gave no fix for this long is started again.
const REWATCH_MS = 15_000;
// A followed position with no fix for this long is refreshed (refresh),
// checked this often, and refreshed at most once per REFRESH_GAP_MS.
const STALE_MS = 30_000;
const STALE_CHECK_MS = 5_000;
const REFRESH_GAP_MS = 5_000;
// Back on the page (focus, visible), a watch quiet for this long is
// refreshed; one still delivering is left running.
const QUIET_MS = 10_000;
// The watch keeps running this long after the last page showing the
// position closed (stopWatchSoon).
const IDLE_STOP_MS = 120_000;
// A fix much rougher than the last good one is skipped for this long
// after it (takeFix).
const WORSE_HOLD_MS = 30_000;
// The page re-renders for a move of at least this much (useMyLocation's
// hear); the dot itself follows every fix.
const PAGE_STEP_M = 20;

// What a tap on the locate button that found nothing says, at the top of
// the screen. A refusal points at the setting that refuses: on Apple
// devices that is mostly the system's Location Services for Safari, not
// the site's permission.
export function LocateError({ error }: { error: LocateFailure | null }) {
  const t = useT();
  if (!error) return null;
  const ua = navigator.userAgent;
  const apple = phoneOs() === 'ios' ? 'ios'
    : /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua) ? 'mac'
      : null;
  const text = error === 'insecure'
    ? t('Location works only on the app’s https address.')
    : error === 'failed'
    ? t('Couldn’t find your location. Check that Location is on, then try again.')
    : apple === 'ios'
      ? t('Location is blocked. Turn on Settings › Privacy & Security › Location Services › Safari Websites, then allow this site.')
      : apple === 'mac'
        ? t('Location is blocked. Turn on Safari in System Settings › Privacy & Security › Location Services, then allow this site.')
        : t('Location is blocked. Allow it for this site in the browser’s settings.');
  return (
    <div
      role="alert"
      className="
        fixed left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top)+5rem)] z-[1100]
        w-max max-w-[calc(100%-2rem)] rounded-2xl px-4 py-2.5
        bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        shadow-[var(--shadow-pop)]
        text-[13px] leading-snug text-[color:var(--color-text-1)]
      "
    >
      {text}
    </div>
  );
}

// The blue dot. It hears the fixes itself (geo.dots) and is only moved,
// never rebuilt: a new marker per fix restarted its pulse every second and
// re-rendered the whole page around it. A rough fix (network, cached)
// shows how far off it may be as a circle.
export function UserMarker() {
  const map = useMap();
  useEffect(() => {
    const icon = L.divIcon({ html: DOT_HTML, className: '', iconSize: [18, 18], iconAnchor: [9, 9] });
    let marker: L.Marker | null = null;
    let halo: L.Circle | null = null;
    const show = () => {
      const f = latestFix();
      if (!f) { marker?.remove(); halo?.remove(); marker = halo = null; return; }
      const at: L.LatLngExpression = [f.lat, f.lon];
      if (!marker) marker = L.marker(at, { icon, interactive: false, keyboard: false }).addTo(map);
      else marker.setLatLng(at);
      if (f.accuracy >= HALO_MIN_M) {
        if (!halo) {
          halo = L.circle(at, {
            radius: f.accuracy, interactive: false, weight: 1,
            color: '#5DD3FA', opacity: 0.5, fillColor: '#5DD3FA', fillOpacity: 0.1,
          }).addTo(map);
        } else halo.setLatLng(at).setRadius(f.accuracy);
      } else if (halo) { halo.remove(); halo = null; }
    };
    show();
    geo.dots.add(show);
    return () => { geo.dots.delete(show); marker?.remove(); halo?.remove(); };
  }, [map]);
  return null;
}

// Below this, the fix's accuracy circle would hide under the dot.
const HALO_MIN_M = 30;
const DOT_HTML = `
      <div style="
        position: relative; width: 18px; height: 18px;
        display: flex; align-items: center; justify-content: center;
      ">
        <div style="
          width: 18px; height: 18px;
          border-radius: 50%;
          background: rgba(93, 211, 250, 0.25);
          animation: opentb-pulse 1.8s ease-out infinite;
        "></div>
        <div style="
          position: absolute;
          width: 12px; height: 12px;
          border-radius: 50%;
          background: #5DD3FA;
          border: 2px solid #ECEEF2;
          box-shadow: 0 0 0 1px #1c2027, 0 2px 6px rgba(0,0,0,0.5);
        "></div>
      </div>
      <style>
        @keyframes opentb-pulse {
          0% { transform: scale(0.6); opacity: 0.7; }
          80% { transform: scale(1.8); opacity: 0; }
          100% { transform: scale(1.8); opacity: 0; }
        }
      </style>
    `;

// Fires a one-shot map flight each time `version` changes: the locate
// button, or the centring on open. It flies to the newest fix (geo), not
// to a position the page re-renders for, so it never lands on one a few
// fixes old.
//
// Every bump follows a GPS fix, so no position at that moment means the
// fix fell outside the service area: the map then shows the whole city,
// centred, one step in from the furthest zoom out. A rough fix frames its
// accuracy circle instead of zooming in on a spot that may be a street or
// two off; the precise fix that follows centres again (useMyLocation).
//
// The centring on open (a bump without `tapVersion`) is skipped when the
// fix came late: the rider has already moved the map, or has something
// open (`busy`: a stop, a vehicle, a ticket office). The dot still shows.
export function FlyToUser({ version, tapVersion = 0, busy = false }: {
  version: number; tapVersion?: number; busy?: boolean;
}) {
  const map = useMap();
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const lastVersion = useRef(version);
  const lastTap = useRef(tapVersion);
  // Any touch, drag, wheel or key on the map before the first fix.
  const touched = useRef(false);
  useEffect(() => {
    const el = map.getContainer();
    const mark = () => { touched.current = true; };
    const kinds = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
    kinds.forEach((k) => el.addEventListener(k, mark, { passive: true }));
    return () => kinds.forEach((k) => el.removeEventListener(k, mark));
  }, [map]);
  useEffect(() => {
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    const tapped = tapVersion !== lastTap.current;
    lastTap.current = tapVersion;
    if (!tapped && (busyRef.current || touched.current)) return;
    const p = latestFix();
    if (!p) {
      map.flyTo(BUCHAREST_CENTER, map.getMinZoom() + 1, { duration: 0.8 });
      return;
    }
    if (p.accuracy > ROUGH_M) map.flyToBounds(L.latLng(p.lat, p.lon).toBounds(p.accuracy * 2), { maxZoom: 16, duration: 0.8 });
    else map.flyTo([p.lat, p.lon], 16, { duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, map]);
  return null;
}

export function CrosshairIcon({ spinning = false }: { spinning?: boolean }) {
  return (
    <svg
      width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden
      className={spinning ? 'animate-spin' : undefined}
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}
