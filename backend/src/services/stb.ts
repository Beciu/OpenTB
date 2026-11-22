// Service-alerts client for info.stb.ro. The token + low-level header
// recipe live in stbAuth.ts; this module is only the alerts call.
//
// Endpoint is /api/web/v2-6/notifications under the same auth as the rest
// of the v2-6 API. (The legacy /v2/api/web/notifications returns the SPA
// HTML now — apparently retired or moved during a redesign.)

import { buildHeaders, invalidateUserInfo } from './stbAuth.js';
import { config } from '../config.js';
import { log } from '../log.js';
import { UpstreamError } from './upstreamHealth.js';

// `?limit=100&offset=0` is the fixed query the upstream expects on the
// notifications endpoint. Appended to the configurable base URL so an
// override host doesn't need to know about the query shape.
const notificationsUrl = () => `${config.infoStb.notifications}?limit=100&offset=0`;

export type StbAlertLine = { name: string; color: string };
export type StbAlert = {
  id: number;
  title?: string;
  message?: string;
  created_at?: number;
  lines?: StbAlertLine[];
  // Added by the poller when persisting: `likely` / `unlikely` /
  // `unknown` — see alertClassifier.ts. Upstream doesn't send this;
  // it's a computed field exposed on /api/alerts for the frontend.
  deviation_state?: 'likely' | 'unlikely' | 'unknown';
} & Record<string, unknown>;

export type StbAlertsResponse = {
  notifications?: StbAlert[];
} & Record<string, unknown>;

export async function fetchAlerts(maxAttempts = 3): Promise<StbAlertsResponse> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let headers: Record<string, string>;
    try {
      headers = await buildHeaders({
        'Content-Type': 'application/json',
        'Accept-Language': 'en,en-CA;q=0.9,ro;q=0.8',
      });
    } catch (err) {
      lastErr = err;
      continue;
    }
    if (!headers['User-Info']) {
      lastErr = new UpstreamError('info_stb', 'no_auth', 'token unavailable');
      continue;
    }
    try {
      // Deadline like the other info.stb calls: a stalled alerts reply must
      // not hold one of the shared info.stb sockets for undici's 300 s.
      const res = await fetch(notificationsUrl(), { headers, signal: AbortSignal.timeout(config.upstreamTimeoutMs) });
      if (res.status === 412) {
        // 412 on the alerts path historically means "auth no longer valid";
        // re-auth and retry. (On the lines/vehicles path it's throttling —
        // different service, different semantics, hence not shared logic.)
        log.info('STB alerts returned 412, refreshing auth');
        invalidateUserInfo();
        continue;
      }
      if (!res.ok) throw new UpstreamError('info_stb', 'http', `notifications returned ${res.status}`);
      return (await res.json()) as StbAlertsResponse;
    } catch (err) {
      lastErr = err;
      log.warn('STB alerts fetch failed', { attempt, err: String(err) });
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new UpstreamError('info_stb', 'network', 'alerts unavailable');
}
