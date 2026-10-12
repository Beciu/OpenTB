import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { BUCHAREST_CENTER, inServiceArea } from './mapConfig';
import { isAndroidApp } from '../lib/androidApp';

// The phone's position on a map: the blue dot, the locate-me button's
// icon, and the state behind them. Shared by the map and line pages.

export type LatLon = { lat: number; lon: number };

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
  // The map recentres itself on the first fix of each visit once the
  // permission is already granted — no second tap on the locate button
  // after the very first grant. Only the first fix: later watchPosition
  // updates must not yank the map back while the user is panning.
  const autoCentredRef = useRef(false);
  const centreOnFirstFix = useCallback(() => {
    if (!centreOnOpen || autoCentredRef.current) return;
    autoCentredRef.current = true;
    setUserVersion((v) => v + 1);
  }, [centreOnOpen]);
  const [locating, setLocating] = useState(false);
  // True once we know geolocation can't deliver — permission denied or
  // the API exists but the platform has no location provider.
  const [geoUnavailable, setGeoUnavailable] = useState(false);
  const geoSupported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  const watchIdRef = useRef<number | null>(null);

  const watch = () => {
    if (watchIdRef.current != null) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pp) => setUserLoc({ lat: pp.coords.latitude, lon: pp.coords.longitude }),
      () => undefined,
      { enableHighAccuracy: false, maximumAge: 30_000, timeout: 10_000 },
    );
  };

  // Clean up any watch on unmount.
  useEffect(() => () => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  // `auto`: the on-open attempt in the app. Only a refusal hides the
  // button then; GPS off or slow leaves it for a tap later.
  function locate(auto = false) {
    if (!geoSupported) return;
    setLocating(true);

    const onSuccess = (p: GeolocationPosition) => {
      setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
      if (auto) centreOnFirstFix();
      else { autoCentredRef.current = true; setUserVersion((v) => v + 1); }
      setLocating(false);
      watch();
    };

    const giveUp = () => {
      setLocating(false);
      if (!auto) setGeoUnavailable(true);
    };

    // Try high-accuracy first; on non-permission failures retry coarse
    // before giving up. Some Chromium builds only route the coarse
    // path through their OS resolver.
    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err.code === 1) {
          setLocating(false);
          setGeoUnavailable(true);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          giveUp,
          { enableHighAccuracy: false, timeout: 8_000, maximumAge: 60_000 },
        );
      },
      { enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000 },
    );
  }

  // Up-front: probe permissions to decide whether to show the locate-me
  // button without prompting. We only fetch a position when permission
  // is already `granted` (no OS prompt); `prompt` keeps the button alive
  // so the user can grant permission via their first click. Also
  // silently verify granted permissions actually deliver — some browsers
  // expose the API without a provider and every call would otherwise
  // just time out.
  useEffect(() => {
    if (!geoSupported) return;
    // The Android app asks for location on open: Android's own prompt
    // guards it, and the phone's position is what the app is for. A
    // plain browser only locates without a tap once already allowed.
    if (isAndroidApp()) { locate(true); return; }
    const perms = (navigator as Navigator & {
      permissions?: { query: (d: { name: PermissionName }) => Promise<PermissionStatus> }
    }).permissions;
    if (!perms?.query) return;
    let cancelled = false;
    let status: PermissionStatus | null = null;
    let detachListener: (() => void) | null = null;
    perms.query({ name: 'geolocation' as PermissionName }).then((res) => {
      if (cancelled) return;
      status = res;
      const onChange = () => {
        if (cancelled) return;
        if (res.state === 'denied') setGeoUnavailable(true);
        else if (res.state === 'granted') setGeoUnavailable(false);
      };
      if (typeof res.addEventListener === 'function') {
        res.addEventListener('change', onChange);
        detachListener = () => res.removeEventListener('change', onChange);
      }

      if (res.state === 'denied') {
        setGeoUnavailable(true);
      } else if (res.state === 'granted') {
        navigator.geolocation.getCurrentPosition(
          (p) => {
            if (cancelled) return;
            setUserLoc({ lat: p.coords.latitude, lon: p.coords.longitude });
            centreOnFirstFix();
            watch();
          },
          () => {
            if (cancelled) return;
            setGeoUnavailable(true);
          },
          { enableHighAccuracy: false, timeout: 4_000, maximumAge: 60_000 },
        );
      }
      // state === 'prompt' → leave button visible, await user click.
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      if (detachListener) detachListener();
      if (status) status.onchange = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoSupported, centreOnFirstFix]);

  /** The locate-me button: fly to the fix we have, or get one. */
  const onLocateTap = () => {
    if (userLoc && !locating) setUserVersion((v) => v + 1);
    else locate();
  };

  return {
    userLoc,
    userVersion,
    locating,
    canLocate: geoSupported && !geoUnavailable,
    onLocateTap,
  };
}

export function UserMarker({ pos }: { pos: LatLon | null | undefined }) {
  const map = useMap();
  const ref = useRef<L.Marker | null>(null);
  useEffect(() => {
    if (!pos) return;
    const html = `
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
    const icon = L.divIcon({ html, className: '', iconSize: [18, 18], iconAnchor: [9, 9] });
    if (!ref.current) {
      ref.current = L.marker([pos.lat, pos.lon], { icon, interactive: false }).addTo(map);
    } else {
      ref.current.setLatLng([pos.lat, pos.lon]);
      ref.current.setIcon(icon);
    }
    return () => {
      if (ref.current) {
        map.removeLayer(ref.current);
        ref.current = null;
      }
    };
  }, [pos, map]);
  return null;
}

// Fires a one-shot map.flyTo each time `version` changes — i.e. each
// time the user presses the locate-me button. Deliberately does NOT
// depend on `pos` in the effect deps array, because pos updates several
// times per second from navigator.geolocation.watchPosition: depending
// on it would re-fire the flyTo on every GPS reading, locking the map
// to the user's location and dragging it back whenever they panned
// away. The ref keeps pos current without making it a trigger.
//
// Every bump follows a GPS fix, so no position at that moment means the
// fix fell outside the service area (useMyLocation drops those): the map
// then shows the whole city, centred, one step in from the furthest zoom
// out.
export function FlyToUser({ pos, version }: { pos: LatLon | null | undefined; version: number }) {
  const map = useMap();
  const posRef = useRef(pos);
  posRef.current = pos;
  const lastVersion = useRef(version);
  useEffect(() => {
    if (version === lastVersion.current) return;
    lastVersion.current = version;
    const p = posRef.current;
    if (!p) {
      map.flyTo(BUCHAREST_CENTER, map.getMinZoom() + 1, { duration: 0.8 });
      return;
    }
    map.flyTo([p.lat, p.lon], 16, { duration: 0.8 });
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
