# NaTB

A self-hostable, real-time public-transport companion for Bucharest. Browse
trams, trolleybuses, buses and metro lines on a live map, see arrivals at any
stop, follow a line as it traces itself across the city, and check service
alerts — installable as a PWA, runnable in two `docker compose up` commands.

NaTB is an independent re-implementation inspired by **[NexTB][nextb]** by
[rocristoi][rocristoi]. The original was a React Native / Expo mobile app
for iOS & Android with a Node.js companion API; NaTB is a web-first PWA
with a fresh TypeScript backend, designed to be deployed by anyone in
under a minute.

[nextb]: https://github.com/rocristoi/NexTB
[rocristoi]: https://github.com/rocristoi

---

## Features

- **Live map** — every stop on the Bucharest/Ilfov network, clustered for
  performance, dimmed OSM tiles for clarity.
- **Stop arrivals** — tap a stop, see what's coming and how far away each
  vehicle is, with AC status, passenger count and an inline vehicle
  pictogram. Polls every 10 s while a stop is selected.
- **Approaching-vehicle overlay** — when a stop is selected, live vehicles
  heading towards it are drawn on the map with their model photo and an
  orange polyline tracing back along each line. Configurable cap per
  line in Settings.
- **Lines index** — every line, grouped by mode (metro / tram / trolleybus
  / bus), searchable by number, colour-coded with the actual STB palette.
- **Line detail** — animated route polyline, live vehicle markers refreshed
  every 10 s, tour ⇄ retour toggle, all stops along the route, contextual
  alerts filtered to that line. Tour/retour selection is preserved in the
  URL for deep linking.
- **Service alerts** — STB notifications with HTML rendering, line tags and
  timestamps, refreshed every 5 minutes.
- **Faulty AC list** — community-curated, instance-local list of vehicles
  with broken air-conditioning. Reports surface as red "No AC" badges
  across the rest of the app.
- **PWA** — installable to a phone home-screen or a desktop dock. Service
  worker caches the app shell and OSM tiles; live API responses are never
  cached.
- **No tracking, no third-party CDNs** — everything ships from your own
  containers. The public API is open by default (no auth) for trivial
  self-hosting.

## Architecture

```text
┌─────────────┐  /api/*   ┌─────────────┐  HTTPS   ┌──────────────────────┐
│  frontend   │  proxied  │   backend   │  ────►   │ info.stb.ro          │
│ React + PWA │  ────►    │ Hono + Node │          │ maps.mo-bi.ro        │
│ nginx       │           │             │          │ gtfs.tpbi.ro         │
└─────────────┘           └──────┬──────┘          └──────────────────────┘
   :8080                         │
                                 ▼
                          ┌─────────────┐
                          │  postgres   │
                          │  :18-alpine │
                          └─────────────┘
```

- **`frontend/`** — React 19 + Vite + TypeScript + Tailwind 4 + Leaflet.
  Built as a static bundle and served by `nginx:alpine`. Same-origin proxy
  forwards `/api/*` to the backend container.
- **`backend/`** — Hono on Node 20-alpine. Pulls live vehicles and
  schedules from info.stb, passenger-count enrichment from mo-bi.ro,
  static schedule and stop catalogue from gtfs.tpbi.ro, and service
  alerts from info.stb's notifications endpoint. Persists GTFS, fleet
  data, AC reports and alerts to Postgres.
- **`db/`** (postgres:18-alpine) — single Postgres instance shared by the
  backend. Schema is managed by Drizzle migrations applied automatically at
  backend startup. Data lives in the `natb-pg-data` Docker volume.
- **`docker-compose.yml`** — orchestrates all three services with sensible
  defaults.

### Updating fleet data

Three image-baked CSVs drive the per-vehicle classification + AC tracking.
All seeds are hash-gated: on every backend startup the CSV's SHA-256 is
compared to the last-applied hash recorded in `seed_meta`. If unchanged,
the seed short-circuits and writes nothing.

| File | What it holds | Authoring |
| --- | --- | --- |
| `backend/data/vehicles.csv` | Per-fleet-# rows (currently 505 trams) | Generated from `data/tramvaie.csv` via the converter script |
| `backend/data/ranges.csv` | ID-range rows (buses + trolleybuses) | NaTB-maintained |
| `backend/data/modele.csv` | Per-model attributes (currently `has_ac`) | NaTB-maintained |

The community-curated tramvaie.csv lives separately at `data/tramvaie.csv`
in its original Romanian-column format. To pull in upstream updates:

```bash
# Replace data/tramvaie.csv with the latest upstream version, then:
python3 data/convert_tramvaie.py
docker compose build backend
docker compose up -d
```

`convert_tramvaie.py` translates the Romanian schema (`Nr parc`, `Tip`, …)
into the unified English schema with `transport_type=tram` added on every
row, writing the result to `backend/data/vehicles.csv`. The file is
committed to the repo so a fresh checkout doesn't require Python on the
build host. Running the script is only needed when upstream changes.

Edits to `ranges.csv` or `modele.csv` follow the same image-rebuild flow,
without the converter step.

The seeds are **CSV-authoritative**: every column the seed reads is
overwritten on each apply, and rows whose primary key is no longer present
in the CSV are deleted. Operator-managed tables (`no_ac_reports`, `alerts`)
are never touched.

## Quick start

```bash
git clone <this-repo>
cd NaTB
cp .env.example .env
docker compose up -d --build
```

- **Frontend**: <http://localhost:8080>
- **Backend** (direct, optional): <http://localhost:3000/health>

The backend takes ~40 s on first boot — it applies the Drizzle schema,
downloads the GTFS dataset (~9 MB, refreshed daily at 03:00 by default),
seeds `vehicle_models` from `tramvaie.csv` and warms STB auth. Subsequent
boots are sub-second when the GTFS feed and CSV are unchanged.

## Configuration

All knobs live in `.env`. The most commonly tuned variables:

| Variable | Default | Notes |
| --- | --- | --- |
| `FRONTEND_PORT` | `8080` | Host port the PWA is published on. |
| `BACKEND_PORT` | `3000` | Host port the API is published on. |
| `POSTGRES_PASSWORD` | `change-me` | Set this to a strong value before exposing the stack. |
| `GTFS_REFRESH_CRON` | `0 3 * * *` | Cron expression for the GTFS feed refresh (uses `TZ`). |
| `CORS_ORIGIN` | `*` | Restrict to a specific origin in production. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Per-IP rate-limit window. |
| `RATE_LIMIT_MAX` | `1800` | Requests per window per IP. |
| `INFO_STB_WORKERS` | `1` | Concurrent in-flight calls to info.stb. |
| `ALERTS_POLLER_ENABLED` | `true` | Background notifications mirror. |
| `POLYLINE_SWEEP_ENABLED` | `false` | Background sweep refreshing polylines, stops, and the `is_deviated` flag. |
| `INFO_STB_POLYLINE_STALE_AFTER_MS` | `1800000` | On-demand polyline refresh threshold (used by `/shape`). |
| `INFO_STB_STOPS_STALE_AFTER_MS` | `1800000` | On-demand stops refresh threshold (used by `/routes/{id}/stops`). |
| `LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error`. |

The full set, with explanations, is documented in `.env.example`. Backend-
and frontend-only variables for running each service standalone live in
`backend/.env.example` and `frontend/.env.example`.

## Development

```bash
# Backend (with TS hot-reload)
cd backend
cp .env.example .env
npm install
npm run dev          # listens on :3000

# Frontend (with Vite HMR)
cd frontend
cp .env.example .env # set VITE_API_PROXY_TARGET=http://localhost:3000
npm install
npm run dev          # listens on :5173, proxies /api to :3000
```

The frontend dev server speaks plain HTTP and won't register the service
worker (PWA features only kick in on the production build).

## Credits

NaTB stands on the shoulders of several public-good projects and
data sources. Specifically:

- **[NexTB][nextb] by [rocristoi][rocristoi]** — the original concept,
  the data integration patterns, and the per-tram model lookup table
  (now `data/tramvaie.csv`). NaTB is a separate re-implementation that
  inherited the project's starting point with attribution.
- **[STB][stb] (Societatea de Transport București)** — operates the
  network and publishes the real-time vehicle and service-alerts feeds
  at `info.stb.ro`.
- **[TPBI][tpbi] (Transport Public București-Ilfov)** — publishes the
  daily-updated GTFS dataset at `gtfs.tpbi.ro`.
- **[mo-bi.ro][mobi]** — exposes the public real-time passenger-count
  feed consumed by both NexTB and NaTB.
- **[Asociația Metrou Ușor][metrouusor]** — the community forum at
  `forum.metrouusor.com` whose ["Lista tramvaie STB"][lista] thread is
  the source of `tramvaie.csv`. Principal curator: forum user *V2A*,
  with edits from many regulars.
- **[OpenStreetMap][osm] contributors** — under the [Open Database
  License][odbl]. Tiles served from the OSM standard tile server.
- **[metrouusor.com][metrouusor]** — the wider portal documenting
  Bucharest's transit network, referenced for vehicle classifications.

[stb]: https://stbsa.ro
[tpbi]: https://tpbi.ro
[mobi]: https://mo-bi.ro
[metrouusor]: https://metrouusor.com
[lista]: https://forum.metrouusor.com/ViewTopic?topicId=5344
[osm]: https://www.openstreetmap.org
[odbl]: https://www.openstreetmap.org/copyright

## License

NaTB is licensed under the **GNU Affero General Public License v3.0**, the
same license as the upstream [NexTB][nextb] project. See [`LICENSE`](LICENSE)
for the full text.

In short: you may use, modify and redistribute this software, but if you run
a modified version as a network-accessible service, you must make the source
of your modifications available to the users of that service. This is what
"Affero" means.

The mapping data displayed in the app is © OpenStreetMap contributors,
ODbL. The transit data (vehicles, stops, schedules, alerts) is the property
of STB, TPBI and the upstream operators — NaTB only proxies it.
