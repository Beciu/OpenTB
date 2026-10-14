import { fetchMovedStops } from '../api';
import { useFavourites } from './favourites';
import { useSettings } from '../store';
import type { Stop } from '../types';

// The map's bus, tram and trolleybus stops are info.stb's own, so a stop
// saved under an old GTFS id ("PV2_6047") is now another id ("12386").
// Once the stop list is in: whatever was saved under an id it lacks
// moves to the stop that replaced it — favourites, stop groups, stop
// notifications and recent searches. The server moves its copy of the
// followed stops itself.
const RECENT_KEY = 'opentb-recent-stops';

function savedIds(): string[] {
  const fav = useFavourites.getState();
  const ids = [...fav.ids, ...fav.groups.flatMap((g) => g.stopIds), ...Object.keys(useSettings.getState().notifyStops)];
  try {
    const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    if (Array.isArray(recent)) ids.push(...recent.filter((x): x is string => typeof x === 'string'));
  } catch { /* no history */ }
  return ids;
}

const unique = (ids: string[]) => [...new Set(ids)];

export async function moveSavedStops(stops: Stop[]): Promise<void> {
  const known = new Set(stops.map((s) => s.stop_id));
  if (savedIds().every((id) => known.has(id))) return;
  let moved: Record<string, string>;
  try { moved = await fetchMovedStops(); } catch { return; }
  const to = (id: string) => moved[id] ?? id;
  if (!savedIds().some((id) => id in moved)) return;

  useFavourites.setState((s) => ({
    ids: unique(s.ids.map(to)),
    groups: s.groups.map((g) => ({ ...g, stopIds: unique(g.stopIds.map(to)) })),
  }));
  useSettings.setState((s) => {
    const notifyStops: typeof s.notifyStops = {};
    for (const [id, n] of Object.entries(s.notifyStops)) notifyStops[to(id)] ??= n;
    return { notifyStops };
  });
  try {
    const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    if (Array.isArray(recent)) localStorage.setItem(RECENT_KEY, JSON.stringify(unique(recent.map((x) => (typeof x === 'string' ? to(x) : x)))));
  } catch { /* no history */ }
}
