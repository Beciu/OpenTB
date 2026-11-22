// Thin REST client over relative /api paths (proxied to the backend).

import type {
  AcReportList,
  AcReportStatus,
  AcReportsResponse,
  AlertsResponse,
  Route,
  RouteShapeResponse,
  RouteVehiclesResponse,
  Stop,
  StopArrivalsResponse,
  StopArrivalsSource,
  TicketOffice,
  TicketOfficesResponse,
  VehicleClass,
  WeatherResponse,
} from './types';
import { MAX_WEATHER_HOURS, useSettings } from './store';
import { DEVICE_HEADER, deviceId } from './lib/deviceId';
import { adminHeaders } from './lib/adminKey';
import { metroColorOf } from './components/mapConfig';

class HttpError extends Error {
  status: number;
  code: string | null;
  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Hard ceiling on any single request — protects against a hung backend
// or upstream tying up an AbortController forever. Caller-supplied
// signals are still respected and abort earlier if they fire.
const REQUEST_TIMEOUT_MS = 30_000;
// Sending feedback with files, or fetching one back, on a slow connection.
const UPLOAD_TIMEOUT_MS = 180_000;

function withTimeout(signal: AbortSignal | undefined, ms = REQUEST_TIMEOUT_MS): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

async function getJSON<T>(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const { timeoutMs, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    signal: withTimeout(rest.signal ?? undefined, timeoutMs),
    headers: {
      Accept: 'application/json',
      [DEVICE_HEADER]: deviceId,
      // The admin key goes to the admin pages only.
      ...(url.startsWith('/api/v1/admin/') ? adminHeaders() : {}),
      ...(rest.headers || {}),
    },
  });
  if (!res.ok) {
    let code: string | null = null;
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json() as { error?: string };
      if (body?.error) {
        code = body.error;
        message = body.error;
      }
    } catch { /* keep default message */ }
    throw new HttpError(res.status, code, `${url} → ${message}`);
  }
  if (res.status === 204) return undefined as T;   // done, nothing to say
  return res.json() as Promise<T>;
}

/* ---------- Stops ---------- */

export function fetchStops(signal?: AbortSignal): Promise<Stop[]> {
  return getJSON<Stop[]>('/api/v1/stops', { signal });
}

// Old GTFS stop ids → the info.stb stop that replaced each (lib/stopMoves).
export function fetchMovedStops(signal?: AbortSignal): Promise<Record<string, string>> {
  return getJSON<Record<string, string>>('/api/v1/stops/moved', { signal });
}

export function fetchStop(stopId: string, signal?: AbortSignal): Promise<Stop> {
  return getJSON<Stop>(`/api/v1/stops/${encodeURIComponent(stopId)}`, { signal });
}

export function fetchStopArrivals(
  stopId: string,
  options: {
    source?: StopArrivalsSource;
    horizonSec?: number;
    // When true, live entries include `lat` / `lon` for the map
    // overlay. Default false keeps the response lean.
    withPositions?: boolean;
    // Restrict the response to specific vehicle classes. Empty / omitted
    // = no filter. Backend skips the per-line vehicle fetch for excluded
    // classes, so this also saves upstream cost — not just a display cap.
    classes?: VehicleClass[];
    signal?: AbortSignal;
  } = {},
): Promise<StopArrivalsResponse> {
  const params = new URLSearchParams();
  if (options.source) params.set('source', options.source);
  if (options.horizonSec) params.set('horizon', String(options.horizonSec));
  if (options.withPositions) params.set('with_positions', 'true');
  if (options.classes && options.classes.length > 0) {
    params.set('class', options.classes.join(','));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  return getJSON<StopArrivalsResponse>(
    `/api/v1/stops/${encodeURIComponent(stopId)}/arrivals${qs}`,
    { signal: options.signal },
  ).then((r) => ({
    ...r,
    lines: r.lines.map((L) => (L.class === 'metro' ? { ...L, color: metroHex(L.name, L.color) } : L)),
  }));
}

/* ---------- Routes ---------- */

// Metro lines wear Metrorex's map colours (mapConfig), not the feed's,
// on every screen: swapped in here, where the lines arrive.
function metroHex(name: string, feed: string): string {
  return metroColorOf(name)?.slice(1) ?? feed;
}
const metroRoute = (r: Route): Route =>
  (r.class === 'metro' ? { ...r, route_color: metroHex(r.route_short_name, r.route_color) } : r);

export function fetchRoutes(signal?: AbortSignal): Promise<Route[]> {
  return getJSON<Route[]>('/api/v1/routes', { signal }).then((all) => all.map(metroRoute));
}

export function fetchRoute(routeId: string, signal?: AbortSignal): Promise<Route> {
  return getJSON<Route>(`/api/v1/routes/${encodeURIComponent(routeId)}`, { signal }).then(metroRoute);
}

export function fetchRouteShape(routeId: string, signal?: AbortSignal): Promise<RouteShapeResponse> {
  return getJSON<RouteShapeResponse>(
    `/api/v1/routes/${encodeURIComponent(routeId)}/shape`,
    { signal },
  );
}

export function fetchRouteStopsByDirection(
  routeId: string,
  signal?: AbortSignal,
): Promise<{ source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] }> {
  return getJSON<{ source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] }>(
    `/api/v1/routes/${encodeURIComponent(routeId)}/stops`,
    { signal },
  );
}

// Today's departures of a line at one stop, by hour (service-day order:
// a night line's 23 comes before its 0).
export type RouteTimetable = {
  route_id: string;
  stop_id: string;
  direction: 0 | 1;
  date: string;
  source: 'info_stb' | 'gtfs';
  degraded: boolean;
  hours: Array<{ hour: number; minutes: number[] }>;
};

export function fetchRouteTimetable(
  routeId: string,
  stopId: string,
  dir: 0 | 1,
  signal?: AbortSignal,
): Promise<RouteTimetable> {
  return getJSON<RouteTimetable>(
    `/api/v1/routes/${encodeURIComponent(routeId)}/timetable?stop=${encodeURIComponent(stopId)}&dir=${dir}`,
    { signal },
  );
}

export function fetchRouteVehicles(
  routeId: string,
  options: { dir?: 0 | 1; signal?: AbortSignal } = {},
): Promise<RouteVehiclesResponse> {
  const qs = options.dir != null ? `?dir=${options.dir}` : '';
  return getJSON<RouteVehiclesResponse>(
    `/api/v1/routes/${encodeURIComponent(routeId)}/vehicles${qs}`,
    { signal: options.signal },
  );
}

/* ---------- Alerts ---------- */

export function fetchAlerts(signal?: AbortSignal): Promise<AlertsResponse> {
  return getJSON<AlertsResponse>('/api/v1/alerts', { signal });
}

/* ---------- Ticket offices ---------- */

export async function fetchTicketOffices(signal?: AbortSignal): Promise<TicketOffice[]> {
  const res = await getJSON<TicketOfficesResponse>('/api/v1/ticket-offices', { signal });
  return res.ticket_offices ?? [];
}

/* ---------- Weather ---------- */

export function fetchWeather(signal?: AbortSignal): Promise<WeatherResponse> {
  return getJSON<WeatherResponse>(`/api/v1/weather?hours=${MAX_WEATHER_HOURS}`, { signal });
}

/* ---------- AC reports ---------- */

export function fetchAcReports(signal?: AbortSignal): Promise<AcReportsResponse> {
  return getJSON<AcReportsResponse>('/api/v1/ac-reports', { signal });
}

// AC or heating season (lib/climate).
export type ReportKind = 'ac' | 'heat';
export function fetchClimateMode(signal?: AbortSignal): Promise<{ mode: ReportKind; median_c: number | null; heat_below_c: number }> {
  return getJSON('/api/v1/ac-reports/mode', { signal });
}

// A rider's reading of a vehicle's registration plate, for a vehicle
// OpenTB has none for (backend routes/plates).
// The plate comes back as the server wrote it, with until when this device
// can still change it (ms).
// Every vehicle seen under a fleet number (backend GET /vehicles/catalog),
// for the plates page.
export type CatalogVehicle = { fleet: string; model: string | null; class: VehicleClass; line: string | null; live: boolean; plate: string | null };
export async function fetchVehicleCatalog(signal?: AbortSignal): Promise<CatalogVehicle[]> {
  return (await getJSON<{ vehicles: CatalogVehicle[] }>('/api/v1/vehicles/catalog', { signal })).vehicles;
}

export async function postPlate(fleet: string, plate: string): Promise<{ ok: boolean; code: string | null; plate?: string; until?: number }> {
  try {
    const r = await getJSON<{ fleet: string; plate: string; editable_until: string }>(`/api/v1/vehicles/${encodeURIComponent(fleet)}/plate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plate }),
    });
    return { ok: true, code: null, plate: r.plate, until: Date.parse(r.editable_until) };
  } catch (err) {
    return { ok: false, code: (err as HttpError).code ?? 'NETWORK' };
  }
}

// Report a vehicle's AC (or heating, kind 'heat') as 'functional' (works)
// or 'broken' (doesn't). The server counts it as one vote; the vehicle's
// badge follows the recent majority (backend services/acVotes).
export async function postAcReport(
  vehicleNumber: string,
  status: AcReportStatus,
  kind: ReportKind,
): Promise<{ ok: boolean; code: string | null; message: string }> {
  try {
    await getJSON<{ vehicleId: string; status: AcReportStatus }>('/api/v1/ac-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicleNumber, status, kind, deviceId, device: useSettings.getState().deviceName.trim() || undefined }),
    });
    return { ok: true, code: null, message: 'Vehicle reported' };
  } catch (err) {
    const e = err as HttpError;
    return { ok: false, code: e.code, message: e.code ?? e.message };
  }
}

// Whether this server shares AC reports with other OpenTB servers.
export type AcSharing = {
  shared: boolean; enabled: boolean; relays_reachable: boolean | null; public_key: string | null; servers_counted: number;
  // Where the server runs (older servers don't say).
  runtime?: 'kubernetes' | 'server' | 'docker' | 'other';
  relays_connected?: number; relays_known?: number;
  // The last time this server sent its summary, and which relays took it.
  last_published?: { at: number; ok: string[]; failed: string[] } | null;
};
export function fetchAcSharing(signal?: AbortSignal): Promise<AcSharing> {
  return getJSON<AcSharing>('/api/v1/ac-reports/sharing', { signal });
}

// What a fleet number is, for the AC tab's form (lib/fleetRules).
export type FleetInfo = {
  fleet: string;
  known: boolean;
  class: VehicleClass;
  model: string | null;
  hasAc: boolean | null;
};
export function fetchFleetInfo(fleet: string, signal?: AbortSignal): Promise<FleetInfo> {
  return getJSON<FleetInfo>(`/api/v1/ac-reports/vehicle/${encodeURIComponent(fleet)}`, { signal });
}

// AC reports sent from this device, and from everyone on this server.
export type AcCounts = { device: number | null; server: number; sharing?: boolean; other_servers?: number; other_reports?: number;
  other_pending?: number; other_pending_from?: string | null };
export function fetchAcCounts(kind: ReportKind, signal?: AbortSignal): Promise<AcCounts> {
  return getJSON<AcCounts>(`/api/v1/ac-reports/counts?device=${encodeURIComponent(deviceId)}&kind=${kind}`, { signal });
}

// The reports behind those counts, newest first: this device's ('device'),
// or every report made on this server ('server').
export function fetchAcReportList(which: 'device' | 'server', kind: ReportKind, signal?: AbortSignal): Promise<AcReportList> {
  const qs = `?kind=${kind}${which === 'device' ? `&device=${encodeURIComponent(deviceId)}` : ''}`;
  // The admin key, so an admin's server list carries report and device ids.
  return getJSON<AcReportList>(`/api/v1/ac-reports/list${qs}`, { signal, headers: which === 'server' ? adminHeaders() : {} });
}
// Admins: delete a report made here; stop a device reporting for `hours`
// (null = for good), or let it again.
export const deleteAcReport = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/ac-reports/${encodeURIComponent(id)}`);
export const blockAcReporter = (device: string, hours: number | null) =>
  sendJSON<{ until: string | null }>('PUT', `/api/v1/admin/ac-blocks/${encodeURIComponent(device)}`, { hours });
export const unblockAcReporter = (device: string) => sendJSON<void>('DELETE', `/api/v1/admin/ac-blocks/${encodeURIComponent(device)}`);

// This device's name, kept on the server (backend services/devices).
// `was`: the id this device had before (lib/deviceId), whose reports and
// rights move to this one.
export async function postDeviceName(name: string, was: string | null): Promise<void> {
  const res = await fetch('/api/v1/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [DEVICE_HEADER]: deviceId },
    body: JSON.stringify({ id: deviceId, name, ...(was ? { was } : {}) }),
  });
  if (!res.ok) throw new Error(`devices ${res.status}`);
}

// Whether this device sees the admin pages (backend services/admin), and
// how: as an admin person's client, or through ADMIN_LAN.
export type AdminPerson = { id: string; name: string; owner: boolean };
export type AdminMe = {
  admin: boolean; via: 'person' | 'lan' | null; person: AdminPerson | null; client: string | null;
  can_claim: boolean; own_network: boolean; lan_admin: boolean;
};
export function fetchAdminMe(signal?: AbortSignal): Promise<AdminMe> {
  return getJSON<AdminMe>('/api/v1/admin/me', { signal });
}

// The admin people and their clients (backend routes/admins).
export type AdminClient = {
  id: string; kind: 'apk' | 'pwa'; device_id: string | null; device_name: string | null;
  host: string | null; created: string; last_seen: string; me: boolean;
};
export type AdminPeople = Array<AdminPerson & { created: string; me: boolean; clients: AdminClient[] }>;
export type AdminLink = { id: string; code: string; expires_at: string };
// A link code as the admins page lists it: time left, or who used it.
export type AdminLinkRow = AdminLink & {
  person: { id: string; name: string }; by: string | null; created: string;
  state: 'live' | 'used' | 'expired';
  used: { at: string; device_name: string | null; kind: 'apk' | 'pwa' } | null;
};
export type AdminLogEntry = { at: string; what: string; by: string | null; device: string | null; target: string | null };

const sendJSON = <T,>(method: string, url: string, body?: unknown) =>
  getJSON<T>(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });

export const fetchAdminPeople = () => getJSON<{ people: AdminPeople }>('/api/v1/admin/people').then((r) => r.people);
export const fetchAdminLinks = () => getJSON<{ links: AdminLinkRow[] }>('/api/v1/admin/links').then((r) => r.links);
export const deleteAdminLink = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/links/${encodeURIComponent(id)}`);
export const fetchAdminLog = () => getJSON<{ entries: AdminLogEntry[] }>('/api/v1/admin/log').then((r) => r.entries);
/** A one-time code that links another client: to yourself, or (owner) to `person`. */
export const makeAdminLink = (person?: string) => sendJSON<AdminLink>('POST', '/api/v1/admin/link', person ? { person } : {});
export const addAdminPerson = (name: string) =>
  sendJSON<{ person: AdminPerson } & AdminLink>('POST', '/api/v1/admin/people', { name });
export const removeAdminPerson = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/people/${encodeURIComponent(id)}`);
export const removeAdminClient = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/clients/${encodeURIComponent(id)}`);
/** The first person claims the server, from its own network. */
export const claimServer = (name: string) =>
  sendJSON<{ key: string; person: AdminPerson }>('POST', '/api/v1/admins/claim', { name });

// A bug report or feedback, kept on the server for its owner, with the
// files picked for it (sent as form data then, given longer to upload).
export async function postFeedback(text: string, page: string, files: File[] = []): Promise<{ ok: boolean; code: string | null }> {
  try {
    if (files.length) {
      const form = new FormData();
      form.append('text', text);
      form.append('page', page);
      for (const f of files) form.append('files', f, f.name);
      await getJSON('/api/v1/feedback', {
        method: 'POST',
        headers: { 'X-OpenTB-Version': __APP_VERSION__ },
        body: form,
        timeoutMs: UPLOAD_TIMEOUT_MS,
      });
    } else {
      await getJSON('/api/v1/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenTB-Version': __APP_VERSION__ },
        body: JSON.stringify({ text, page }),
      });
    }
    return { ok: true, code: null };
  } catch (err) {
    // A proxy in front (nginx) refuses a too-large body with a page of
    // its own, not the backend's JSON.
    const e = err as HttpError;
    return { ok: false, code: e.code ?? (e.status === 413 ? 'PAYLOAD_TOO_LARGE' : null) };
  }
}

// The AC tab's request to the admins to turn on sharing (no daily cap).
export const askForAcSharing = () => sendJSON<{ ok: boolean }>('POST', '/api/v1/feedback/ac-sharing', {});

export type FeedbackFile = { id: string; name: string; size: number; type: string };
// count / first_at: a device's sharing requests come as one item, at its
// newest, with how many it sent and when the first was.
export type FeedbackItem = {
  count?: number; first_at?: string;
  at: string; device_id: string; device_name: string | null; app: string | null; page: string | null; text: string;
  id?: string; files?: FeedbackFile[];
};
export function fetchFeedback(signal?: AbortSignal): Promise<{ total: number; items: FeedbackItem[] }> {
  return getJSON<{ total: number; items: FeedbackItem[] }>('/api/v1/admin/feedback', { signal });
}

// One file sent with feedback (devices on the server's own network only).
export async function fetchFeedbackFile(feedbackId: string, fileId: string): Promise<Blob> {
  const res = await fetch(`/api/v1/admin/feedback/${feedbackId}/files/${fileId}`, {
    headers: { [DEVICE_HEADER]: deviceId, ...adminHeaders() },
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status, null, `feedback file → HTTP ${res.status}`);
  return res.blob();
}

// Messages from an admin to one device (backend services/deviceMessages):
// shown full screen when the app opens (components/DeviceMessages).
export type DeviceMessageMedia = { type: string; size: number };
export type InboxMessage = { id: string; at: string; text: string; media: DeviceMessageMedia | null; by: string | null };
export type SentMessage = InboxMessage & { to: string; to_name: string | null; push: boolean; seen_at: string | null };
export type AdminDevice = {
  id: string; name: string; push: boolean; kind: 'apk' | 'pwa' | null;
  last_seen: string | null; away_days: number | null; keep: boolean;
};
export type DeviceCleanup = { blocked: { at: string; count: number } | null; limit: number; one_day_limit: number; removed_30d: number };
export const fetchAdminDeviceList = () => getJSON<{ devices: AdminDevice[]; cleanup: DeviceCleanup }>('/api/v1/admin/devices');
export const keepDevice = (id: string, keep: boolean) => sendJSON<void>('POST', `/api/v1/admin/devices/${encodeURIComponent(id)}/keep`, { keep });
export const confirmDeviceCleanup = () => sendJSON<{ removed: number }>('POST', '/api/v1/admin/devices/cleanup');

export const fetchMyMessages = (signal?: AbortSignal) =>
  getJSON<{ messages: InboxMessage[] }>('/api/v1/device-messages', { signal }).then((r) => r.messages);
export const markMessageSeen = (id: string) => sendJSON<void>('POST', `/api/v1/device-messages/${encodeURIComponent(id)}/seen`);
export const fetchSentMessages = () => getJSON<{ messages: SentMessage[] }>('/api/v1/admin/device-messages').then((r) => r.messages);
export const deleteSentMessage = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/device-messages/${encodeURIComponent(id)}`);

/** Sends one device a message; how many notifications went out with it. */
export async function sendDeviceMessage(to: string, text: string, media: File | null, push: boolean): Promise<{ notified: number }> {
  const form = new FormData();
  form.append('to', to);
  form.append('text', text);
  if (media) form.append('media', media, media.name);
  if (push) form.append('push', '1');
  return getJSON<{ notified: number }>('/api/v1/admin/device-messages', { method: 'POST', body: form, timeoutMs: UPLOAD_TIMEOUT_MS });
}

/** A message's picture: this device's own, or (admin) any sent one. */
export async function fetchMessageMedia(id: string, admin = false): Promise<Blob> {
  const url = admin ? `/api/v1/admin/device-messages/${id}/media` : `/api/v1/device-messages/${id}/media`;
  const res = await fetch(url, {
    headers: { [DEVICE_HEADER]: deviceId, ...(admin ? adminHeaders() : {}) },
    signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status, null, `message picture → HTTP ${res.status}`);
  return res.blob();
}

// Every time info.stb throttled this server, for its owner: only
// answered on the server's own network (403 elsewhere).
export type ThrottleDevice = { id: string; name: string | null; calls: number };
export type ThrottleEvent = {
  at: string; kind: 'rotated' | 'paused'; pause_ms: number; calls_on_token: number;
  calls_last_minute: number; failed: boolean; url: string; devices: ThrottleDevice[];
};
export type ThrottleDay = { day: string; total: number; paused: number; failed: number };
export type ThrottleLog = {
  kept_days: number;
  total: number;
  today: ThrottleDay;
  by_day: ThrottleDay[];
  by_device: Array<{ id: string; name: string | null; throttles: number; calls: number }>;
  events: ThrottleEvent[];
};
// `only`: follow that one device, every other one left out.
export function fetchThrottleLog(limit: number, hide: string[] = [], only: string | null = null, days: string[] = [], signal?: AbortSignal): Promise<ThrottleLog> {
  const h = only ? `&only=${encodeURIComponent(only)}` : hide.length ? `&hide=${hide.map(encodeURIComponent).join(',')}` : '';
  const d = days.length ? `&days=${days.join(',')}` : '';
  return getJSON<ThrottleLog>(`/api/v1/admin/info-stb-throttles?limit=${limit}${h}${d}`, { signal });
}

// Settings → API status (admins).
export type ApiHealth = {
  name: 'info_stb' | 'mo_bi' | 'gtfs'; healthy: boolean; last_success_at: number | null; last_failure_at: number | null;
  consecutive_failures: number; last_error: string | null;
};
export type ApiOutage = {
  feed: 'info_stb' | 'mo_bi'; started: string; ended: string | null; minutes: number; state: 'down' | 'frozen'; error: string;
  checks: number; verdict: 'kept working' | 'went down too' | 'partly' | null;
};
export type ApiStatus = { now: Record<ApiHealth['name'], ApiHealth>; ongoing: ApiOutage[]; outages: ApiOutage[] };
export function fetchApiStatus(signal?: AbortSignal): Promise<ApiStatus> {
  return getJSON<ApiStatus>('/api/v1/admin/api-status', { signal });
}

// Settings → Vehicles with no model (admins).
export type UnknownRun = { from: number; to: number; count: number; lines: string[]; first_seen: string; last_seen: string };
export function fetchUnknownVehicles(signal?: AbortSignal): Promise<{ runs: UnknownRun[] }> {
  return getJSON<{ runs: UnknownRun[] }>('/api/v1/admin/unknown-vehicles', { signal });
}

// The server's version, for Settings → About.
export async function fetchServerVersion(): Promise<string | null> {
  const r = await getJSON<{ version?: string }>('/api/v1/_status');
  return r.version ?? null;
}
