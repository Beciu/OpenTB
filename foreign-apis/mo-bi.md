# mo-bi

Open API serving real-time vehicle positions and passenger-count data
for Bucharest's surface fleet. Run by **mo-bi.ro**, an independent
service that ingests operator AVL feeds and overlays passenger-count
data from on-board sensors.

## Base URL

```
https://maps.mo-bi.ro/api/
```

## Authentication

None. All endpoints are public HTTPS, no headers required, no token.

## Endpoints

### `GET /api/busData` — live vehicle positions

JSON. Returns the current snapshot of tracked vehicles.

```json
[
  {
    "vehicle": {
      "timestamp": 1778507880,
      "trip": {
        "routeId": "121",
        "directionId": 0
      },
      "vehicle": {
        "th_id": 4321,
        "id": "v-4321",
        "licensePlate": "B-123-ABC"
      },
      "position": {
        "latitude": 44.4321,
        "longitude": 26.0987
      }
    }
  }
]
```

- `timestamp` is **seconds** since epoch, not milliseconds. (Most other
  fields in adjacent endpoints use milliseconds — careful.)
- `th_id` is the operator's fleet number — the printed bus / tram
  number you see on the vehicle's side.
- `vehicle.vehicle` nesting is intentional: the outer `vehicle` field
  is a trip/position record, the inner `vehicle.vehicle` is the
  identity of the rolling-stock asset.

### `GET /api/nextArrivals/{stopId}` — predicted arrivals

JSON. Per-stop arrivals with predicted ETAs. `stopId` follows mo-bi's
own convention which generally matches the public GTFS IDs.

```json
{
  "name": "Piața Unirii",
  "address": "...",
  "lines": [
    {
      "id": 47,
      "name": "47",
      "direction": 1,
      "arrivingTime": 360
    }
  ]
}
```

- `arrivingTime` is seconds-until-arrival, integer (or string in some
  responses — defensive parsing recommended).
- `id` may be numeric or string depending on the operator backing the
  line.

### `GET /api/dataset` — passenger-count enrichment

JSON array. A bulk dataset keyed by vehicle (fleet number, or licence
plate). Includes the current on-board passenger count where available.

```json
[
  {
    "vehicle": {
      "vehicle": {
        "th_id": 4321,
        "id": "v-4321",
        "license_plate": "B-123-ABC"
      },
      "passenger_info": {
        "on_board": 12
      }
    }
  }
]
```

- `on_board` is the live passenger count; may be `null` for vehicles
  without sensors.
- Use `th_id` to join against other sources (info.stb's `fleet` field
  on a vehicle = the same number).
- Plate-based join (`license_plate`) is the fallback when `th_id` is
  missing.

Indexing pattern: build a `Map<th_id_string, entry>` once per fetch;
the dataset is large and lookups by plate or fleet number happen many
times per second under load.

### `GET /api/alertdata` — road-hazard alerts (NOT transit alerts)

GeoJSON `FeatureCollection`. Driver-sourced (Waze-shaped) road
incidents — potholes, construction, road closures. **Not STB
operational alerts** (those are info.stb-only). Useful only for
correlating road events with transit routes; mo-bi doesn't pre-link.

Feature `properties`:

```json
{
  "type": "HAZARD",
  "sub_type": "HAZARD_ON_ROAD_POT_HOLE",
  "city": "Vidra",
  "street": "Strada Busteni",
  "uuid": "b3a356e3-...",
  "time": "2026-05-08 19:45:22"
}
```

Type values observed: `HAZARD` (with sub_types `HAZARD_ON_ROAD_POT_HOLE`,
`HAZARD_ON_ROAD_CONSTRUCTION`), `ROAD_CLOSED`. Most entries are in the
Bucharest outer ring / suburban municipalities (Vidra, Bragadiru,
Măgurele, Dragomirești-Deal).

### `GET /api/trafficdata` — road traffic flow

Same shape as `alertdata`, separate feed for traffic-flow information
(congestion, slowdowns). Not transit-specific.

### `GET /api/searchPlace?q=<text>` — geocoding (OSM/Nominatim)

JSON. Returns Nominatim-shaped place records — neighbourhoods,
addresses, POIs. Free, no auth, no upstream key. Useful if you ever
need place-name search without operating your own geocoder. Returns
general OSM places, not transit-specific entries.

### `GET /api/Route?point=<lat,lon>&point=<lat,lon>&...` — GraphHopper navigation

Walking / driving routing (not transit). Returns `{ paths: [...] }`
with road geometry, distance, time. mo-bi uses this to plan
"walk-to-stop" segments in their UI. Free, no auth.

### Endpoints that exist but aren't useful for transit

`/api/login`, `/api/check-ip`, `/api/passenger-data`,
`/api/saveMapData`, `/api/getMapData`, `/api/saveGeoJson` —
authentication, identity check, and per-user map-data persistence for
the mo-bi web app's logged-in users. No transit data; ignore.

### What mo-bi does NOT have

Verified by walking the SPA's main bundle (zero matches for the
relevant strings):

- Route catalog / per-route metadata
- Route polylines (the bundle uses `Leaflet.polyline` only as a
  drawing utility; no transit-shape fetch)
- Per-route stop lists
- Daily timetables or schedule grids
- Trip identifiers / per-trip stop sequences
- Service-day calendar
- STB operational alerts (`/api/alertdata` is road-hazard data,
  separate concern)
- Metro AVL (no live position data for any metro line — Bucharest
  metro has no public AVL feed at all)

## Rate limiting

None observed for normal use. The upstream caches its own data (the
position feed updates ~every 10 seconds; the dataset less frequently),
so client-side throttling to that cadence is what mo-bi expects.

No 429s, no 4xx-on-rate-limit responses encountered in testing.
Sustained polling at 1 req/s on each endpoint runs cleanly. No auth
token to ban either, since there isn't one.

## Status codes

| code | meaning |
|---|---|
| `200` | OK |
| `404` | Stop not found (only on `/api/nextArrivals/{stopId}`) |
| `5xx` | Upstream issue (rare) |

## Known quirks

### Type loosening across fields
Numeric IDs sometimes come back as numbers, sometimes as strings, in
the same field across different rows. `directionId` is the worst
offender — `0`, `1`, `"0"`, `"1"` all appear. Parse defensively.

### Timestamp units differ from positions to dataset
The position-feed `timestamp` is in **seconds**. Other endpoints use
milliseconds. Sanity-check freshness checks before applying.

### Field nesting
The `vehicle.vehicle.{...}` double-nest is unusual but consistent
across all dataset and position responses. The outer `vehicle` is the
trip/position envelope; the inner `vehicle` is the rolling-stock
identity.

### Caching expectations
The upstream's underlying AVL refresh is ~10 seconds. Clients
polling faster than that get repeat data — there's no upside to
sub-10s polling on `/api/busData` or `/api/dataset`. A short
client-side TTL (~3-10 s) reduces upstream load without losing fidelity.
