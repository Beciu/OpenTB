import type { CatalogVehicle } from '../api';
import type { Route } from '../types';

// The map's search box also finds vehicles by their fleet number (the
// number painted on the vehicle), from the server's vehicle catalog.

const MAX_VEHICLES = 5;

// The fleet number typed, as the catalog writes it ("0042" is 42), or
// null when the text isn't one: stop names never are.
export function fleetQuery(text: string): string | null {
  const q = text.trim().replace(/^#/, '');
  return /^\d{1,5}$/.test(q) ? String(Number(q)) : null;
}

// Vehicles whose number starts with the one typed: that exact number
// first, then the ones running now, then the shortest numbers.
export function matchVehicles(all: CatalogVehicle[], text: string): CatalogVehicle[] {
  const q = fleetQuery(text);
  if (!q) return [];
  return all
    .filter((v) => v.fleet.startsWith(q))
    .sort((a, b) => Number(b.fleet === q) - Number(a.fleet === q)
      || Number(b.live) - Number(a.live)
      || a.fleet.length - b.fleet.length
      || a.fleet.localeCompare(b.fleet))
    .slice(0, MAX_VEHICLES);
}

// The route of a line number ("N117"), for opening the line's page.
export function routeForLine(routes: Route[], line: string | null): Route | undefined {
  if (!line) return undefined;
  const name = line.trim().toUpperCase();
  return routes.find((r) => r.route_short_name.toUpperCase() === name);
}

/**
 * The line page's answer to ?vehicle=<fleet> (from the map's search):
 * 'wait' until the line (`live`: whether it shows live vehicles, null
 * before it loads) and its vehicles are in; then the vehicle, or
 * 'missing' when it isn't running on this line, or the line shows no
 * live vehicles at all (a group of lines).
 */
export function vehicleFromUrl<V extends { fleet: string }>(fleet: string, vehicles: V[] | null, live: boolean | null): V | 'missing' | 'wait' {
  if (live === false) return 'missing';
  if (live === null || !vehicles) return 'wait';
  return vehicles.find((v) => v.fleet === fleet) ?? 'missing';
}
