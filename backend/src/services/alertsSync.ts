// 60 s background poller mirroring info.stb.ro notifications into the DB.
// Reads filter on last_seen_at within a 90 s window so an alert that
// drops out upstream disappears within one missed poll, not flapping on
// a single transient failure. The window never reaches past the last
// successful poll, so an upstream outage keeps the last known alerts.

import fs from 'node:fs';
import path from 'node:path';
import { sql, gte, max } from 'drizzle-orm';
import { db } from '../db/client.js';
import { alerts, routes } from '../db/schema.js';
import { fetchAlerts, type StbAlert, type StbAlertLine, type StbAlertsResponse } from './stb.js';
import {
  classifyAlert,
  linesInText,
  buildStateByLine,
  routeDeviationState,
  type DeviationState,
} from './alertClassifier.js';
import { alertAliasesByRouteId } from './routeOverrides.js';
import { config } from '../config.js';
import { log } from '../log.js';
import { notifyNewAlerts, pruneStaleSubscriptions } from './pushNotify.js';

const ACTIVE_WINDOW_MS = 90 * 1000;

let timer: NodeJS.Timeout | null = null;

// Built once — the splits config is static so this map never changes
// within a process. Same map the API used to consult at query time.
const ALERT_ALIASES = alertAliasesByRouteId();

let polledAt = 0;
// When the last successful poll wrote its alerts (0: none yet). The active
// window never reaches past it, so failed polls keep the last known alerts.
// Kept in local-data, so a restart during an outage keeps the alerts.
// Older than OK_AT_MAX_AGE_MS it is not used, after a restart or not.
let okAt = 0;
const OK_AT_FILE = path.join(config.localDataDir, 'alerts-ok-at.txt');
const OK_AT_MAX_AGE_MS = 6 * 3_600_000;
function loadOkAt(): void {
  try {
    const t = Number(fs.readFileSync(OK_AT_FILE, 'utf8'));
    if (Number.isFinite(t) && t > 0 && Date.now() - t < OK_AT_MAX_AGE_MS) okAt = t;
  } catch { /* none yet */ }
}
function activeSince(): Date {
  const cut = Date.now() - ACTIVE_WINDOW_MS;
  return new Date(okAt && Date.now() - okAt < OK_AT_MAX_AGE_MS ? Math.min(cut, okAt) : cut);
}
/** When the last alerts poll started (0: none yet, or the poller is off). */
export function alertsPolledAt(): number {
  return polledAt;
}

// One poll at a time: a slow upstream must not pile polls up.
let polling = false;

async function pollOnce(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    await pollBody();
  } finally {
    polling = false;
  }
}

async function pollBody(): Promise<void> {
  polledAt = Date.now();
  let body: StbAlertsResponse;
  try {
    body = await fetchAlerts();
  } catch (err) {
    // Transient upstream failure — keep existing rows; the 90 s window
    // tolerates one missed poll. Skip the route-state recompute too;
    // running it here would prematurely age out alerts that the next
    // poll will see again.
    log.warn('alerts poll failed', { err: String(err) });
    return;
  }

  const seenAt = new Date();
  const list = Array.isArray(body.notifications) ? body.notifications : [];
  const known = list.some((a) => !a?.lines?.length) ? await knownLines() : new Map<string, string>();
  const rows = list
    .filter((a): a is StbAlert => a != null && typeof a.id === 'number')
    .map((a) => ({
      id: a.id,
      title: a.title ?? null,
      message: a.message ?? null,
      lines: a.lines?.length ? a.lines : linesNamed(a, known),
      createdAt: typeof a.created_at === 'number' ? a.created_at : null,
      // Classify on every upsert so a classifier-rule change flows
      // through within one poll cycle; we never carry stale verdicts
      // from a previous deployment.
      deviationState: classifyAlert(a.title, a.message),
      lastSeenAt: seenAt,
    }));

  if (rows.length > 0) {
    await db
      .insert(alerts)
      .values(rows)
      .onConflictDoUpdate({
        target: alerts.id,
        set: {
          title: sql`EXCLUDED.title`,
          message: sql`EXCLUDED.message`,
          lines: sql`EXCLUDED.lines`,
          createdAt: sql`EXCLUDED.created_at`,
          deviationState: sql`EXCLUDED.deviation_state`,
          lastSeenAt: seenAt,
        },
      });
  }
  okAt = seenAt.getTime();
  fs.promises.writeFile(OK_AT_FILE, String(okAt)).catch(() => {});

  // Roll the per-route alert verdict forward. Run on every successful
  // poll, including the empty-upstream case — alerts can drop out of
  // the active window without any insert happening, and routes still
  // need to flip back to `unlikely` when their last alert ages out.
  await recomputeRouteAlertStates();
  // Announce the alerts not handled yet to whoever follows a stop on
  // their lines. A failure here must not fail the poll.
  await notifyNewAlerts().catch((err) => log.warn('push notify failed', { err: String(err) }));
}

// Every line name an alert can name (short names and their alert
// aliases, upper case) → its colour, for the lines read from the text.
async function knownLines(): Promise<Map<string, string>> {
  const rows = await db.select({ routeId: routes.routeId, name: routes.routeShortName, color: routes.routeColor }).from(routes);
  const out = new Map<string, string>();
  for (const r of rows) {
    for (const n of [r.name, ...(ALERT_ALIASES.get(r.routeId) ?? [])]) {
      if (n && !out.has(n.toUpperCase())) out.set(n.toUpperCase(), r.color ? `#${r.color.replace(/^#/, '')}` : '');
    }
  }
  return out;
}

// info.stb's list of affected lines has come empty since November 2026:
// the lines the text names stand in, real lines only, in info.stb's shape.
function linesNamed(a: StbAlert, known: Map<string, string>): StbAlertLine[] | null {
  const lines = linesInText(a.title, a.message)
    .filter((n) => known.has(n))
    .map((n) => ({ name: n, color: known.get(n)! }));
  return lines.length ? lines : null;
}

// Reads alerts active within the 90 s window, computes a per-route
// `DeviationState`, and writes only the rows that changed. Runs after
// every successful poll. Cost: one SELECT (active alerts) + one SELECT
// (route short-names) + one UPDATE with a VALUES join. Roughly ~5 ms
// at our 200-route × ~70-alert scale; well inside the poll interval.
async function recomputeRouteAlertStates(): Promise<void> {
  const activeAlerts = await db
    .select({
      title: alerts.title,
      message: alerts.message,
      lines: alerts.lines,
      deviationState: alerts.deviationState,
      createdAt: alerts.createdAt,
    })
    .from(alerts)
    .where(gte(alerts.lastSeenAt, activeSince()))
    .orderBy(sql`${alerts.createdAt} ASC NULLS FIRST`);

  const stateByLine = buildStateByLine(activeAlerts);

  const routeRows = await db
    .select({
      routeId: routes.routeId,
      routeShortName: routes.routeShortName,
      current: routes.alertDeviationState,
    })
    .from(routes);

  // Build the delta — only rows whose computed state differs from what's
  // already stored. Most routes are `unlikely` → `unlikely` no-ops; we
  // skip writes for those.
  const changes: Array<{ routeId: string; next: DeviationState }> = [];
  for (const r of routeRows) {
    const aliases = ALERT_ALIASES.get(r.routeId) ?? [];
    const next = routeDeviationState(r.routeShortName, aliases, stateByLine);
    if (next !== r.current) changes.push({ routeId: r.routeId, next });
  }
  if (changes.length === 0) return;

  // Bulk update via a single CASE statement keyed on route_id. Fast
  // because Postgres treats it as one UPDATE pass over the changed rows.
  const cases = sql.join(
    changes.map(
      (c) => sql`WHEN ${c.routeId} THEN ${c.next}::deviation_state`,
    ),
    sql` `,
  );
  const ids = sql.join(
    changes.map((c) => sql`${c.routeId}`),
    sql`, `,
  );
  await db.execute(sql`
    UPDATE ${routes}
    SET alert_deviation_state = CASE route_id ${cases} END
    WHERE route_id IN (${ids})
  `);
}

export function startAlertsSync(): void {
  if (!config.alertsPollerEnabled) {
    log.info('alerts poller disabled (ALERTS_POLLER_ENABLED=false)');
    return;
  }
  if (timer) return;
  loadOkAt();
  // Kick once immediately so /api/alerts has data without waiting the
  // first interval. Subsequent polls fire on config.alertsPollIntervalMs.
  pollOnce().catch((err) => log.warn('initial alerts poll failed', {
    err: String(err),
    cause: err?.cause ? String(err.cause) : null,
    code: (err?.cause as { code?: string } | undefined)?.code ?? null,
  }));
  timer = setInterval(() => {
    pollOnce().catch((err) => log.warn('alerts poll failed', {
      err: String(err),
      cause: err?.cause ? String(err.cause) : null,
      code: (err?.cause as { code?: string } | undefined)?.code ?? null,
    }));
  }, config.alertsPollIntervalMs);
  // Don't keep the event loop alive for this — backend exits cleanly on
  // SIGTERM even mid-interval.
  timer.unref?.();
  // Daily: drop push subscriptions no browser has refreshed in months.
  setInterval(() => {
    pruneStaleSubscriptions().catch((err) => log.warn('push prune failed', { err: String(err) }));
  }, 24 * 3600 * 1000).unref?.();
}

export async function getActiveAlerts(): Promise<StbAlertsResponse> {
  const rows = await db
    .select({
      id: alerts.id,
      title: alerts.title,
      message: alerts.message,
      lines: alerts.lines,
      created_at: alerts.createdAt,
      deviation_state: alerts.deviationState,
    })
    .from(alerts)
    .where(gte(alerts.lastSeenAt, activeSince()))
    .orderBy(sql`${alerts.createdAt} DESC NULLS LAST`);
  return { notifications: rows as StbAlert[] };
}

// When STB last sent any alert at all: the newest last_seen_at in the
// table (every poll that gets alerts refreshes it). null on a fresh
// install that never got one.
export async function lastFeedAlertAt(): Promise<Date | null> {
  const [row] = await db.select({ at: max(alerts.lastSeenAt) }).from(alerts);
  return row?.at ?? null;
}

// Internal read for per-route deviation aggregation. Returns the DB-
// shaped rows including the original title/message so the aggregator
// can extract location tokens for its timeline walk. Sorted by
// createdAt ASC so deriveLineState can walk it directly without
// re-sorting.
export async function getActiveAlertRowsForClassification(): Promise<Array<{
  title: string | null;
  message: string | null;
  lines: unknown;
  deviationState: DeviationState;
  createdAt: number | null;
}>> {
  return db
    .select({
      title: alerts.title,
      message: alerts.message,
      lines: alerts.lines,
      deviationState: alerts.deviationState,
      createdAt: alerts.createdAt,
    })
    .from(alerts)
    .where(gte(alerts.lastSeenAt, activeSince()))
    .orderBy(sql`${alerts.createdAt} ASC NULLS FIRST`);
}
