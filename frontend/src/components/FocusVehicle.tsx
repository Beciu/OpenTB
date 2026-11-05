import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';

// A vehicle picked in an arrivals panel (the map page's and the line
// page's): the map flies to it, close up and in the middle of the room the
// panel leaves, and keeps it there as it moves, until the rider drags.
const FOCUS_VEHICLE_ZOOM = 18;
export function FocusVehicle({ target, sheetFolded }: { target: { key: number; lat: number; lon: number }; sheetFolded: boolean }) {
  const map = useMap();
  const flown = useRef<number | null>(null);
  const userMoved = useRef(false);
  // A pan for the vehicle's next position would cut the first flight
  // short, far from the vehicle: they wait for it to land.
  const flying = useRef(false);
  useEffect(() => {
    const take = () => { userMoved.current = true; };
    map.on('dragstart', take);
    return () => { map.off('dragstart', take); };
  }, [map]);
  const { key, lat, lon } = target;
  useEffect(() => {
    const first = flown.current !== key;
    if (first) { flown.current = key; userMoved.current = false; }
    if (userMoved.current || (!first && flying.current)) return;
    // On phones the panel covers the bottom of the map: the vehicle goes
    // to the middle of what is left above it.
    const sheetPx = map.getSize().x < 768 ? (sheetFolded ? 84 : Math.round(window.innerHeight * 0.6)) : 0;
    const zoom = first ? Math.min(FOCUS_VEHICLE_ZOOM, map.getMaxZoom()) : map.getZoom();
    const centre = map.unproject(map.project([lat, lon], zoom).add([0, sheetPx / 2]), zoom);
    if (first) {
      flying.current = true;
      map.once('moveend', () => { flying.current = false; });
      map.flyTo(centre, zoom, { duration: 0.8 });
    } else map.panTo(centre, { animate: true, duration: 0.6 });
  }, [map, key, lat, lon, sheetFolded]);
  return null;
}
