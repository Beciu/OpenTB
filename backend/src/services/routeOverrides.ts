// GTFS-load route overrides. M5 is published by TPBI as one Y-branched
// row but rendered as two services everywhere else, so we split it into
// two synthetic routes during ingest. Adding another split is additive
// here — no code changes elsewhere.

export type SplitBranch = {
  // Synthetic GTFS route_id for the branch. Stable string so the
  // frontend's URL-routing parameter doesn't churn.
  routeId: string;
  shortName: string;
  longName: string;
  shapeIds: string[];
  headsigns?: string[];
  infoStbNames?: string[];
  alertAliases?: string[];
};

export type RouteSplit = {
  sourceRouteId: string;
  branches: SplitBranch[];
};

export const ROUTE_SPLITS: RouteSplit[] = [
  {
    sourceRouteId: '999', // GTFS M5
    branches: [
      {
        routeId: 'M5_RD',
        shortName: 'M5 → Râul Doamnei',
        longName: 'Eroilor 2 - Râul Doamnei',
        // ERORD = Eroilor → Râul Doamnei (outbound, dir 0)
        // RDERO = Râul Doamnei → Eroilor (inbound, dir 1)
        shapeIds: ['ERORD', 'RDERO'],
        infoStbNames: ['M5 - Raul Doamnei - Eroilor 2'],
        alertAliases: ['M5'],
      },
      {
        routeId: 'M5_VI',
        shortName: 'M5 → Valea Ialomiței',
        longName: 'Eroilor 2 - Valea Ialomiței',
        shapeIds: ['EROVI', 'VIERO'],
        // The 2 trips with headsign "Valea Ialomiței" but no shape_id
        // (data quality issue) get caught by the headsign fallback.
        headsigns: ['Valea Ialomiței'],
        infoStbNames: ['M5 - Valea Ialomitei - Eroilor 2'],
        alertAliases: ['M5'],
      },
    ],
  },
];

// Reverse-lookup helpers used by other services.

export function infoStbNameToOurShortName(): Map<string, string> {
  const m = new Map<string, string>();
  for (const split of ROUTE_SPLITS) {
    for (const b of split.branches) {
      for (const n of b.infoStbNames ?? []) m.set(n, b.shortName);
    }
  }
  return m;
}

export function alertAliasesByRouteId(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const split of ROUTE_SPLITS) {
    for (const b of split.branches) {
      if (b.alertAliases?.length) m.set(b.routeId, [...b.alertAliases]);
    }
  }
  return m;
}

export function sourceRouteIds(): Set<string> {
  const s = new Set<string>();
  for (const split of ROUTE_SPLITS) s.add(split.sourceRouteId);
  return s;
}

// Apply splits to the in-memory routes + trips arrays before they're
// written to the DB. Mutates both arrays in place.
//
//   - removes each rule.sourceRouteId row from `routes`
//   - appends one branch row per rule.branches (inheriting color/type
//     from the source so the visual identity stays consistent)
//   - reassigns trips to the branch route_id whose shape/headsign matches
//
// Trips that don't match any branch (shouldn't happen with well-formed
// rules) are left unchanged and will dangle, surfacing as orphans the
// next time someone audits the routes/trips relationship.
export function applyRouteSplits<R extends {
  routeId: string;
  routeShortName: string;
  routeLongName: string;
  routeColor: string;
  routeType: string;
}, T extends {
  routeId: string;
  shapeId: string | null;
  headsign: string | null;
}>(routes: R[], trips: T[]): { routesAdded: number; tripsReassigned: number } {
  let routesAdded = 0;
  let tripsReassigned = 0;

  for (const split of ROUTE_SPLITS) {
    const sourceIdx = routes.findIndex((r) => r.routeId === split.sourceRouteId);
    if (sourceIdx === -1) continue;
    const source = routes[sourceIdx];

    const shapeToBranch = new Map<string, SplitBranch>();
    const headsignToBranch = new Map<string, SplitBranch>();
    for (const b of split.branches) {
      for (const sid of b.shapeIds) shapeToBranch.set(sid, b);
      for (const hs of b.headsigns ?? []) headsignToBranch.set(hs, b);
    }

    routes.splice(sourceIdx, 1);
    for (const b of split.branches) {
      routes.push({
        ...source,
        routeId: b.routeId,
        routeShortName: b.shortName,
        routeLongName: b.longName,
      });
      routesAdded++;
    }

    for (const t of trips) {
      if (t.routeId !== split.sourceRouteId) continue;
      const byShape = t.shapeId ? shapeToBranch.get(t.shapeId) : undefined;
      const branch = byShape ?? (t.headsign ? headsignToBranch.get(t.headsign) : undefined);
      if (branch) {
        t.routeId = branch.routeId;
        tripsReassigned++;
      }
    }
  }

  return { routesAdded, tripsReassigned };
}
