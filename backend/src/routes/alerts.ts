import { Hono } from 'hono';
import { getActiveAlerts, lastFeedAlertAt } from '../services/alertsSync.js';
import { lineIncidents } from '../services/alertClassifier.js';
import { db } from '../db/client.js';
import { routes as routesTable } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { alertAliasesByRouteId, routeGroup } from '../services/routeOverrides.js';
import { log } from '../log.js';

export const alertsRouter = new Hono();

// Bucharest always has a few disruptions on the feed, and STB keeps old
// ones there for days, so an empty feed for this long means STB stopped
// sending alerts rather than that everything runs normally.
const FEED_QUIET_MS = 6 * 3600 * 1000;

// Reads from the `alerts` table populated by the 60 s poller. The poller
// writes once per minute regardless of how many clients are watching, so
// there's no per-request upstream load and no need for an in-process cache.
//
// Optional filters:
//   ?routeId=<route_id>      — restrict to alerts whose `lines[].name`
//                              matches the route's short_name or any of
//                              its alert aliases (split branches).
//   ?since=<unix_seconds>    — drop alerts created before this point
//   ?until=<unix_seconds>    — drop alerts created after this point
alertsRouter.get('/alerts', async (c) => {
  try {
    const all = await getActiveAlerts();
    const routeIdQ = c.req.query('routeId');
    const sinceQ = c.req.query('since');
    const untilQ = c.req.query('until');

    let acceptedNames: Set<string> | null = null;
    const group = routeIdQ ? routeGroup(routeIdQ) : null;
    if (group) {
      // A split line as a whole ("M5"): its name and every branch's.
      acceptedNames = new Set([group.name]);
      for (const m of group.members ?? []) {
        const [row] = await db.select({ name: routesTable.routeShortName }).from(routesTable)
          .where(eq(routesTable.routeId, m.route_id)).limit(1);
        if (row) acceptedNames.add(row.name);
        for (const a of alertAliasesByRouteId().get(m.route_id) ?? []) acceptedNames.add(a);
      }
    } else if (routeIdQ) {
      const rows = await db
        .select({ name: routesTable.routeShortName })
        .from(routesTable)
        .where(eq(routesTable.routeId, routeIdQ))
        .limit(1);
      if (!rows[0]) return c.json({ error: 'ROUTE_NOT_FOUND' }, 404);
      const aliases = alertAliasesByRouteId().get(routeIdQ) ?? [];
      acceptedNames = new Set([rows[0].name, ...aliases]);
    }

    const sinceUnix = sinceQ != null ? parseInt(sinceQ, 10) : null;
    const untilUnix = untilQ != null ? parseInt(untilQ, 10) : null;
    if (sinceQ != null && !Number.isFinite(sinceUnix as number)) {
      return c.json({ error: 'INVALID_FILTER' }, 400);
    }
    if (untilQ != null && !Number.isFinite(untilUnix as number)) {
      return c.json({ error: 'INVALID_FILTER' }, 400);
    }
    if (sinceUnix != null && untilUnix != null && untilUnix < sinceUnix) {
      return c.json({ error: 'INVALID_FILTER' }, 400);
    }

    // `created_at` is stored as bigint epoch milliseconds (as info.stb
    // sends it; null when missing); since/until come in unix seconds.
    const filtered = (all.notifications ?? []).filter((n) => {
      if (acceptedNames) {
        const lines = Array.isArray(n.lines) ? n.lines : [];
        if (!lines.some((l) => acceptedNames!.has(l.name))) return false;
      }
      if (sinceUnix != null && (n.created_at == null || n.created_at < sinceUnix * 1000)) return false;
      if (untilUnix != null && (n.created_at == null || n.created_at > untilUnix * 1000)) return false;
      return true;
    });
    // Per line, the incident riders should hear about (alertClassifier
    // lineIncidents): the newest one still going on, else the one that
    // ended last and when. Worked out from every active alert, whatever
    // the since/until filters, since the alert that ended an incident
    // can be older or newer than the window.
    const all_ = all.notifications ?? [];
    const incidents = lineIncidents(all_.map((n) => ({
      id: n.id,
      title: n.title ?? null,
      message: n.message ?? null,
      lines: n.lines ?? null,
      deviationState: n.deviation_state ?? null,
      createdAt: n.created_at ?? null,
    })));
    const line_incidents = Object.fromEntries(
      [...incidents]
        .filter(([name]) => !acceptedNames || acceptedNames.has(name))
        .map(([name, i]) => [name, {
          alert_id: i.alert.id,
          resolution_id: i.resolution?.id ?? null,
          resolved_at: i.resolvedAt,
        }]),
    );
    // Set only when STB has sent nothing for FEED_QUIET_MS: when it last
    // sent any alert, so the app doesn't say "all running normally".
    let feed_quiet_since: string | null = null;
    if (all_.length === 0) {
      const last = await lastFeedAlertAt();
      if (last && Date.now() - last.getTime() > FEED_QUIET_MS) feed_quiet_since = last.toISOString();
    }
    return c.json({ notifications: filtered, line_incidents, feed_quiet_since });
  } catch (err) {
    log.warn('alerts read failed', { err: String(err) });
    return c.json({ error: 'ALERTS_UNAVAILABLE' }, 503);
  }
});
