# Bucharest GTFS feed (TPBI)

Standard GTFS Schedule feed published by **Transport Public
București-Ilfov (TPBI)**, the metropolitan area's combined transit
authority. Covers STB (city buses, trams, trolleybuses), Metrorex
(metro), and regional / suburban operators (STV, STCM, etc.).

## Access

- **URL**: `https://gtfs.tpbi.ro/regional/BUCHAREST-REGION.zip`
- **Auth**: none. Public HTTPS download.
- **Format**: GTFS Schedule v2, served as a zip archive containing
  the standard text files.
- **Update cadence**: not formally documented; in practice the feed
  refreshes irregularly — sometimes daily, sometimes after multi-day
  gaps. Hash the response and skip re-import when unchanged.

## Files included

| file | rough size | notes |
|---|---|---|
| `stops.txt` | ~4,600 rows | All stops, including parent stations and entrances. |
| `routes.txt` | ~200 rows | All routes (buses, trams, trolleybuses, metro, regional rail). |
| `trips.txt` | tens of thousands | One row per scheduled trip per service. |
| `stop_times.txt` | ~1.3M rows | Stop visits per trip. |
| `shapes.txt` | ~80k points | Per-direction polylines for routes. |
| `calendar.txt` | 5 service IDs | See below. |
| `calendar_dates.txt` | small | Exceptions (holidays, added services). |

## Calendar

Service IDs used by the feed:

| service_id | days active |
|---|---|
| `LV` | Monday through Friday |
| `S` | Saturday |
| `D` | Sunday |
| `SD` | Saturday + Sunday |
| `LD` | All seven days |

Plus `calendar_dates.txt` exceptions (`exception_type=1` adds a service
on a specific date, `exception_type=2` removes it). Holidays
typically appear as removals of the weekday service plus an addition
of the corresponding weekend service.

## Rate limiting

None observed on the zip download. Standard HTTP fetch; one request
returns the whole archive (~10-15 MB).

The upstream is a static file server; aggressive polling adds no value
because the feed updates at most daily. Hash-gated refresh is the
expected pattern.

## Known quirks

### Metro stops carry no arrival times
Every `stop_times.txt` row for metro routes (Metrorex; route_ids
starting with `9..`) has **empty `arrival_time` and `departure_time`**
fields. Metro schedules are conceptually frequency-based, but the feed
does not include a `frequencies.txt` either — there is no time data at
all for metro stops.

Consumers that filter on non-empty departure_time will return zero
arrivals for metro. The only way to surface metro service is to fall
back to "route X serves stop Y" without specific times.

### Parent-station model
Metro stations follow the GTFS parent-station pattern:

| field | parent value | child value |
|---|---|---|
| `location_type` | `1` (station) | empty or `0` (platform) |
| `parent_station` | empty | parent's stop_id |
| trips at this stop | none | one per direction |

Children with `location_type='2'` are entrance / stair markers, not
boarding points; they belong under a parent and shouldn't be queried
as standalone stops.

The parent has the canonical station name; querying arrivals for the
parent returns zero rows. Aggregating from the children gives the full
station service.

### Route splits at upstream level
Where a route serves two terminal branches (e.g. metro M5 → Râul
Doamnei vs M5 → Valea Ialomiței), the GTFS feed keeps them as a single
`route_id` differentiated by `direction_id` / `trip_headsign`. Other
data sources (notably info.stb, see [info-stb.md](./info-stb.md)) split
them into two independent line IDs. Cross-referencing the two requires
an alias mapping.

### Stop ID conventions
- Plain numeric (`14739`, `3130`) — standard surface-transit stops.
- Suffixed (`14698R`, `14698T`) — platform children of a parent
  station; the letter is operator-specific (R = direction toward
  Republica, T = toward Timpuri Noi, etc.).
- `PV1_`, `PV2_` prefixes — regional / suburban stops outside the
  Bucharest core; route ID prefixes match (`PV1_412`, `PV2_481`, …).
- `MREX_…` — Metrorex-internal trip IDs (visible in `trips.txt`).

### Route type encoding
Bucharest uses the standard GTFS `route_type` values:

| value | meaning |
|---|---|
| `0` | Tram |
| `1` | Metro |
| `2` | Rail (suburban) |
| `3` | Bus |
| `11` | Trolleybus |

Some operators may use extended (Hungarian-style) route types in other
feeds, but TPBI sticks to the basic set.
