// Populates routes.info_stb_line_id + routes.operator from info.stb.ro/lines.
// Matching: short_name within a class bucket; multiple ids for one row
// are kept (e.g. M5_RD/M5_VI used to share, no longer after the split).
// Idempotent. On upstream failure we log and skip — never blank an
// existing mapping.

import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import { fetchLines, type LineInfo } from './stbInfo.js';
import { classifyInfoStbType, classifyRouteType, type VehicleClass } from './dataPolicy.js';
import { infoStbNameToOurShortName } from './routeOverrides.js';
import { log } from '../log.js';

function bucket(cls: VehicleClass): string {
  // info.stb.ro doesn't disambiguate "trolleybus 84" vs "bus 84" by name,
  // so we match within a class bucket. Metro/rail are matched separately
  // because they share the M-prefix naming with no overlap risk.
  return cls;
}

export async function syncRoutesToInfoStb(): Promise<void> {
  const t0 = Date.now();
  let lines: LineInfo[];
  try {
    lines = await fetchLines();
  } catch (err) {
    log.warn('info.stb.ro /lines fetch failed; skipping routes mapping', { err: String(err) });
    return;
  }

  // Some upstream line names don't match our route_short_name verbatim —
  // notably M5's two branches, where info.stb.ro uses "M5 - Raul Doamnei
  // - Eroilor 2" and our routes table has "M5 → Râul Doamnei". The
  // override map translates upstream names into the matching short_name.
  const aliases = infoStbNameToOurShortName();

  // Build name → list of internal ids per class. The keying name is what
  // we'll look up against route_short_name, so apply the alias map first.
  const byName = new Map<string, { ids: number[]; operator: string }>();
  for (const L of lines) {
    const cls = classifyInfoStbType(L.type);
    const matchName = aliases.get(L.name) ?? L.name;
    const key = `${bucket(cls)}|${matchName}`;
    const slot = byName.get(key) ?? { ids: [], operator: L.operator };
    slot.ids.push(L.id);
    if (!slot.operator && L.operator) slot.operator = L.operator;
    byName.set(key, slot);
  }

  const dbRoutes = await db
    .select({
      routeId: routesTable.routeId,
      routeShortName: routesTable.routeShortName,
      routeType: routesTable.routeType,
      currentLineId: routesTable.infoStbLineId,
      currentOperator: routesTable.operator,
    })
    .from(routesTable);

  let matched = 0;
  let unmatched = 0;
  let ambiguous = 0;
  let skippedMetro = 0;
  for (const r of dbRoutes) {
    const cls = classifyRouteType(r.routeType);

    // Metro / rail classes are GTFS-only by policy — TPBI's GTFS
    // carries the full schedule + shapes for them, and info.stb's
    // metro/rail data was sparser and used a disjoint stop_id
    // namespace. Force info_stb_line_id to NULL here so handlers
    // dispatch them down the mode-B (GTFS) path automatically. Any
    // mapping from a previous run gets wiped on this pass.
    if (cls === 'metro' || cls === 'rail') {
      if (r.currentLineId != null || r.currentOperator != null) {
        await db
          .update(routesTable)
          .set({ infoStbLineId: null, operator: null })
          .where(eq(routesTable.routeId, r.routeId));
      }
      skippedMetro++;
      continue;
    }

    const key = `${bucket(cls)}|${r.routeShortName}`;
    const slot = byName.get(key);

    // Pick the first info.stb id for this name. info.stb very occasionally
    // publishes multiple lines under the same short_name (legacy split
    // branches); we log when that happens but don't try to model both —
    // route-id-level splits in GTFS keep each route_id pointing at one
    // info.stb line in practice.
    let newLineId: number | null = null;
    if (slot && slot.ids.length > 0) {
      newLineId = slot.ids[0];
      if (slot.ids.length > 1) {
        ambiguous++;
        log.warn('multiple info.stb lines for one route name; taking first', {
          routeId: r.routeId,
          shortName: r.routeShortName,
          ids: slot.ids,
          chose: newLineId,
        });
      }
    }
    const newOp = slot?.operator || null;

    // Skip the write if nothing changed — keeps the imported_at log
    // quieter and lets routine boot avoid writes when nothing's drifted.
    const sameId = r.currentLineId === newLineId;
    const sameOp = r.currentOperator === newOp;
    if (sameId && sameOp) {
      if (slot) matched++;
      else unmatched++;
      continue;
    }

    await db
      .update(routesTable)
      .set({ infoStbLineId: newLineId, operator: newOp })
      .where(eq(routesTable.routeId, r.routeId));

    if (slot) matched++;
    else unmatched++;
  }

  log.info('routes mapping synced', {
    routes: dbRoutes.length,
    matched,
    unmatched,
    ambiguous,
    skippedMetro,
    upstreamLines: lines.length,
    ms: Date.now() - t0,
  });
}
