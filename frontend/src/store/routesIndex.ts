// Lazy app-wide cache of /api/routes. Lookup by short_name or alert_alias
// (so an alert tagged "M5" resolves to the first M5 branch).

import { useEffect, useState } from 'react';
import { fetchRoutes } from '../api';
import type { Route } from '../types';

let cache: Route[] | null = null;
let inflight: Promise<Route[]> | null = null;

async function loadRoutes(): Promise<Route[]> {
  if (cache) return cache;
  if (!inflight) {
    inflight = fetchRoutes()
      .then((rs) => { cache = rs; return rs; })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export type RoutesIndex = {
  ready: boolean;
  routes: Route[];
  /** Resolve a short_name (or alert_alias) to the matching Route. */
  byName(name: string | null | undefined): Route | null;
};

export function useRoutesIndex(): RoutesIndex {
  const [routes, setRoutes] = useState<Route[]>(cache ?? []);
  const [ready, setReady] = useState<boolean>(cache !== null);

  useEffect(() => {
    if (cache) return;
    let cancelled = false;
    loadRoutes()
      .then((rs) => { if (!cancelled) { setRoutes(rs); setReady(true); } })
      .catch(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, []);

  const byName = (name: string | null | undefined): Route | null => {
    if (!name) return null;
    for (const r of routes) {
      if (r.route_short_name === name) return r;
    }
    for (const r of routes) {
      if (r.alert_aliases.includes(name)) return r;
    }
    return null;
  };

  return { ready, routes, byName };
}
