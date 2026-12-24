import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { sql } from 'drizzle-orm';
import { config } from './config.js';
import { log } from './log.js';
import { db } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { clientContext, rateLimit } from './middleware/rateLimit.js';
import { ensureGtfs, startGtfsSync } from './services/gtfs.js';
import { seedAll } from './services/seeds.js';
import { warmStbAuth } from './services/stbAuth.js';
import { startAlertsSync } from './services/alertsSync.js';
import { syncRoutesToInfoStb } from './services/routesMapping.js';
import { startPolylineSync } from './services/polylineSync.js';
import { rebuildStopCatalogQuietly } from './services/stopCatalog.js';
import { startTicketOfficeSync } from './services/ticketOffices.js';
import { startAcVotes } from './services/acVotes.js';
import { startAcSync } from './services/acSync.js';
import { initDeviceLog } from './services/acDeviceLog.js';
import { initAcBlocks } from './services/acBlocks.js';
import { DEVICE_HEADER, cleanDeviceId, deviceContext, initDevices } from './services/devices.js';
import { initDeviceSeen, noteSeen } from './services/deviceSeen.js';
import { startDeviceCleanup } from './services/deviceCleanup.js';
import { initThrottleLog } from './services/throttleLog.js';
import { initPositionLog } from './services/positionLog.js';
import { initFeedback } from './services/feedback.js';
import { initMotionRatings } from './services/motionRatings.js';
import { initDeviceMessages } from './services/deviceMessages.js';
import { startAcExport } from './services/acExport.js';
import { startFleetRegistry } from './services/fleetRegistry.js';
import { startFleetExport } from './services/fleetExport.js';
import { startParcExport } from './services/parcExport.js';
import { fetchBusData, fetchDataset } from './services/mobi.js';
import * as upstreamHealth from './services/upstreamHealth.js';
import { sourceWatchStatus, startSourceWatch } from './services/sourceWatch.js';
import { startLineSweep } from './services/lineSweep.js';
import { untrustedMobiLines } from './services/mobiBackup.js';
import { noteUserRequest, trackUserRequest } from './services/userActivity.js';
import { stopsRouter } from './routes/stops.js';
import { routesRouter } from './routes/routes.js';
import { acReportsRouter } from './routes/acReports.js';
import { platesRouter } from './routes/plates.js';
import { initPlateReports } from './services/plateReports.js';
import { alertsRouter } from './routes/alerts.js';
import { ticketOfficesRouter } from './routes/ticketOffices.js';
import { weatherRouter } from './routes/weather.js';
import { pushRouter } from './routes/push.js';
import { devicesRouter } from './routes/devices.js';
import { appUpdateRouter } from './routes/appUpdate.js';
import { exportsRouter } from './routes/exports.js';
import { adminsRouter } from './routes/admins.js';
import { initAdmins } from './services/admins.js';
import { KEY_HEADER, initAccess } from './services/access.js';
import { accessGate, accessRouter } from './routes/access.js';
import { motionRatingsRouter } from './routes/motionRatings.js';
import { namedDevices } from './services/devices.js';
import { allSeen } from './services/deviceSeen.js';
import { fromOwnPage } from './services/admin.js';

// Boot stage gates the API. Until we're `ready`, /api/* returns 503 and
// /health reports the current stage so external probes can distinguish
// "still warming up" from "broken." Stages progress strictly forward.
type BootStage = 'starting' | 'migrating' | 'seeding' | 'loading_gtfs' | 'ready';
let bootStage: BootStage = 'starting';
const setStage = (s: BootStage) => {
  bootStage = s;
  log.info('boot stage', { stage: s });
};

const app = new Hono();

// CORS: OpenTB is meant to be self-hostable and openly callable. The default
// is `*` (any origin), but operators can lock the API to a specific frontend
// origin via CORS_ORIGIN.
app.use(
  '*',
  cors({
    origin: config.corsOrigin,
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', DEVICE_HEADER, 'X-OpenTB-Version', KEY_HEADER],
    maxAge: 600,
  }),
);

// Admin calls only from OpenTB's own pages. The admin session is a
// SameSite=Strict cookie, so another site's page never sends it, but a
// neighbour under the same site would: a call that changes something must
// carry this server's own address as its Origin (services/admin), and
// reads are refused to any page marked cross-site.
const ADMIN_PATH = /^\/api\/v1\/admins?\//;
app.use('/api/v1/*', async (c, next) => {
  if (ADMIN_PATH.test(c.req.path) && c.req.method !== 'OPTIONS') {
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.json({ error: 'ADMIN_ONLY' }, 403);
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !fromOwnPage(c)) return c.json({ error: 'OWN_PAGE_ONLY' }, 403);
  }
  await next();
});

// Healthcheck — open, no rate limit (Docker probes hit it constantly).
// Verifies the DB round-trip too: a Postgres outage would otherwise leave
// /health green while every API call 500s, which makes ops debugging slow.
// Also surfaces the boot stage so probes can tell "starting up" apart from
// "broken" — returns 503 with stage info until we're fully ready.
app.get('/health', async (c) => {
  try {
    await db.execute(sql`SELECT 1`);
    if (bootStage !== 'ready') {
      return c.json({ status: 'starting', stage: bootStage }, 503);
    }
    return c.json({ status: 'ok' });
  } catch (err) {
    log.error('healthcheck DB probe failed', { err: String(err) });
    return c.json({ status: 'degraded', error: 'DB_UNAVAILABLE' }, 503);
  }
});

// Gate /api/* during boot. The DB needs to exist, migrations applied,
// GTFS loaded. The polyline comparator is NOT a gate — it runs in the
// background after `ready` and routes serve GTFS shapes until the
// comparator has seen a fresh info.stb polyline for them.
app.use('/api/*', async (c, next) => {
  if (bootStage !== 'ready') {
    return c.json({ error: 'STARTING', stage: bootStage }, 503);
  }
  await next();
});

// Rate limit every public API route. Defends against accidental loops and
// trivial abuse; tune via RATE_LIMIT_* env vars.
app.use('/api/*', rateLimit);

// Someone is using the app (services/userActivity): the source watch and
// the line sweep wait while their request is answered.
// A person's call carries the app's device id; calls without one are
// programs (the LED arrivals board, scripts, the data repo copying the
// weekly files), which poll all day and would keep the watch from ever
// running. The device is also marked as seen (services/deviceSeen).
app.use('/api/*', async (c, next) => {
  const device = cleanDeviceId(c.req.header(DEVICE_HEADER));
  if (device && c.req.path !== '/api/v1/_status') {
    noteUserRequest();
    noteSeen(device);
    return trackUserRequest(next);
  }
  await next();
});

// Which device each call is for (services/devices): the info.stb
// throttle log says which devices the calls before a throttle were for.
app.use('/api/*', deviceContext);
// And which address (middleware/rateLimit): the info.stb queue gives each one a fair share.
app.use('/api/*', clientContext);

// Who may use the server: a new device needs an invite, a program a key
// (routes/access).
app.use('/api/*', accessGate);

// Cap request bodies on mutating endpoints. An AC report is
// `{vehicleNumber: "1234", status: "broken"}`, so 4 KiB is generous;
// feedback can carry 10 MB of files (services/feedback), plus the form
// around them.
const tooLarge = (c: Context) => c.json({ error: 'PAYLOAD_TOO_LARGE' }, 413);
for (const [path, kib] of [['/api/v1/ac-reports*', 4], ['/api/v1/devices', 4], ['/api/v1/feedback', 10 * 1024 + 64], ['/api/v1/admin/device-messages', 10 * 1024 + 64]] as const) {
  app.use(path, bodyLimit({ maxSize: kib * 1024, onError: tooLarge }));
}
// Every other call (plates, notifications, admin settings) is a small
// JSON object: 16 KiB at most.
const BIG_BODIES = new Set(['/api/v1/feedback', '/api/v1/admin/device-messages']);
const smallBody = bodyLimit({ maxSize: 16 * 1024, onError: tooLarge });
app.use('/api/*', (c, next) => (BIG_BODIES.has(c.req.path) ? next() : smallBody(c, next)));

// Mount every public router under /api/v1. The version prefix gives us
// room to ship breaking changes later without breaking existing API
// consumers — they'd opt into /api/v2 explicitly.
app.route('/api/v1', stopsRouter);
app.route('/api/v1', routesRouter);
app.route('/api/v1', acReportsRouter);
app.route('/api/v1', platesRouter);
app.route('/api/v1', alertsRouter);
app.route('/api/v1', ticketOfficesRouter);
app.route('/api/v1', weatherRouter);
app.route('/api/v1', pushRouter);
app.route('/api/v1', devicesRouter);
app.route('/api/v1', appUpdateRouter);
app.route('/api/v1', exportsRouter);
app.route('/api/v1', adminsRouter);
app.route('/api/v1', accessRouter);
app.route('/api/v1', motionRatingsRouter);

// The server's version (backend/package.json), shown in Settings → About.
// package.json sits next to dist/ in the image and next to src/ in dev.
const SERVER_VERSION: string = (() => {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8')).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

// Per-upstream health snapshot. Useful for ops + the frontend debug
// overlay. Lightweight: in-memory state, no upstream calls.
app.get('/api/v1/_status', (c) => {
  const ups = upstreamHealth.snapshotAll();
  const allHealthy = Object.values(ups).every((u) => u.healthy);
  return c.json({
    ok: allHealthy,
    version: SERVER_VERSION,
    upstreams: ups,
    source_watch: sourceWatchStatus(),
    // Lines where the mo-bi backup doesn't trust mo-bi's own line now.
    mobi_backup_untrusted: untrustedMobiLines(),
  });
});

// API documentation: a static OpenAPI YAML + a minimal HTML page that
// loads Swagger UI from a CDN. The spec is read once at startup; serving
// it costs an in-memory string copy per request. The docs sit behind
// the boot gate intentionally — surfacing "STARTING" through Swagger
// is harmless, and avoids special-casing the gate middleware.
const __dirname = dirname(fileURLToPath(import.meta.url));
// In dev the file lives at backend/openapi.yaml; the compiled bundle is
// at backend/dist/index.js so we have to climb one directory to find
// the spec. Try the bundled location first, fall back to the source tree.
function loadOpenApiSpec(): string {
  const candidates = [
    join(__dirname, '..', 'openapi.yaml'),
    join(__dirname, 'openapi.yaml'),
  ];
  for (const p of candidates) {
    try {
      return readFileSync(p, 'utf8');
    } catch { /* try next */ }
  }
  log.warn('openapi.yaml not found, /api/docs will 404');
  return '';
}
const OPENAPI_YAML = loadOpenApiSpec();
const SWAGGER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OpenTB API</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css" />
  <style>body { margin: 0; }</style>
</head>
<body>
  <div id="ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: '/api/docs/openapi.yaml',
      dom_id: '#ui',
      deepLinking: true,
      presets: [SwaggerUIBundle.presets.apis],
    });
  </script>
</body>
</html>`;
// The page loads its viewer from a CDN, so it runs sandboxed: as no site
// at all, it can't read OpenTB's storage (an admin's key) whatever the CDN
// serves. The spec it fetches is public anyway.
app.get('/api/docs', (c) => {
  c.header('Content-Security-Policy', 'sandbox allow-scripts');
  return c.html(SWAGGER_HTML);
});
app.get('/api/docs/openapi.yaml', (c) => {
  if (!OPENAPI_YAML) return c.json({ error: 'SPEC_UNAVAILABLE' }, 500);
  // Read by the sandboxed docs page, which counts as no site: open to all
  // even where CORS_ORIGIN limits the rest of the API.
  return c.body(OPENAPI_YAML, 200, { 'Content-Type': 'application/yaml; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
});

app.notFound((c) => c.json({ error: 'NOT_FOUND' }, 404));
app.onError((err, c) => {
  log.error('unhandled error', { err: String(err), stack: err instanceof Error ? err.stack : undefined });
  return c.json({ error: 'SERVER_ERROR' }, 500);
});

async function bootstrap() {
  // Start the HTTP server immediately so /health is reachable. /api/*
  // stays gated until we transition bootStage to 'ready'.
  serve(
    {
      fetch: app.fetch,
      port: config.port,
      hostname: '0.0.0.0',
    },
    (info) => {
      log.info('OpenTB backend listening', { port: info.port, cors: config.corsOrigin });
    },
  );

  // Apply DB migrations BEFORE anything else queries the DB. We hard-fail
  // if migrations don't apply: a misconfigured DB is unrecoverable from
  // here and silently running on a stale schema is worse than crashing.
  setStage('migrating');
  await runMigrations();

  // Reconcile fleet/model tables from the static CSVs (tramvaie.csv,
  // parc.csv, modele.csv). Hash-gated, so each is a cheap no-op when the
  // file hasn't changed since the last successful seed.
  setStage('seeding');
  await seedAll();

  // Device names, the info.stb throttle log and feedback:
  // files in local-data, read before the first call to info.stb.
  await initDevices();
  await initAdmins();
  await initThrottleLog();
  await initPositionLog();
  await initFeedback();
  await initMotionRatings(config.localDataDir);
  await initDeviceMessages();
  // When each device was last seen, and the clean-up of the ones gone for good.
  await initDeviceSeen();
  startDeviceCleanup();
  // Who may use the server; the first time, every device seen so far is let in.
  await initAccess({ dir: config.localDataDir, existing: [...namedDevices().map((d) => d.id), ...allSeen().keys()] });

  // STB auth refresh + GTFS load run before we open /api/*. The frontend
  // expects routes to be present and the alerts classifier needs auth.
  warmStbAuth();
  setStage('loading_gtfs');
  await ensureGtfs().then(() => syncRoutesToInfoStb()).catch((err) => {
    log.error('GTFS load + routes mapping failed (server will keep running)', { err: String(err) });
  });

  // AC reports by device, the reporting blocks and riders' plates: read
  // before the API opens, or the first calls after a restart would skip
  // the blocks and the daily caps, and their reports would never reach
  // the file.
  await initDeviceLog();
  await initAcBlocks();
  await initPlateReports();

  // Open the API. The polyline comparator runs in the background after
  // this — routes serve GTFS shapes until the comparator persists a
  // fresh info.stb polyline for them.
  setStage('ready');

  // Background tasks. After every scheduled GTFS refresh, re-sync the
  // routes-to-info.stb mapping in case upstream published or renamed a
  // line. (Metro/rail are GTFS-only by policy and aren't touched by
  // this sync; their stop / shape / arrival data comes straight from
  // GTFS so no separate warm step is needed.)
  startGtfsSync(async () => {
    await syncRoutesToInfoStb();
    await rebuildStopCatalogQuietly();
  });
  // The map's stops from the stop lists the last sweep left in the
  // database; the sweep rebuilds them as it goes.
  void rebuildStopCatalogQuietly();
  // Begin polling STB notifications. The poller upserts every 60 s; the
  // /api/alerts handler reads from the DB filtered by `last_seen_at`, so
  // dropped alerts disappear within ~90 s without coordinating reads.
  startAlertsSync();
  // Geometry sync loop. Runs forever in the background, hash-gating
  // per-polyline geometry recomputes; see polylineSync.ts.
  startPolylineSync();
  // Ticket offices: loaded once now, refreshed daily.
  startTicketOfficeSync();
  // AC verdicts fade with time: recomputed now and hourly.
  startAcVotes();
  // Weekly public files of this server's AC reports (one per finished week).
  startAcExport();
  // Register of every vehicle seen live, and the weekly fleet workbook.
  startFleetRegistry(async () => { await Promise.all([fetchBusData(), fetchDataset()]); });
  startFleetExport();
  startParcExport();
  // info.stb and mo-bi checked side by side, outages noted (local-data/source-watch).
  await startSourceWatch();
  await startLineSweep();
  // Sharing AC votes with other OpenTB servers over Nostr, if AC_SYNC=on.
  startAcSync().catch((err) => log.error('ac sync failed to start', { err: String(err) }));
}

bootstrap().catch((err) => {
  log.error('fatal bootstrap error', { err: String(err) });
  process.exit(1);
});
