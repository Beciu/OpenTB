// Favourite-stop and followed-line notifications over Web Push.
//
// A browser that turns notifications on stores here (push_subscriptions)
// its push address, the keys to encrypt for it, and its preferences: a
// general setting plus one per favourite stop and one per line followed
// with the bell on the Lines tab. No account, no location.
//
// After every alerts poll (alertsSync), each STB alert not handled yet is
// matched to the subscribers following one of its lines, or a stop served
// by one of them, and announced once (one notification per alert):
//   problem — a line blocked, diverted, suspended (deviation_state likely)
//   clear   — "back to normal" (unlikely)
//   change  — anything else STB announces: new routes, event diversions
// Settings per stop or line (or the general one): 'all' = problems and clears,
// 'problems' = problems only, 'off'; route changes on or off on top.

import webpush from 'web-push';
import { and, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { canonicalDevice } from './devices.js';
import { adminDeviceIds } from './admins.js';
import { noteSeen } from './deviceSeen.js';
import { db } from '../db/client.js';
import { alerts, pushInbox, pushSubscriptions, routeStops, routes } from '../db/schema.js';
import { config } from '../config.js';
import { getChildPlatformStopIds, getStop } from './gtfs.js';
import { alertAliasesByRouteId, routeGroup } from './routeOverrides.js';
import { log } from '../log.js';

export type Mode = 'all' | 'problems' | 'off';
type Choice = { mode: Mode | 'default'; routeChanges: boolean | 'default' };
export type StopPrefs = Choice & { stopId: string };
export type LinePrefs = Choice & { routeId: string };
export type Prefs = { general: { mode: Mode; routeChanges: boolean }; stops: StopPrefs[]; lines: LinePrefs[] };

type Kind = 'problem' | 'clear' | 'change';

// Alerts older than this when first handled (e.g. the backlog present
// when this feature first runs, or after a long outage) are marked as
// handled without being announced: old news is not a notification.
const ANNOUNCE_MAX_AGE_MS = 15 * 60 * 1000;
const MAX_STOPS = 50;
const MAX_LINES = 50;

export const pushEnabled = (): boolean => !!(config.vapid.publicKey && config.vapid.privateKey);
if (pushEnabled()) webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey);

// Checks and normalises what a browser sends; null when unusable.
export function cleanPrefs(raw: unknown): Prefs | null {
  const r = raw as Partial<Prefs> | null;
  const mode = (m: unknown): Mode | null => (m === 'all' || m === 'problems' || m === 'off' ? m : null);
  const g = r?.general;
  if (!g || !mode(g.mode)) return null;
  const choice = (c: Partial<Choice>): Choice => ({
    mode: c.mode === 'default' ? 'default' : mode(c.mode) ?? 'default',
    routeChanges: c.routeChanges === true || c.routeChanges === false ? c.routeChanges : 'default',
  });
  const stops = (Array.isArray(r?.stops) ? r!.stops : []).slice(0, MAX_STOPS).flatMap((s): StopPrefs[] =>
    !s || typeof s.stopId !== 'string' || s.stopId.length > 32 ? [] : [{ stopId: s.stopId, ...choice(s) }]);
  const lines = (Array.isArray(r?.lines) ? r!.lines : []).slice(0, MAX_LINES).flatMap((l): LinePrefs[] =>
    !l || typeof l.routeId !== 'string' || l.routeId.length > 32 ? [] : [{ routeId: l.routeId, ...choice(l) }]);
  return { general: { mode: mode(g.mode)!, routeChanges: g.routeChanges === true }, stops, lines };
}

function wants(prefs: Prefs, s: Choice, kind: Kind): boolean {
  const mode = s.mode === 'default' ? prefs.general.mode : s.mode;
  if (mode === 'off') return false;
  if (kind === 'problem') return true;
  if (kind === 'clear') return mode === 'all';
  return s.routeChanges === 'default' ? prefs.general.routeChanges : s.routeChanges;
}

const kindOf = (state: string): Kind => (state === 'likely' ? 'problem' : state === 'unlikely' ? 'clear' : 'change');

// The line names (as STB's alerts write them) calling at each stop, from
// info.stb's per-route stop lists; a parent station counts its platforms.
async function linesAtStops(stopIds: string[]): Promise<Map<string, Set<string>>> {
  const aliases = alertAliasesByRouteId();
  const ids = new Map<string, string[]>();
  for (const id of stopIds) {
    const kids = await getChildPlatformStopIds(id).catch(() => [] as string[]);
    ids.set(id, [id, ...kids]);
  }
  const all = [...new Set([...ids.values()].flat())];
  const out = new Map<string, Set<string>>(stopIds.map((id) => [id, new Set<string>()]));
  if (all.length === 0) return out;
  const rows = await db.execute<{ route_id: string; name: string; stop_id: string }>(sql`
    SELECT DISTINCT rs.route_id, r.route_short_name AS name, e->>'stop_id' AS stop_id
    FROM ${routeStops} rs
    JOIN ${routes} r ON r.route_id = rs.route_id,
    jsonb_array_elements(rs.stops) e
    WHERE e->>'stop_id' IN (${sql.join(all.map((i) => sql`${i}`), sql`, `)})
  `);
  for (const [stopId, members] of ids) {
    const set = out.get(stopId)!;
    for (const r of rows.rows) {
      if (!members.includes(r.stop_id)) continue;
      set.add(r.name);
      for (const a of aliases.get(r.route_id) ?? []) set.add(a);
    }
  }
  return out;
}

// The names STB's alerts use for each line: its number plus aliases.
async function lineNames(routeIds: string[]): Promise<Map<string, { name: string; names: Set<string> }>> {
  const out = new Map<string, { name: string; names: Set<string> }>();
  if (routeIds.length === 0) return out;
  const aliases = alertAliasesByRouteId();
  const rows = await db
    .select({ id: routes.routeId, name: routes.routeShortName })
    .from(routes)
    .where(inArray(routes.routeId, routeIds));
  for (const r of rows) out.set(r.id, { name: r.name, names: new Set([r.name, ...(aliases.get(r.id) ?? [])]) });
  // A split line followed as a whole ("M5"): its name plus every
  // branch's names.
  for (const id of routeIds) {
    const g = routeGroup(id);
    if (!g) continue;
    const names = new Set([g.name]);
    for (const m of g.members ?? []) {
      const [row] = await db.select({ name: routes.routeShortName }).from(routes).where(eq(routes.routeId, m.route_id));
      if (row) names.add(row.name);
      for (const a of aliases.get(m.route_id) ?? []) names.add(a);
    }
    out.set(id, { name: g.name, names });
  }
  return out;
}

function plain(html: string | null): string {
  return (html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n - 1) > 0 ? s.lastIndexOf(' ', n - 1) : n - 1)}…`);

const LABEL: Record<string, Record<Kind, string>> = {
  ro: { problem: 'Perturbare', clear: 'Circulă normal', change: 'Modificare de traseu' },
  en: { problem: 'Disruption', clear: 'Back to normal', change: 'Route change' },
};

// Handles every alert not handled yet. Called after each alerts poll.
export async function notifyNewAlerts(): Promise<void> {
  const fresh = await db
    .select({ id: alerts.id, title: alerts.title, message: alerts.message, lines: alerts.lines, state: alerts.deviationState, firstSeenAt: alerts.firstSeenAt })
    .from(alerts)
    .where(isNull(alerts.notifiedAt));
  if (fresh.length === 0) return;
  const now = Date.now();
  const announce = fresh.filter((a) => now - a.firstSeenAt.getTime() <= ANNOUNCE_MAX_AGE_MS);
  // Handled first, so a slow or failing send never announces twice.
  await db.update(alerts).set({ notifiedAt: new Date() }).where(and(
    inArray(alerts.id, fresh.map((a) => a.id)),
    isNull(alerts.notifiedAt),
  ));
  if (announce.length === 0 || !pushEnabled()) return;

  const subs = await db.select().from(pushSubscriptions);
  if (subs.length === 0) return;
  // Subscriptions saved before lines could be followed have no `lines`.
  const prefsOf = (s: (typeof subs)[number]): Prefs => {
    const p = s.prefs as Partial<Prefs> & Pick<Prefs, 'general' | 'stops'>;
    return { ...p, lines: p.lines ?? [] };
  };
  const followed = [...new Set(subs.flatMap((s) => prefsOf(s).stops.map((p) => p.stopId)))];
  const lines = await linesAtStops(followed);
  const names = new Map<string, string>();
  for (const id of followed) names.set(id, (await getStop(id).catch(() => null))?.stop_name ?? id);
  const followedLines = await lineNames([...new Set(subs.flatMap((s) => prefsOf(s).lines.map((l) => l.routeId)))]);

  for (const a of announce) {
    const kind = kindOf(a.state);
    const alertLines = new Set((Array.isArray(a.lines) ? a.lines as Array<{ name?: string }> : []).map((l) => l.name).filter(Boolean) as string[]);
    if (alertLines.size === 0) continue;
    for (const sub of subs) {
      const prefs = prefsOf(sub);
      const hit = prefs.stops.filter((s) => wants(prefs, s, kind) && [...(lines.get(s.stopId) ?? [])].some((n) => alertLines.has(n)));
      const lineHit = prefs.lines.filter((l) => wants(prefs, l, kind) && [...(followedLines.get(l.routeId)?.names ?? [])].some((n) => alertLines.has(n)));
      if (hit.length === 0 && lineHit.length === 0) continue;
      const lang = sub.lang === 'en' ? 'en' : 'ro';
      const lineLabel = [...alertLines].slice(0, 4).join(', ');
      // A favourite stop names where; a followed line alone opens the line.
      const where = hit.length > 0 ? ` · ${names.get(hit[0].stopId)}${hit.length > 1 ? ` +${hit.length - 1}` : ''}` : '';
      const payload = JSON.stringify({
        title: `${LABEL[lang][kind]} · ${lineLabel}${where}`,
        body: clip(plain(a.message) || plain(a.title), 220),
        url: hit.length > 0 ? `/?stop=${encodeURIComponent(hit[0].stopId)}` : `/lines/${encodeURIComponent(lineHit[0].routeId)}`,
        tag: `alert-${a.id}`,
      });
      // Disruptions go out as high urgency, so a phone saving battery
      // delivers them at once; the rest may wait for its next wake-up.
      await send(sub.endpoint, sub.p256dh, sub.auth, payload, kind === 'problem' ? 'high' : 'normal');
    }
  }
}

// The Android app (android/) has no browser push service: its endpoint is
// "opentb-app:<uuid>" and its notifications wait in push_inbox until it
// collects them (GET /push/inbox, every 15 minutes and when it opens).
export const APP_ENDPOINT = /^opentb-app:[0-9a-f-]{36}$/;
const INBOX_MAX_AGE_MS = 2 * 86_400_000;

async function send(
  endpoint: string,
  p256dh: string,
  auth: string,
  payload: string,
  urgency: 'high' | 'normal' = 'normal',
): Promise<void> {
  // Never throws: one bad send must not stop the rest of a fan-out.
  if (APP_ENDPOINT.test(endpoint)) {
    try {
      await db.insert(pushInbox).values({ endpoint, payload: { ...JSON.parse(payload), urgency } });
      log.info('push queued for the app', { urgency });
    } catch (err) {
      log.warn('push queue failed', { err: String(err).slice(0, 200) });
    }
    return;
  }
  try {
    // timeout: a push service that never answers must not hold up the alerts poller.
    const res = await webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, payload, { TTL: 3600, urgency, timeout: 10_000 });
    log.info('push sent', { service: new URL(endpoint).hostname, status: res.statusCode, urgency });
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    // Gone for good: the browser unsubscribed or the push service forgot it.
    if (status === 404 || status === 410) {
      await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint))
        .catch((e) => log.warn('push subscription remove failed', { err: String(e).slice(0, 200) }));
      log.info('push subscription expired, removed');
    } else {
      log.warn('push send failed', { status, err: String(err).slice(0, 200) });
    }
  }
}

// Old subscriptions nobody refreshed in a long time (the app re-saves on
// every visit to Settings or change of favourites) are dropped.
export async function pruneStaleSubscriptions(maxAgeDays = 180): Promise<void> {
  await db.delete(pushSubscriptions).where(lt(pushSubscriptions.updatedAt, new Date(Date.now() - maxAgeDays * 86_400_000)));
  // App notifications nobody collected in two days are stale news.
  await db.delete(pushInbox).where(lt(pushInbox.createdAt, new Date(Date.now() - INBOX_MAX_AGE_MS)));
}

// The app collects its waiting notifications (oldest first); they are
// removed as they are handed over. null when the app isn't subscribed (it
// then stops asking). Collecting also counts as the app being in use.
export async function takeInbox(endpoint: string): Promise<Array<Record<string, unknown>> | null> {
  const [sub] = await db.select({ endpoint: pushSubscriptions.endpoint, deviceId: pushSubscriptions.deviceId }).from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint));
  if (!sub) return null;
  // The Android app checks its inbox in the background without a device
  // header: the sign-up says which device it is, and that one is in use.
  noteSeen(sub.deviceId);
  await db.update(pushSubscriptions).set({ updatedAt: new Date() }).where(eq(pushSubscriptions.endpoint, endpoint));
  const rows = await db.delete(pushInbox).where(eq(pushInbox.endpoint, endpoint))
    .returning({ id: pushInbox.id, payload: pushInbox.payload });
  return rows.sort((a, b) => a.id - b.id).map((r) => r.payload as Record<string, unknown>);
}

// Every device with a notification sign-up. A sign-up ends only when the
// push service says it is gone (404/410 above), so these are still reached.
export async function subscribedDevices(): Promise<Set<string>> {
  const subs = await db.select({ deviceId: pushSubscriptions.deviceId }).from(pushSubscriptions)
    .where(isNotNull(pushSubscriptions.deviceId));
  return new Set(subs.map((s) => canonicalDevice(s.deviceId!)));
}

// The notification sign-ups on one device (an id it had before counts).
export async function deviceSubscriptions(deviceId: string) {
  const me = canonicalDevice(deviceId);
  const subs = await db.select().from(pushSubscriptions).where(isNotNull(pushSubscriptions.deviceId));
  return subs.filter((s) => canonicalDevice(s.deviceId!) === me);
}

// An admin's message to one device (services/deviceMessages): a
// notification on its sign-ups only, in its language. How many it went to.
export async function notifyDevice(deviceId: string, messageId: string, preview: string): Promise<number> {
  if (!pushEnabled()) return 0;
  const subs = await deviceSubscriptions(deviceId);
  for (const sub of subs) {
    const en = sub.lang === 'en';
    await send(sub.endpoint, sub.p256dh, sub.auth, JSON.stringify({
      title: en ? 'A message for you' : 'Ai un mesaj',
      body: preview ? clip(preview, 160) : en ? 'Open OpenTB to see it.' : 'Deschide OpenTB ca să-l vezi.',
      url: '/',
      tag: `message-${messageId}`,
    }), 'high');
  }
  return subs.length;
}

// A device asks to be signed in as an admin (services/admins): every admin
// device with notifications on hears of it, to answer in Settings > Admins.
// At most once a minute: anyone may ask, so a flood of requests must not
// become a flood of notifications.
let lastAdminRequestPush = 0;
export async function notifyAdminsOfRequest(): Promise<void> {
  if (!pushEnabled() || Date.now() - lastAdminRequestPush < 60_000) return;
  lastAdminRequestPush = Date.now();
  for (const id of adminDeviceIds()) {
    for (const sub of await deviceSubscriptions(id)) {
      const en = sub.lang === 'en';
      await send(sub.endpoint, sub.p256dh, sub.auth, JSON.stringify({
        title: en ? 'Admin sign-in request' : 'Cerere de conectare ca administrator',
        body: en ? 'A device asks to sign in as an admin. Open to answer.' : 'Un dispozitiv cere să se conecteze ca administrator. Deschide ca să răspunzi.',
        url: '/settings/admins',
        tag: 'admin-approve',
      }), 'high');
    }
  }
}

// For tests and the API: announce one test notification to a browser.
export async function sendTest(endpoint: string): Promise<boolean> {
  const [sub] = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  if (!sub || !pushEnabled()) return false;
  const en = sub.lang === 'en';
  await send(sub.endpoint, sub.p256dh, sub.auth, JSON.stringify({
    title: en ? 'OpenTB notifications are on' : 'Notificările OpenTB sunt pornite',
    body: en ? 'You will hear about disruptions on your lines and the lines serving your favourite stops.' : 'Vei afla de perturbările de pe liniile tale și de pe cele care trec prin stațiile tale favorite.',
    url: '/settings',
    tag: 'opentb-test',
  }));
  return true;
}
