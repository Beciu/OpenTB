# info.stb — RADCOM SmartCity API (Bucharest STB)

Public-facing API serving real-time bus / tram / trolleybus tracking,
service alerts, and timetable data for STB SA (Societatea de Transport
București). Implemented by RADCOM as part of their SmartCity platform.

## Base URL

```
https://info.stb.ro/api/web/v2-6/
```

The `v2-6` segment is part of the path; older versions are not served.

## Authentication

A two-tier scheme: a fixed set of static "app fingerprint" headers, plus
a rotating `User-Info` token minted via the auth endpoint.

### Static headers (required on EVERY request, including `/user/auth`)

`App-key` is info.stb.ro's own web-app identity, so it is not published
here. To find it, open info.stb.ro in a browser with the developer tools'
Network tab open and look at the headers of any request to `/api/web/...`.
OpenTB reads it from `INFO_STB_APP_KEY` in `.env`.

`App-Id` is not fixed: info.stb.ro's web app makes a random UUID v4 per
browser (kept in localStorage) and sends it with `/user/auth` and with
every call. info.stb counts its request budget per App-Id (see "Rate
limiting"), so OpenTB makes a new one for every token.

| header | value | notes |
|---|---|---|
| `App-Id` | a random UUID v4 | One per token; the same one on `/user/auth` and on every call with that token. |
| `App-key` | `<INFO_STB_APP_KEY>` | Paired secret. The real value contains a comma; it is part of the key. |
| `Source` | `ro.radcom.smartcity.web` | Client product family. |
| `OS-Type` | `Web` | |
| `App-Version` | `1.0.0` | |
| `Device-Name` | `Chrome` | Free-form, but must be present. |
| `OS-Version` | `Linux` | Free-form. |
| `Lang` | `ro` | Romanian. `en` accepted on some endpoints. |
| `Accept` | `application/json` | |

Missing any of these → HTTP 400. The values match RADCOM's web SPA
bundle; treat them as a hardcoded fingerprint, not configuration.

### Token acquisition

```http
GET /api/web/v2-6/user/auth
```

Response:

```json
{ "user_info": "$2a$10$BXCazY9.B12Z9O7FHov2y..." }
```

The string is bcrypt-shaped but used as an opaque session token. Pass on
every subsequent call as the `User-Info` header.

Tokens are issued instantly, no body, no rate limit observed on the auth
endpoint itself.

### CORS

`Access-Control-Allow-Origin: *`, but the only allowed request headers
are `Content-Type`, `Authorization`, `X-Requested-With`. The required
`App-Id` / `App-key` / `User-Info` are **not** in this list, so the API
cannot be called directly from a browser tab on a different origin — the
preflight rejects the custom headers. Server-side or same-origin proxy
only.

## Endpoints

### `GET /user/auth` — mint a token

See above.

### `GET /notifications?limit=100&offset=0` — service alerts

JSON. Returns the active notifications feed (delays, reroutes, planned
events). Pagination via `limit` / `offset`.

```json
{
  "notifications": [
    {
      "id": 7365,
      "created_at": 1778507880000,
      "message": "Liniile 69, 79 ...",
      "title": "Liniile 69, 79 ...",
      "lines": [
        { "id": 138, "name": "69", "type": "BUS", "color": "#E94E1B", ... }
      ]
    }
  ]
}
```

Notifications carry per-alert `lines` array marking affected routes.
HTML entities (`&#537;`, etc.) appear in the strings; decode before
display.

### `GET /lines?lang=ro` — all lines

**Protobuf** (not JSON). Returns the master list of operator lines:
buses, trams, trolleybuses, metro, regional rail. Schema is RADCOM's
internal `ResponseGetVehiclesDTO`-style shape. Relevant per-line fields:

- Line ID (numeric, internal to RADCOM)
- Name (`47`, `M1`, `184E`, …)
- Type — see "Vehicle types" below
- Color (`#RRGGBB`)
- Operator logo URL (path includes operator slug — `stbsa`, `metrorex`, etc.)

### `GET /lines/{lineId}/direction/{dir}?lang=ro` — route shape + stops

**Protobuf**. `dir` is `0` or `1`. Returns the per-direction polyline
plus the ordered stop list.

- Polyline field carries a Google-encoded polyline string nested inside
  the protobuf message (field 9 → bytes containing the encoded string)
- Stops field (field 12) is a repeated submessage with stop ID, name,
  lat, lon.

### `GET /lines/v2/{lineId}/vehicles/{dir}?lang=ro` — live vehicles

**Protobuf**. Active vehicles on the given line and direction, one
`tag 1` message each. Field names are from the definitions inside
info.stb's own web app (`ResponseGetLineVehiclesDTO`, read 24 Dec 2026):

| Tag | Name | Meaning |
|---|---|---|
| 1 | `id` | RADCOM's own vehicle id |
| 2, 3 | `lat`, `lng` | position |
| 4 | `code` | fleet number |
| 5 | `transport_type` | see "Vehicle types" below |
| 6 | `has_disability` | 1 = wheelchair accessible (low floor or ramp), 0 = not |
| 8 | `icon_type` | 0 = regular, 1 = Santa icon |

There is no speed, heading or passenger count; an earlier version of this
note said there was. `has_disability` was checked on 305 vehicles of 20
lines: every bus, trolleybus and low-floor tram had 1, and the 60 with 0
were all V3A and V2A trams. OpenTB reads it in `fetchVehicles`.

### `GET /lines/stops/{stopId}` — per-stop arrivals

JSON. Lines arriving at a given stop, with ETAs. The `stopId`
convention matches GTFS for **surface vehicles only** (bus, tram,
trolleybus). For metro/rail stops the upstream uses its OWN numeric
ID space — see "Metro stop ID space" below. Calling this endpoint
with a GTFS metro stop_id generally returns an empty `lines` array.

```json
{
  "lines": [
    {
      "id": 61,
      "name": "47",
      "type": "TRAM",
      "color": "#BE1622",
      "direction": 1,
      "direction_name": "...",
      "arriving_time": 360,
      "is_timetable": false,
      "has_disability": null,
      "current_capacity": null,
      "organization": { "logo": "https://info.stbsa.ro/src/img/avl/stbsa/logos/logo2024.png", ... }
    }
  ]
}
```

- `arriving_time` is seconds until arrival.
- `is_timetable: true` means the ETA came from the schedule, not from
  live AVL.
- `current_capacity`: how full the vehicle is, in percent (the web app
  draws steps at 33 and 66). It was `null` on all 76 line entries checked
  on 24 Dec 2026.

### `GET /lines/v2/{lineId}/stops/{stopId}` — per-stop arrivals + full schedule

**Protobuf**. A strict superset of `/lines/stops/{stopId}` — returns
every line serving the stop with next-arrival ETAs *and* the full daily
hourly grid for the queried line.

The `lineId` in the URL is largely cosmetic: the response includes
every line at the stop regardless. The only effect of `lineId` is sort
order (queried line first) and which line's block gets the full hourly
grid populated (other line blocks omit it).

Top-level message shape:

```text
top tag 1 (envelope)
├─ tag 1  string  "STATION"
├─ tag 2  bytes   <line block — REPEATED, one per line at this stop>
│  ├─ tag 1   varint   line id                  (e.g. 232 → "253")
│  ├─ tag 2   string   short name               ("253", "455")
│  ├─ tag 3   string   type                     ("BUS", "TRAM", …)
│  ├─ tag 4   string   colour                   ("#1D71B8")
│  ├─ tag 5   string   description / street     ("Sos. Morarilor, …")
│  ├─ tag 6   varint   direction                (0 or 1)
│  ├─ tag 7   string   headsign                 ("Parcul Teilor")
│  ├─ tag 8   varint   arriving_time            (seconds, next bus)
│  ├─ tag 9   bytes    upcoming                 (REPEATED, ~3 entries)
│  │  ├─ inner tag 1  varint  flag              (0 or 1)
│  │  ├─ inner tag 2  varint  seconds-until-arrival
│  │  └─ inner tag 3  varint  flag              (usually 1)
│  ├─ tag 10  varint   flag
│  ├─ tag 11  bytes    hourly grid              (REPEATED, ~20 hours)
│  │  ├─ inner tag 1  string  hour digits       ("05", "06", …)
│  │  └─ inner tag 2  string  minute strings    ("34", "44", …) REPEATED
│  ├─ tag 12  bytes    organization             (logo URL + id)
│  └─ tag 13  varint   flag
├─ tag 3   string  stop name                    ("Soseaua Pantelimon")
├─ tag 4   string  stop description             ("Sos. Morarilor, …")
└─ tag 9   varint  flag
```

**Important consumer note**: a parser that walks all `tag 9` fields
across line blocks unions their ETAs together. To get the requested
line's upcoming ETAs only, filter line blocks by inner `tag 1` matching
the URL's `lineId`.

Example — querying line 232 at stop 7619 returns:

```text
Line block #1 (id=232, "253", dir=0, "Parcul Teilor")
  arriving_time = 300s
  upcoming:  300s, 360s, 660s
  hourly grid (20 rows, 04–23):
    05: :09, :22, :33, :43, :53
    06: :03, :12, :21, :29, :37, :45, :53
    07: :01, :08, :20, :26, :32, :38, :44, :50, :57
    …

Line block #2 (id=869, "455", dir=0, "Bd. Basarabia")  ← also at this stop
  arriving_time = 840s
  upcoming:  840s, 1560s, 2760s
  (no hourly grid — line 869 wasn't the requested one)
```

Hour and minute fields are **ASCII strings** (e.g. `"05"`, `"34"`),
not numeric varints. The hourly grid is the upstream equivalent of
GTFS's `stop_times.txt` filtered to one (route, direction).

Practical takeaway: one call to this endpoint covers the work of
`/lines/stops/{stopId}` (next ETA per line) and the legacy
`/lines/stop?...` daily-timetable lookup put together.

Pass the **info.stb-native** `stopId` for metros — calling with a
GTFS metro stop_id returns empty.

### `GET /lines/stop?stop_id=X&selected_line_id=Y&direction=Z` — legacy daily timetable

**Protobuf** (mislabeled `application/json`). Older endpoint with a
similar payload shape — same line block structure, same hourly grid in
`tag 11`. Superseded by `/lines/v2/{lineId}/stops/{stopId}` above,
which covers the same data with a cleaner URL form. Kept here for
reference; new integrations should prefer the v2 form.

OpenTB's stop arrivals use it with `stop_id` alone. **The line block is
numbered differently from the v2 form.** From the web app's
`ResponseLineDTO` (24 Dec 2026), in `tag 10` of the answer:

| Tag | Name |
|---|---|
| 1, 2, 3, 4 | `name`, `id`, `type`, `color` |
| 5 | `direction_name` |
| 6 | `arriving_time` |
| 7 | `is_timetable` |
| 8 | `direction` |
| 9 | `arriving_times`: 1 `timetable`, 2 `arrivingTime`, 3 `has_disability` |
| 10 | `timetable` (hourly grid) |
| 13 | `has_disability` (same as the first arrival's) |

Up to 0.6.3 OpenTB read tag 7 as the direction. Lines shown from the
timetable then came out as direction 1, which was wrong at stops that a
line serves in both directions. The answer's own `tag 11` is the stop's
`has_disability`; OpenTB does not use it.

### `GET /lines/{lineId}?lang=ro` — single-line full payload

**Protobuf** (mislabeled `application/json`; ignore the
`Content-Type` header). Returns the full per-direction payload for
one line: polyline (Google-encoded), the ordered stop list, terminus
name, color, type, organization. Effectively equivalent to
`/lines/{lineId}/direction/{dir}` but emits one direction's worth of
data per call without explicit `dir` selection — the response embeds
which direction was returned.

### `GET /lines/v2/home/stops/{south}/{west}/{north}/{east}` — bbox stop catalog

**Protobuf** (`application/octet-stream`). Takes a bounding box as
four path segments, **latitude first**: south, west, north, east (any
other order returns an empty body). Returns every stop in the box:
surface stations, metro stations and ticket offices. Each stop is a
`fn=1` repeated sub-message:

```text
fn=1 msg:
  fn=1   varint     stop_id (info.stb-native, surface or metro)
  fn=2   double     latitude
  fn=3   double     longitude
  fn=4   string|msg name (sometimes nested for partial-string encoding)
  fn=6   string     type ("STATION", "SUBWAY_STATION", "TICKET_OFFICE")
  fn=10  string     color (`#RRGGBB`)
```

Useful for warming a stop catalog quickly without walking every line.
At tight bboxes (~50 m), returns just metadata; at wider bboxes,
returns the full mix.

### Ticket offices

Ticket offices and ticket vending machines are catalog stops of type
`TICKET_OFFICE` (142 across Bucharest + Ilfov in September 2026;
machines are named "TVM …"). Their detail card comes from
`GET /lines/stops/{stopId}` (JSON):

```json
{
  "lines": [],
  "name": "Piata Progresul",
  "description": "Sos. Giurgiului nr. 79, sector 4",
  "transport_type": "TICKET_OFFICE",
  "ticket_office": {
    "ticketOfficeSchedule": { "weekday": "06:00-20:00", "saturday": "06:00-20:00", "sunday": "06:00-13:00" }
  },
  "has_disability": false
}
```

- `description` is the street address.
- Schedule values are `"HH:MM-HH:MM"`, `"00:00-24:00"` for non-stop,
  or `"INCHIS"` (closed). A few use dots (`"06.00-13.00"`).
- `has_disability` was `false` for every office when surveyed.
- No other fields (no photo, no payment methods).

### `GET /agency?lang=ro` — operator catalog

**JSON**. Returns the list of transit operators known to info.stb.
Shape: `{ "organizations": [{ id, name, selected, logo }, ...] }`.
Known IDs observed: 2 (METROREX), 35 (Serviciul Transport Voluntari),
37 (Regio Serv Transport), etc. Useful as a sanity reference for the
`operator` field we derive from the `organization.logo` URL elsewhere.

### `GET /places?query=<text>` — place search (auth-gated)

JSON, but **412 in our standard auth flow**. The endpoint is
documented in the SPA bundle but doesn't accept the same `User-Info`
token that the rest of `/lines/*` accepts — likely uses a different
auth scope (user-account-bound for the "favorites / saved places"
flow). Not currently usable for anonymous transit queries.

## Rate limiting

**Update, 24 Dec 2026: a new App-Id was not refused at any volume tried.**

| | capped test | OpenTB 0.6.3 in production |
|---|---|---|
| App-Id | one new random UUID, one token | a new random UUID per token, kept 30 min |
| calls | vehicle positions, lines 942 and 140, both directions | all of OpenTB's info.stb calls |
| volume | 588 in 300 s (118/min), one at a time | at least ~285 per token (vehicle lists alone) |
| 412s | 0; all 588 returned 200 | 0 from 21 Dec 14:05 UTC to 24 Dec 10:23 UTC |
| latency | median 55 ms, p95 89 ms | not measured |

The test stopped at its own 5-minute cap, not at a limit. Before 0.6.3,
with the fixed App-Id, OpenTB logged about 4,200-4,800 412s on most days.

Several calls at once, the same day: 32 timetable calls (`/lines/stop`)
per row, one token and App-Id per worker, each level run once going up
and once coming down (4 once):

| at once | total time | 412s |
|---|---|---|
| 1 | 4.97 s, 4.79 s | 0 |
| 2 | 2.31 s, 2.40 s | 0 |
| 3 | 1.51 s, 1.86 s | 0 |
| 4 | 1.17 s | 0 |

The time per call stayed the same (139-160 ms median), so info.stb served
them side by side.

Short bursts of vehicle calls, later that day: 4, 6, 8, 10, 12, 16 and 20
at once, three bursts each, 1.2 s apart. All 354 calls returned 200, with
an App-Id per request and with one App-Id for all (8, 14 and 20 at once).
The median stayed at 57-76 ms up to 16 at once; at 20 it was 98 ms with an
App-Id each and 64 ms with a single one. The test stopped at its own cap
of 20, so the real limit is unknown. A steady load at these levels was
not tried.

What this does and does not show:

- 588 calls in 5 minutes is a lower bound. The real limit, if a new
  App-Id has one, is unknown.
- An hourly or daily limit, and lower limits on other endpoints (stop
  arrivals, for example), were not tested.
- The fixed App-Id was probably refused because of that ID itself (worn
  out by months of use, or blocked). A small budget that applies to
  every App-Id does not fit these numbers.
- info.stb may also have relaxed its limits after 21 Dec. The fixed
  App-Id was not tried again, so this is not ruled out.

**Update, 21 Dec 2026: the budget is per App-Id.** Measured that day,
12 vehicle calls a second apart on a fresh token each time:

| App-Id | auth path | result |
|---|---|---|
| the one fixed App-Id OpenTB had sent for months | `/user/auth` | 200, 200, then 412 × 10 |
| the same fixed App-Id | `/proxy/user/auth` | 200, then 412 × 11 |
| a new random UUID | `/user/auth` | 10 × 200, 2 × 500 |
| a new random UUID | `/proxy/user/auth` | 10 × 200, 2 × 500 |

So a fresh token no longer helps on a worn-out App-Id. A new App-Id with
each new token does. The web app now gets its token from
`/proxy/user/auth` (sending only `App-key` and `App-Id`), which answers
`{ "data": { "userInfo": "…" } }`; `/user/auth` still works and still
answers `{ "user_info": "…" }`.

The notes below are from before that change.

**The throttle is per-`User-Info`-token, not per-IP.**

Empirically measured (rapid sequential calls):

- One token serves **~25-30 requests** before being flagged.
  *(Correction, 24 Dec 2026: this was measured with the fixed App-Id and
  does not hold for a new one, which made 588 calls on one token without
  a 412. See the update at the top of this section.)*
- Past that, every subsequent request with that token returns
  **HTTP 412** with no body, fast-fail (~11 ms response). The token
  appears to be checked at request entry before any real work.
- The flag is **permanent for the token's lifetime** — no amount of
  waiting will unblock it. The token is effectively dead.
- Recovery: mint a fresh token via `/user/auth` and use that. The new
  token gets a fresh budget. Old tokens stay banned.
- The **IP itself is not blocked**. Fresh processes from the same IP
  with new tokens succeed while long-running processes reusing a
  cached token are 412-locked.

This means clients that cache `User-Info` for any meaningful TTL
(minutes) will hit the wall and need an "on 412, invalidate token,
retry" path. Clients that mint a fresh token per call won't hit the
limit at any reasonable rate (tested at 4 req/s, no problem).

### Other observations

- No per-second or per-minute rate limit observed on the IP alone.
- `/user/auth` itself is not throttled at reasonable rates.
- The `/notifications` endpoint can return 412 for an unrelated reason
  documented in the upstream's own client as "auth no longer valid" —
  the recovery is the same (mint a new token), but it suggests the 412
  is overloaded.

## Status codes

| code | meaning |
|---|---|
| `200` | OK |
| `400` | Required static headers missing / wrong values |
| `412` | Token over budget, OR (on `/notifications` specifically) auth invalid |
| `500` | Upstream error (rare) |

## Vehicle types

Returned in the `type` field on lines and stop-arrivals payloads:

| info.stb `type` | actual vehicle class |
|---|---|
| `BUS` | Bus |
| `TRAM` | Tram |
| `CABLE_CAR` | **Trolleybus** |
| `METRO` | Metro |
| `RAIL` | Suburban rail |

The `CABLE_CAR → trolleybus` mapping is RADCOM-specific and consistent
across responses. There are no actual cable cars in the system.

## Quirks worth flagging

### Stop ID space — surface and metro

info.stb maintains a single internal numeric stop-id namespace covering
both surface and metro stops. Per-stop endpoints take just an integer
and dispatch to one stop, so the ids are internally unambiguous.

**Surface stops usually but not always match GTFS numerics.** Most
surface stop ids info.stb returns happen to coincide with TPBI GTFS
`stop_id` values — a useful coincidence we relied on for a while.
**It is not a guarantee.** Confirmed counter-example (mid-2026): stop
`3334` is "Piața Sf. Vineri" served by line 655 in info.stb's catalog;
GTFS has no `3334`. GTFS's "Piața Sfanta Vineri" is `11072`. Coords
match within ~30 m but the ids don't. Treat info.stb stop ids as
**a separate namespace** that frequently overlaps with GTFS for
surface stops but isn't a subset relation. OpenTB's outbound API
prefixes info.stb-sourced stops with `istb_<n>` to keep them
disambiguated from GTFS ids.

**Metro/rail stop ids are in a clearly disjoint range** —
empirically `9539`–`12355` in mid-2026, covering ~124 stops.
The GTFS metro ids (`14716`, `99050`, …) don't work against
`/lines/stops/{stopId}` or `/lines/v2/{lineId}/stops/{stopId}`.

Notable wrinkle for metros: multi-line interchange stations (e.g.
Piața Unirii, served by M1+M3+M2) get **separate info.stb IDs per
service line** (e.g. `9552` for M1+M3, `9543` for M2). info.stb
tracks each platform-direction-line tuple separately; there is no
upstream "station" concept to collapse them under.

Coordinates from info.stb are at the platform level — each
direction has its own (slightly different) lat/lon. They do not
align with the corresponding GTFS stops: typically 30–50 m apart,
with multi-line interchanges drifting further (up to ~150 m)
because the two sources pick different platform-or-entrance anchors.
We do not attempt to reconcile them.

### Live data is surface-vehicle only

`/lines/stops/{stopId}` for a metro or rail stop returns zero lines.
Metros appear in `/lines` (with `type: METRO`) but their per-vehicle
endpoint returns empty (no per-train AVL). For metro service info,
use `/lines/v2/{lineId}/stops/{stopId}` (above) for upcoming arrival
times and `/lines/{lineId}/direction/{dir}` for the line's stop list.

### Line ID multiplicity

Some logical routes get split into multiple line IDs (notably metro
M5, whose two branches each have their own ID). `/lines` is the
source of truth for the canonical line list.

### Encoded polyline

The route shape polyline is nested inside a protobuf message AND is
a Google-encoded polyline string. Two-stage decode: protobuf to
extract the bytes field, then polyline decode to get the latlon list.

### No trip identity

info.stb's data model is **stop- and time-centric**, not trip-centric.
There is no stable per-run identifier anywhere across the endpoints:
arrivals are emitted as bare seconds-until values (`/lines/stops/...`,
`/lines/v2/.../stops/...`), timetables as per-hour minute grids
(`/lines/stop?...`), live vehicles as fleet-number + position
(`/lines/v2/{id}/vehicles/{dir}`) — never a trip identifier that
correlates a vehicle across stops or a scheduled run across timetable
queries. If you need GTFS-style `trip_id` semantics, GTFS is the only
source. You can synthesize a pseudo-identity locally from
`(line_id, direction, hour, minute)` for the SAME stop's timetable
across polls, but you cannot use it to follow a run from one stop to
the next — adjacent stops' timetables are independent on the wire and
must be pattern-matched by departure minute to reconstruct continuity.

### Mislabeled Content-Type

Several "JSON" endpoints in fact return protobuf. Known offenders:

- `/lines/{lineId}?lang=ro` — `application/json` header, protobuf body
- `/lines/stop?stop_id=&selected_line_id=&direction=` —
  `application/json` header, protobuf body

Don't trust the `Content-Type` header; inspect the leading bytes
(`0a` / `08` / `12` are typical protobuf tag bytes) before deciding
how to decode.

### Token rotation strategy
Mint every token with a new random App-Id and send that App-Id with
every call made with the token (see "Rate limiting"). Given the
per-token budget, a safe usage pattern is:
- Hold one token and reuse it.
- On the first 412, immediately invalidate the cached token; the next
  call mints a fresh one.
- Do **not** retry with the same token after a 412 — it's permanently
  dead.
- Optional: proactively rotate every ~20 calls to stay well under the
  budget.
  *(Correction, 24 Dec 2026: not needed with a new App-Id per token. The
  ~25-30 call budget was measured with the fixed App-Id.)*
