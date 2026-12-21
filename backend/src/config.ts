import path from 'node:path';

function num(v: string | undefined, def: number): number {
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : def;
}

// CORS_ORIGIN can be:
//   - "*" (default) — open API, any origin
//   - a single origin like "https://opentb.example.com"
//   - a comma-separated list "https://a.example.com,https://b.example.com"
export type PolylineSweepTarget = 'all' | 'alerts_present' | 'likely_diverted';

function parsePolylineSweepTarget(raw: string | undefined): PolylineSweepTarget {
  if (raw === 'alerts_present' || raw === 'likely_diverted') return raw;
  return 'all';
}

function parseCorsOrigin(raw: string | undefined): string | string[] {
  if (!raw || raw.trim() === '' || raw.trim() === '*') return '*';
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length === 1 ? parts[0]! : parts;
}

export const config = {
  port: num(process.env.PORT, 3000),
  corsOrigin: parseCorsOrigin(process.env.CORS_ORIGIN),
  // New devices need a user invite from an admin (services/access), once
  // the server has an owner. INVITE_ONLY=off leaves the app open to all.
  inviteOnly: process.env.INVITE_ONLY !== 'off',
  // Postgres connection — required; the backend refuses to start without it.
  databaseUrl: process.env.DATABASE_URL ?? '',
  gtfsZipUrl: process.env.GTFS_ZIP_URL || 'https://gtfs.tpbi.ro/regional/BUCHAREST-REGION.zip',
  gtfsRefreshCron: process.env.GTFS_REFRESH_CRON || '0 3 * * *',
  // Static CSVs baked into the image at build time. Operator workflow for
  // updating these is "edit + rebuild image"; no runtime mutation.
  staticDataDir: process.env.STATIC_DATA_DIR || path.resolve('./data'),
  mobi: {
    busData: process.env.MOBI_BUS_DATA || 'https://maps.mo-bi.ro/api/busData',
    nextArrivals: process.env.MOBI_NEXT_ARRIVALS || 'https://maps.mo-bi.ro/api/nextArrivals/',
    dataset: process.env.MOBI_DATASET || 'https://maps.mo-bi.ro/api/dataset',
  },
  // mo-bi throttle. Concurrency + per-worker minimum interval, applied
  // uniformly to every mo-bi fetch (busData, dataset, nextArrivals).
  // mo-bi is more robust than info.stb so defaults are looser — 2
  // workers × 250 ms = 8 sustained req/s ceiling. Cap is well above
  // any realistic single-instance usage; lower it if you're hosting
  // many tabs or want to be conservative.
  mobiWorkers: num(process.env.MOBI_WORKERS, 2),
  mobiWorkerIntervalMs: num(process.env.MOBI_WORKER_INTERVAL_MS, 250),
  // info.stb endpoints. Defaults point at the upstream's v2-6 API.
  // Override to swap API versions, route through a proxy, or aim at a
  // local mock. Some endpoints take path params appended at call time:
  //   vehicles      → ${url}/${lineId}/vehicles/${dir}
  //   lineDirection → ${url}/${lineId}/direction/${dir}
  //   stopArrivals  → ${url}/${stopId}
  // Query strings (?lang=ro, ?limit=...&offset=...) are appended in code.
  infoStb: {
    // The App-Id / App-key pair info.stb.ro's own web app sends to its
    // API. Kept out of the code and the repo: set them in .env (see
    // foreign-apis/info-stb.md for where to find them).
    appId: process.env.INFO_STB_APP_ID || '',
    appKey: process.env.INFO_STB_APP_KEY || '',
    auth: process.env.INFO_STB_AUTH_URL || 'https://info.stb.ro/api/web/v2-6/user/auth',
    notifications: process.env.INFO_STB_NOTIFICATIONS_URL || 'https://info.stb.ro/api/web/v2-6/notifications',
    lines: process.env.INFO_STB_LINES_URL || 'https://info.stb.ro/api/web/v2-6/lines',
    vehicles: process.env.INFO_STB_VEHICLES_URL || 'https://info.stb.ro/api/web/v2-6/lines/v2',
    lineDirection: process.env.INFO_STB_LINE_DIRECTION_URL || 'https://info.stb.ro/api/web/v2-6/lines',
    stopArrivals: process.env.INFO_STB_STOP_ARRIVALS_URL || 'https://info.stb.ro/api/web/v2-6/lines/stops',
    // Legacy per-stop endpoint (protobuf, query-string form). Returns
    // multi-ETA per line plus honest has_disability — used in place of
    // /lines/stops for richer data.
    stopArrivalsLegacy: process.env.INFO_STB_STOP_ARRIVALS_LEGACY_URL || 'https://info.stb.ro/api/web/v2-6/lines/stop',
    // Stop catalog by bounding box — `${url}/{south}/{west}/{north}/{east}`.
    // Source of the ticket-office list (type TICKET_OFFICE).
    homeStops: process.env.INFO_STB_HOME_STOPS_URL || 'https://info.stb.ro/api/web/v2-6/lines/v2/home/stops',
  },
  // How often the ticket-office list (locations, addresses, opening
  // hours) is re-read from info.stb. It changes rarely; default daily.
  ticketOfficesRefreshMs: num(process.env.TICKET_OFFICES_REFRESH_MS, 24 * 60 * 60 * 1000),
  // Vehicle position must be at most this old to be considered "fresh".
  // Stale vehicles are filtered out per line in the arrivals response.
  vehiclePositionMaxAgeMs: num(process.env.VEHICLE_POSITION_MAX_AGE_MS, 120_000),
  // Rate limit (per IP) for the API. Set wide on purpose: the actual
  // upstream pressure on info.stb.ro is bounded by the semaphore-1 +
  // TtlCache in stbInfo.ts, not by this cap. We only need a number that
  // sits above any realistic human usage (~50/min/user, even across
  // parallel tabs or a NAT) and below a runaway poll-loop bug
  // (≥ 6000/min from a setInterval(fn, 10)). 30/sec/IP threads the needle.
  // Proxies in front of the backend that append to X-Forwarded-For:
  // 1 = OpenTB's own nginx (the frontend container); 2 when another
  // reverse proxy (nginx, Caddy…) sits in front of OpenTB. Decides which
  // address is the visitor's (middleware/rateLimit clientKey).
  trustedProxyHops: Math.max(1, num(process.env.TRUSTED_PROXY_HOPS, 1)),
  // Files this server keeps for its owner, outside the database (e.g. the
  // AC reports by device, services/acDeviceLog). ./local-data on the host.
  localDataDir: process.env.LOCAL_DATA_DIR || path.resolve('./local-data'),
  rateLimit: {
    windowMs: num(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
    max: num(process.env.RATE_LIMIT_MAX, 1800),
  },
  // Per-call timeout for upstream HTTP fetches (info.stb.ro auth, mo-bi,
  // GTFS download). Keeps a hung upstream from blocking callers indefinitely.
  upstreamTimeoutMs: num(process.env.UPSTREAM_TIMEOUT_MS, 15_000),
  // info.stb is slower to accept a connection than the others: on 21 Dec
  // 2026 its TLS handshake took 4-10 s, at times more, and Node's default
  // 10 s connect limit failed most calls ("fetch failed"). Up to 20 s to
  // connect, and 30 s for the whole call (the queue waits 30 s too).
  infoStbConnectTimeoutMs: num(process.env.INFO_STB_CONNECT_TIMEOUT_MS, 20_000),
  infoStbTimeoutMs: num(process.env.INFO_STB_TIMEOUT_MS, 30_000),

  // In-process cache TTLs for the per-upstream fetchers (ms). Each
  // matches its source's observed refresh cadence — tuning above the
  // upstream's refresh rate buys nothing (stale data); below it just
  // burns bandwidth. Defaults are conservative and should rarely need
  // changing; expose them so operators running against alternate
  // mock/proxy upstreams (or testing degradation behaviour) can dial.
  cacheTtls: {
    // info.stb /lines/v2/{id}/vehicles/{dir} — upstream AVL ping cycle.
    infoStbVehiclesMs: num(process.env.INFO_STB_VEHICLES_TTL_MS, 10_000),
    // info.stb /lines/stops/{stopId} — upstream server-side ETA recompute.
    infoStbStopArrivalsMs: num(process.env.INFO_STB_STOP_ARRIVALS_TTL_MS, 30_000),
    // info.stb /lines — route catalog, near-static.
    infoStbLinesMs: num(process.env.INFO_STB_LINES_TTL_MS, 24 * 60 * 60 * 1000),
    // mo-bi /api/busData — full-fleet position dump.
    mobiBusDataMs: num(process.env.MOBI_BUS_DATA_TTL_MS, 3_000),
    // mo-bi /api/dataset — passenger-count enrichment.
    mobiDatasetMs: num(process.env.MOBI_DATASET_TTL_MS, 3_000),
  },
  // Number of concurrent in-flight calls allowed against info.stb.ro
  // across all endpoints. Each "worker" is a permit on a shared
  // semaphore in stbInfo.ts; each worker also holds its OWN User-Info
  // token (per-slot token model, see stbAuth.ts). When one worker's
  // token gets 412'd (over budget), only that worker's token is
  // invalidated and rotated — the other workers continue with their
  // own valid tokens. Without per-slot tokens, a 412 cascaded across
  // all workers; with them, 4 workers run cleanly and quadruple the
  // sustainable throughput. Tune up further only after measuring 412
  // frequency at higher values.
  infoStbWorkers: num(process.env.INFO_STB_WORKERS, 4),
  // BASE cooldown duration (ms) after a 412 throttle. Doubles on each
  // consecutive 412 (no successful fetch in between) up to
  // INFO_STB_COOLDOWN_MAX_MS. Resets to base on the next 2xx response.
  // This auto-tunes to penalty depth: a transient throttle clears at
  // 60 s, a deep penalty grows to multi-minute silence until info.stb
  // forgets us. Default 60 s.
  infoStbCooldownMs: num(process.env.INFO_STB_COOLDOWN_MS, 60_000),
  // Ceiling on the exponentially-grown cooldown. Default 15 min — past
  // this point doubling stops helping and you're probably IP-blocked.
  infoStbCooldownMaxMs: num(process.env.INFO_STB_COOLDOWN_MAX_MS, 15 * 60_000),
  // Per-worker minimum interval between fetches (ms). Each worker
  // slot waits at least this long since IT LAST fetched before firing
  // another request. With N workers and X ms interval, sustained
  // throughput caps at N/(X/1000) req/s. Default 0 — pacing disabled;
  // the semaphore (INFO_STB_WORKERS) is the only cap on concurrency,
  // and info.stb's per-token 412 cooldown handles burst control
  // organically. Raise to 200-500 ms if you observe persistent 412
  // throttling and want to spread calls more evenly.
  infoStbWorkerIntervalMs: num(process.env.INFO_STB_WORKER_INTERVAL_MS, 0),
  // After this many ms with no fresh info.stb polyline for a route,
  // the cached polyline is treated as stale and the API falls back to
  // alert-only state (geometry verdict reads as null). Default 30 min
  // tolerates short upstream outages but degrades cleanly to GTFS-
  // canonical behavior when info.stb is sustained-unavailable.
  infoStbPolylineStaleAfterMs: num(process.env.INFO_STB_POLYLINE_STALE_AFTER_MS, 30 * 60_000),
  // Same idea for the per-direction stop list. Stops share an upstream
  // call with polylines so the comparator refreshes both together; this
  // gates the on-demand block-on-stale read path.
  infoStbStopsStaleAfterMs: num(process.env.INFO_STB_STOPS_STALE_AFTER_MS, 30 * 60_000),
  // Geometry divergence threshold in metres. Two polylines are
  // considered "deviated" when the mean of (for each info.stb point,
  // distance to the nearest GTFS segment) exceeds this. Calibrated
  // against known-deviated routes during testing; tune up if quiet
  // routes get false-positive flagged, down if obvious reroutes get
  // missed.
  geometryDivergenceThresholdM: num(process.env.GEOMETRY_DIVERGENCE_THRESHOLD_M, 60),
  // Which subset of routes the polyline comparator sweeps each cycle.
  //
  //   'all'             — every route with an info.stb mapping (default).
  //   'alerts_present'  — only routes whose alert_deviation_state is
  //                       'likely' or 'unknown' (some active alert; the
  //                       'unlikely' / "running normally" routes skipped).
  //   'likely_diverted' — only routes flagged 'likely' by the alert
  //                       classifier (operator confirms rerouted/blocked).
  //
  // Narrowing the target reduces sustained per-IP load on info.stb at
  // the cost of slower divergence detection for routes that DON'T
  // currently have an alert. 'likely_diverted' is the tightest setting
  // — it's also the riskiest because info.stb's polyline can shift
  // before any alert posts.
  polylineSweepTarget: parsePolylineSweepTarget(process.env.POLYLINE_SWEEP_TARGET),
  // Master kill-switch for the alerts poller background loop. When
  // false, the poller never starts — no notifications are mirrored
  // from info.stb, the `alerts` table ages out within 90 s, and
  // `routes.alert_deviation_state` freezes at its last-computed value.
  // /api/alerts returns whatever survives the 90 s active window then
  // empties. Useful when info.stb is throttling us hard and we want
  // to stop poking it on every endpoint, not just the comparator.
  // Default true.
  alertsPollerEnabled: process.env.ALERTS_POLLER_ENABLED !== 'false',
  // How often the alerts poller fetches info.stb's notifications feed.
  // Each poll = one upstream request. The 90 s active window is set
  // wider than this interval so a single transient failure doesn't
  // flicker alerts out of the API. Default 60 s — raising it past 90 s
  // means dropped alerts can briefly disappear and come back, so stay
  // <= ~60 s if you want stable surface behaviour.
  alertsPollIntervalMs: num(process.env.ALERTS_POLL_INTERVAL_MS, 60_000),
  // Master kill-switch for the polyline comparator's sweeps. On by
  // default — one sweep refreshes polylines, stops (the map's stop
  // catalog), and the is_deviated flag in a single pass. Off, lines
  // refresh only when someone opens them (/shape or /stops).
  polylineSweepEnabled: process.env.POLYLINE_SWEEP_ENABLED !== 'false',
  // When the sweep runs (Europe/Bucharest): once a night, after the
  // 03:00 GTFS update, when nobody needs info.stb's call budget.
  polylineSweepCron: process.env.POLYLINE_SWEEP_CRON || '30 3 * * *',
  // Minimum interval (ms) between consecutive pair fetches inside a
  // single comparator sweep (the nightly one). Comparator-only — INFO_STB_WORKER_INTERVAL_MS
  // applies to all info.stb traffic; this one caps the sweep on top.
  // Total sweep time falls out as pairs_swept * interval; with the
  // default 5 s and 402 eligible pairs, a full sweep takes ~33 min.
  // Smaller filters (POLYLINE_SWEEP_TARGET = alerts_present / likely_diverted)
  // sweep fewer pairs and finish proportionally faster at the same
  // interval. Set to 0 to disable comparator-side pacing entirely
  // (relies on INFO_STB_WORKER_INTERVAL_MS / the worker pool to throttle).
  polylineSweepIntervalMs: num(process.env.POLYLINE_SWEEP_INTERVAL_MS, 5_000),
  // Web Push for favourite-stop notifications (services/pushNotify).
  // Empty keys turn push off: /push/key answers 503 and nothing is sent.
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject: process.env.VAPID_SUBJECT || 'mailto:noreply@opentb.local',
  },
  // Sharing AC reports with other OpenTB servers over public Nostr relays
  // (services/acSync). Off unless AC_SYNC=true ("on", the old value, too). Any OpenTB server's summary
  // counts, under the safeguards in services/syncPolicy; keys (npub… or
  // hex, comma-separated) in NOSTR_TRUSTED_KEYS always count, those in
  // NOSTR_BLOCKED_KEYS never do. NOSTR_TRUST=listed: only trusted keys.
  acSync: {
    enabled: ['true', 'on'].includes((process.env.AC_SYNC || '').trim().toLowerCase()),
    trust: (process.env.NOSTR_TRUST || 'open').toLowerCase() === 'listed' ? 'listed' as const : 'open' as const,
    trustedKeys: (process.env.NOSTR_TRUSTED_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean),
    blockedKeys: (process.env.NOSTR_BLOCKED_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean),
    // Public relays to rank at start-up; empty = the built-in list.
    relays: (process.env.NOSTR_RELAYS || '').split(',').map((s) => s.trim()).filter(Boolean),
    // How many of the best-ranked relays to publish to and read from.
    maxRelays: num(process.env.NOSTR_MAX_RELAYS, 5),
  },
  log: {
    level: process.env.LOG_LEVEL || 'info',
  },
};

export type Config = typeof config;
