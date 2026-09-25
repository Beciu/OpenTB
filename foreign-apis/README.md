# Foreign API reference

Field notes on the third-party APIs used by Bucharest-area transit
clients. Each document is standalone — pure description of what the
upstream serves, how to call it, what its rate limits look like, and
the quirks worth knowing before you integrate.

| API | doc | what it serves |
|---|---|---|
| Bucharest GTFS feed (TPBI) | [gtfs.md](./gtfs.md) | Schedule, routes, stops, polylines, trip identity, service calendars. Static zip. |
| info.stb (RADCOM SmartCity) | [info-stb.md](./info-stb.md) | Route catalog, live vehicle positions (per-route), per-stop arrivals, per-(line, stop, dir) full daily timetable, STB transit alerts, operator catalog. |
| mo-bi | [mo-bi.md](./mo-bi.md) | Live vehicle positions (bulk, all routes in one call), passenger counts, per-stop live arrivals. Also: geocoding, walking/driving routing, road-hazard data — none transit-specific. |

Findings here are empirical. Where the upstream behaviour is undocumented
or hostile (looking at you, `CABLE_CAR` for trolleybuses), the doc says
so and shows what we measured.

## Capability matrix (per upstream)

| Data type | info.stb | mo-bi | GTFS |
|---|---|---|---|
| Route catalog | ✓ `/lines` | ✗ | ✓ canonical |
| Single-line metadata | ✓ `/lines/{id}` | ✗ | ✓ |
| Polyline (per direction) | ✓ `/lines/{id}/direction/{dir}` | ✗ | ✓ `shape_id` |
| Per-route stops | ✓ same as above | ✗ | ✓ |
| Spatial stop catalog (bbox) | ✓ `/lines/v2/home/stops/{bbox}` | ✗ | ✗ |
| Live vehicles (per route) | ✓ `/lines/v2/{id}/vehicles/{dir}` | ✓ filter `/api/busData` | ✗ |
| Live vehicles (all in one call) | ✗ | ✓ `/api/busData` (1614 vehicles in ~400 KB) | ✗ |
| Per-stop live arrivals | ✓ `/lines/stops/{stopId}` | ✓ `/api/nextArrivals/{stopId}` | ✓ (computed from `stop_times`) |
| Per-(line, stop, dir) next N | ✓ `/lines/v2/{id}/stops/{stopId}` (capped at 3) | ✗ | ✓ |
| Per-(line, stop, dir) full daily timetable | ✓ `/lines/stop?stop_id=&selected_line_id=&direction=` | ✗ | ✓ via `stop_times` |
| Trip identity (`trip_id`, per-trip stop sequence) | ✗ | ✗ | ✓ only |
| Service calendars | ✗ | ✗ | ✓ only |
| STB operational alerts (reroutes, blockages, return-to-normal) | ✓ `/notifications` | ✗ (alertdata is road-hazard, separate) | ✗ |
| Passenger counts per vehicle | ✗ | ✓ `/api/dataset` (mo-bi-unique) | ✗ |
| Operator/agency catalog | ✓ `/agency` | ✗ | ✓ `agency.txt` |
| Geocoding | ⚠️ `/places?query=` (auth-gated) | ✓ `/api/searchPlace?q=` (OSM/Nominatim, free) | ✗ |
| Walking/driving routing | ✗ | ✓ `/api/Route?point=…&point=…` (GraphHopper) | ✗ |
| Road-traffic data + hazards | ✗ | ✓ `/api/trafficdata` + `/api/alertdata` | ✗ |

## What OpenTB exposes downstream

OpenTB normalizes across these three upstreams into one outbound REST API
(`/api/v1/...`). Conventions:

- **All ids are GTFS-native.** `stop_id` (e.g. `14739`, `14742R`) and
  `route_id` (e.g. `121`, `968`, `PV1_406`) come from TPBI's GTFS feed
  across every transit mode — surface, metro, rail. Treat them as
  opaque strings.
- **Mode-A vs mode-B routing — surface only.** A surface route's
  `info_stb_line_id` (nullable) is the mode discriminator. Mode-A
  surface routes (info.stb publishes them — tram, trolleybus, most
  buses) use info.stb for live + scheduled data; mode-B surface
  routes (info.stb doesn't carry them — today's regional PV1 lines)
  fall back to mo-bi for live and GTFS for scheduled. Selection is
  automatic and not visible as a request parameter; the chosen
  source is disclosed in response fields (`source` on /shape,
  /stops, /vehicles, /full).
- **Metro and rail are GTFS-only.** Shapes, stops, and schedules all
  come from TPBI's GTFS feed; info.stb is not consulted for these
  classes. No live-vehicle stream is available from any source.
- **All absolute times are UNIX seconds** (not milliseconds), even
  when an upstream emits ms. `arriving_time` (seconds from now) and
  `arriving_unix` (absolute) both appear on relevant responses.
  Time-of-day window parameters (`?from`, `?to` on /arrivals) use
  `HH:MM` or `HH:MM:SS` strings anchored to today in Europe/Bucharest.
- **Vehicle classes** are normalized to `tram | trolleybus | bus |
  metro | rail | unknown`. info.stb's `CABLE_CAR` becomes `trolleybus`.

The Swagger spec at `/api/docs` describes the outbound contract;
these docs describe the upstream contracts that feed it.
