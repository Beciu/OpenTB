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
import { keep, known } from './lib/kept';
import { metroColorOf } from './components/mapConfig';

export class HttpError extends Error {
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

// A call the server refused because this device isn't let in (needs an
// invite) or was asked for a new name: lib/access shows the right screen.
const ACCESS_ERRORS = new Set(['INVITE_REQUIRED', 'RENAME_REQUIRED']);
let onAccessRefused: ((code: string) => void) | null = null;
export const watchAccessRefusals = (fn: (code: string) => void) => { onAccessRefused = fn; };

async function request(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response> {
  const { timeoutMs, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    signal: withTimeout(rest.signal ?? undefined, timeoutMs),
    headers: {
      Accept: 'application/json',
      [DEVICE_HEADER]: deviceId,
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
    if (res.status === 403 && code && ACCESS_ERRORS.has(code)) onAccessRefused?.(code);
    throw new HttpError(res.status, code, `${url} → ${message}`);
  }
  return res;
}

async function getJSON<T>(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const res = await request(url, init);
  if (res.status === 204) return undefined as T;   // done, nothing to say
  return res.json() as Promise<T>;
}

// For answers that seldom change: what the last one was, see lib/kept.
async function getKept<T>(url: string, signal?: AbortSignal, adapt?: (raw: T) => T): Promise<T> {
  return keep(url, await (await request(url, { signal })).text(), adapt);
}

/* ---------- Stops ---------- */

export function fetchStops(signal?: AbortSignal): Promise<Stop[]> {
  return getKept<Stop[]>('/api/v1/stops', signal);
}
export const knownStops = () => known<Stop[]>('/api/v1/stops');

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

const routeUrl = (routeId: string, part = '') => `/api/v1/routes/${encodeURIComponent(routeId)}${part}`;

export function fetchRoutes(signal?: AbortSignal): Promise<Route[]> {
  return getKept<Route[]>('/api/v1/routes', signal, (all) => all.map(metroRoute));
}
export const knownRoutes = () => known<Route[]>('/api/v1/routes');

export function fetchRoute(routeId: string, signal?: AbortSignal): Promise<Route> {
  return getKept<Route>(routeUrl(routeId), signal, metroRoute);
}
// A line opened before, or else as the list of lines has it.
export const knownRoute = (routeId: string) =>
  known<Route>(routeUrl(routeId)) ?? knownRoutes()?.find((r) => r.route_id === routeId);

export function fetchRouteShape(routeId: string, signal?: AbortSignal): Promise<RouteShapeResponse> {
  return getKept<RouteShapeResponse>(routeUrl(routeId, '/shape'), signal);
}
export const knownRouteShape = (routeId: string) => known<RouteShapeResponse>(routeUrl(routeId, '/shape'));

export type RouteStops = { source: 'gtfs' | 'info_stb'; tour: Stop[]; retour: Stop[] };
export function fetchRouteStopsByDirection(routeId: string, signal?: AbortSignal): Promise<RouteStops> {
  return getKept<RouteStops>(routeUrl(routeId, '/stops'), signal);
}
export const knownRouteStops = (routeId: string) => known<RouteStops>(routeUrl(routeId, '/stops'));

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
  const res = await getKept<TicketOfficesResponse>('/api/v1/ticket-offices', signal);
  return res.ticket_offices ?? NO_OFFICES;
}
const NO_OFFICES: TicketOffice[] = [];
export const knownTicketOffices = () => known<TicketOfficesResponse>('/api/v1/ticket-offices')?.ticket_offices ?? NO_OFFICES;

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
  // An admin's server list carries report and device ids (the session cookie says who asks).
  return getJSON<AcReportList>(`/api/v1/ac-reports/list${qs}`, { signal });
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

// Whether this device may use the server (backend routes/access).
export type DeviceAccess = { access: 'ok' | 'invite' | 'rename'; invite_only: boolean; message?: string; by?: string };
export const fetchAccess = () => getJSON<DeviceAccess>('/api/v1/access');
export const redeemUserInvite = (code: string, name: string) =>
  sendJSON<{ ok: true; name: string }>('POST', '/api/v1/access/redeem', { code, name });

// Admins: user invites, access keys for programs, rename requests.
export type AccessAdmin = {
  invites: Array<{ id: string; by: string; created: string; expires_at: string }>;
  keys: Array<{ id: string; label: string; by: string; created: string; last_used: string | null }>;
  renames: Array<{ device: string; name: string | null; message: string; by: string; at: string }>;
};
export const fetchAccessAdmin = () => getJSON<AccessAdmin>('/api/v1/admin/access');
export const newUserInvite = () => sendJSON<{ id: string; code: string; expires_at: string }>('POST', '/api/v1/admin/access/invites');
export const cancelUserInvite = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/access/invites/${encodeURIComponent(id)}`);
export const newAccessKey = (label: string) => sendJSON<{ id: string; key: string; header: string }>('POST', '/api/v1/admin/access/keys', { label });
export const revokeAccessKey = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/access/keys/${encodeURIComponent(id)}`);
export const askRename = (device: string, message: string) =>
  sendJSON<void>('POST', `/api/v1/admin/devices/${encodeURIComponent(device)}/rename`, { message });
export const cancelRenameRequest = (device: string) => sendJSON<void>('DELETE', `/api/v1/admin/devices/${encodeURIComponent(device)}/rename`);

// Whether this device is signed in as an admin (backend routes/admins).
export type AdminPerson = { id: string; name: string; owner: boolean };
export type AdminMe = {
  admin: boolean; person: AdminPerson | null;
  session: { id: string; how: 'passkey' | 'approved' | 'code' | 'legacy'; fresh: boolean; until: string } | null;
  passkeys: number; passkeys_here: number; unclaimed: boolean;
};
export function fetchAdminMe(signal?: AbortSignal): Promise<AdminMe> {
  return getJSON<AdminMe>('/api/v1/admin/me', { signal });
}

// The admin people, their passkeys and signed-in devices (backend routes/admins).
export type AdminPasskey = { id: string; label: string; rp: string; created: string; last_used: string | null };
export type AdminSession = {
  id: string; how: 'passkey' | 'approved' | 'code' | 'legacy'; kind: 'apk' | 'pwa'; label: string;
  host: string | null; created: string; last_seen: string; me: boolean;
};
export type AdminPeople = Array<AdminPerson & {
  created: string; me: boolean; invite_until: string | null; passkeys: AdminPasskey[]; sessions: AdminSession[];
}>;
export type AdminInvite = { code: string; expires_at: string };
export type AdminApproval = { id: string; label: string; kind: 'apk' | 'pwa'; ip: string | null; created: string; expires_at: string; choices: number[] };
export type AdminLogEntry = { at: string; what: string; by: string | null; device: string | null; target: string | null };

const sendJSON = <T,>(method: string, url: string, body?: unknown) =>
  getJSON<T>(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });

export const fetchAdminPeople = () => getJSON<{ people: AdminPeople }>('/api/v1/admin/people').then((r) => r.people);
export const fetchAdminLog = () => getJSON<{ entries: AdminLogEntry[] }>('/api/v1/admin/log').then((r) => r.entries);
export const fetchApprovals = () => getJSON<{ requests: AdminApproval[] }>('/api/v1/admin/approvals').then((r) => r.requests);
export const answerApproval = (id: string, number: number) => sendJSON<void>('POST', `/api/v1/admin/approvals/${encodeURIComponent(id)}`, { number });
export const refuseApproval = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/approvals/${encodeURIComponent(id)}`);
export const addAdminPerson = (name: string) =>
  sendJSON<{ person: AdminPerson } & AdminInvite>('POST', '/api/v1/admin/people', { name });
export const newAdminInvite = (id: string) => sendJSON<AdminInvite>('POST', `/api/v1/admin/people/${encodeURIComponent(id)}/invite`);
export const removeAdminPerson = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/people/${encodeURIComponent(id)}`);
export const removeAdminPasskey = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/passkeys/${encodeURIComponent(id)}`);
export const removeAdminSession = (id: string) => sendJSON<void>('DELETE', `/api/v1/admin/sessions/${encodeURIComponent(id)}`);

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

// The question about the vehicle movement: this device's score, and (admins) everyone's.
export async function postMotionRating(score: number): Promise<void> {
  await getJSON('/api/v1/motion-ratings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenTB-Version': __APP_VERSION__ },
    body: JSON.stringify({ score }),
  });
}
export type MotionRatings = {
  // counts: how many 1s, 2s, 3s, 4s and 5s. Newest answer first.
  total: number; average: number | null; counts: number[];
  items: Array<{ at: string; device_id: string; device_name: string | null; app: string | null; score: number }>;
};
export const fetchMotionRatings = (signal?: AbortSignal) => getJSON<MotionRatings>('/api/v1/admin/motion-ratings', { signal });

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
    headers: { [DEVICE_HEADER]: deviceId },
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
    headers: { [DEVICE_HEADER]: deviceId },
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
