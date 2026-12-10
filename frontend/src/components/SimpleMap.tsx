// Simple mode's map (SimpleHome). Kept plain on purpose: the stops, where
// you are and, opened from a stop, the buses coming to it with their line
// numbers and the road they take to it. No search bar, no badges, no
// tickets: one tap on a stop opens its times in big letters.
import { useEffect, useMemo, useState } from 'react';
import { MapView, type FocusTarget } from './MapView';
import { approachingFor } from './ApproachingVehiclesLayer';
import { useMyLocation } from './MyLocation';
import { useRouteShapes } from '../lib/routeShapes';
import type { Translate } from '../lib/i18n';
import type { Station } from '../lib/stopSearch';
import type { ArrivalLine, Stop } from '../types';

export type SimplePlace = { title: string; stopIds: string[] };

const NO_LINES: ArrivalLine[] = [];
const NO_GROUPS: { stopId: string; lines: ArrivalLine[] }[] = [];
// Tapping a bus does nothing here: its line number is on it already.
const ignore = () => {};
// The next 2 of each line, so the map doesn't fill up with buses.
const PER_LINE = 2;

export function SimpleMap({ stops, stations, place, lines, perStop = NO_GROUPS, onPick, onBack, t }: {
  stops: Stop[];
  stations: Station[];
  // Opened from a stop: that stop and the buses coming to it.
  place?: SimplePlace;
  lines?: ArrivalLine[];
  // The same lines under the stop each came from: a bus's path ends at its own stop.
  perStop?: { stopId: string; lines: ArrivalLine[] }[];
  onPick: (p: SimplePlace) => void;
  onBack: () => void;
  t: Translate;
}) {
  const { userLoc, userVersion, tapVersion, canLocate, onLocateTap } = useMyLocation({ centreOnOpen: !place });
  const mine = useMemo(
    () => (place ? stops.filter((s) => place.stopIds.includes(s.stop_id)) : []),
    [stops, place],
  );
  // Each of the station's stops with the buses coming to it; the first with
  // any leads (the camera follows it), the others are drawn the same way.
  const approaches = useMemo(() => perStop.flatMap((g) => {
    const s = mine.find((x) => x.stop_id === g.stopId);
    const vehicles = s ? approachingFor(g.lines, PER_LINE) : [];
    return s && vehicles.length ? [{ stopId: g.stopId, stop: { lat: s.stop_lat, lon: s.stop_lon }, vehicles }] : [];
  }), [perStop, mine]);
  const lead = approaches[0] ?? null;
  const others = useMemo(() => approaches.slice(1), [approaches]);
  const anyVehicles = approaches.length > 0;
  const { getShape, shapesVersion } = useRouteShapes(lines ?? NO_LINES, !!lines);
  const focus = useMemo<FocusTarget | null>(() => {
    if (!mine.length) return null;
    const lats = mine.map((s) => s.stop_lat), lons = mine.map((s) => s.stop_lon);
    return { key: 1, clear: 'none', bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]] };
  }, [mine]);
  // From the home screen: the streets around you, close enough to see each
  // stop on its own, once your place is known (the whole city in bubbles
  // until then).
  const [near, setNear] = useState<FocusTarget | null>(null);
  useEffect(() => {
    if (place || near || !userLoc) return;
    const { lat, lon } = userLoc;
    setNear({ key: 2, clear: 'none', bounds: [[lat - 0.004, lon - 0.006], [lat + 0.004, lon + 0.006]] });
  }, [place, near, userLoc]);
  // A tapped stop opens its whole station, as "Find a stop" does.
  const pick = (s: Stop) => {
    const st = stations.find((x) => x.stops.some((y) => y.stop_id === s.stop_id));
    onPick(st ? { title: st.name, stopIds: st.stops.map((y) => y.stop_id) } : { title: s.stop_name, stopIds: [s.stop_id] });
  };

  return (
    <div className="fixed inset-0 z-[1000] flex flex-col bg-[color:var(--color-canvas)] text-[color:var(--color-text-1)]">
      <div className="shrink-0 px-4 pt-[max(12px,env(safe-area-inset-top))] pb-3 flex items-center gap-3">
        <button type="button" onClick={onBack}
          className="shrink-0 min-h-[60px] px-6 rounded-2xl border-2 border-[color:var(--color-line)] text-[21px] font-semibold">
          ‹ {t('Back')}
        </button>
        <h1 className="min-w-0 text-[24px] font-bold leading-tight line-clamp-2">{place ? place.title : t('Map')}</h1>
      </div>
      <div className="relative flex-1 min-h-0">
        <MapView
          stops={stops}
          selectedId={mine[0]?.stop_id ?? null}
          groupIds={place?.stopIds}
          onSelect={pick}
          flyToUserVersion={userVersion}
          locateTapVersion={tapVersion}
          focusTarget={place ? focus : near}
          followKey={1}
          sheetFolded
          approachingVehicles={lead?.vehicles}
          otherApproaches={others}
          onApproachingVehicleSelect={ignore}
          getShape={getShape}
          shapesVersion={shapesVersion}
          selectedStopLatLon={lead?.stop ?? (mine[0] ? { lat: mine[0].stop_lat, lon: mine[0].stop_lon } : null)}
        />
      </div>
      <div className="shrink-0 px-4 pt-3 pb-[max(16px,env(safe-area-inset-bottom))] space-y-3">
        <p className="text-[19px] leading-snug">
          {place
            ? (anyVehicles
                ? t('The buses coming to this stop, with their line number. They move on their own.')
                : t('No bus coming to this stop has a live position right now.'))
            : t('Tap a stop to see when the buses come.')}
        </p>
        {canLocate && (
          <button type="button" onClick={onLocateTap}
            className="w-full min-h-[60px] rounded-2xl border-2 border-[color:var(--color-line)] text-[20px] font-semibold">
            📍 {t('Show where I am')}
          </button>
        )}
      </div>
    </div>
  );
}
