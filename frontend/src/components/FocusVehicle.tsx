import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import { isZooming, placeIn, vehicleOnMap } from './vehicleDrive';

// A vehicle picked in an arrivals panel (the map page's and the line
// page's): the map flies to it, close up and in the middle of the room the
// panel leaves, and keeps it there as it moves, until the rider drags.
const FOCUS_VEHICLE_ZOOM = 18;
// A driving vehicle is followed in steps this long, each to where it will
// be by then.
const FOLLOW_MS = 2500;
export function FocusVehicle({ target, sheetFolded }: { target: { key: number; fleet: string; lat: number; lon: number }; sheetFolded: boolean }) {
  const map = useMap();
  const flown = useRef<number | null>(null);
  const userMoved = useRef(false);
  // A pan for the vehicle's next position would cut the first flight
  // short, far from the vehicle: they wait for it to land.
  const flying = useRef(false);
  // The next step of the following; one at a time, none once this is gone.
  const next = useRef<ReturnType<typeof setTimeout>>(undefined);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; clearTimeout(next.current); };
  }, []);
  useEffect(() => {
    const take = () => { userMoved.current = true; };
    map.on('dragstart', take);
    return () => { map.off('dragstart', take); };
  }, [map]);
  const { key, fleet, lat, lon } = target;
  useEffect(() => {
    const first = flown.current !== key;
    if (first) { flown.current = key; userMoved.current = false; }
    if (userMoved.current || (!first && flying.current)) return;
    // On phones the panel covers the bottom of the map: the vehicle goes
    // to the middle of what is left above it.
    const sheetPx = map.getSize().x < 768 ? (sheetFolded ? 84 : Math.round(window.innerHeight * 0.6)) : 0;
    const centre = (at: L.LatLngExpression, zoom = map.getZoom()) => map.unproject(map.project(at, zoom).add([0, sheetPx / 2]), zoom);
    const marker = vehicleOnMap(map, fleet);
    const follow = () => {
      clearTimeout(next.current);
      if (userMoved.current || gone.current) return;
      if (isZooming(map)) { next.current = setTimeout(follow, 300); return; }
      const { at, driving } = marker ? placeIn(marker, FOLLOW_MS) : { at: L.latLng(lat, lon), driving: false };
      map.panTo(centre(at), { animate: true, duration: driving ? FOLLOW_MS / 1000 : 0.6, easeLinearity: driving ? 1 : 0.25 });
      if (driving) next.current = setTimeout(follow, FOLLOW_MS);
    };
    if (first) {
      const zoom = Math.min(FOCUS_VEHICLE_ZOOM, map.getMaxZoom());
      flying.current = true;
      const landed = () => { flying.current = false; if (marker && placeIn(marker, 0).driving) follow(); };
      map.once('moveend', landed);
      map.flyTo(centre(marker?.getLatLng() ?? [lat, lon], zoom), zoom, { duration: 0.8 });
    } else follow();
  }, [map, key, fleet, lat, lon, sheetFolded]);
  return null;
}
