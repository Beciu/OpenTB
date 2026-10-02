# How info.stb computes its ETAs

A small test suite that answers: is info.stb's arrival estimate a plain
distance / speed formula, does it factor in traffic, and could OpenTB compute
its own for the live vehicles info.stb gives no estimate for?

## Result (25 Sep 2026)

Data: 1,290 raw ETA-vehicle pairs sampled tonight (22:41-23:11, 14 stops, 30 min)
plus 3,222 pairs from earlier daytime watches (23-24 Sep, 16:40-20:45).

- **Position only, no live traffic, no clock.** When a vehicle stands still for
  45-180 s its ETA stays the same (61 cases, unchanged in 85%, median change 0 s).
  A traffic- or clock-aware estimate would count down while it waits.
- **Not one speed.** The implied speed is the line's planned running speed:
  trams a steady 13.3-13.4 km/h on every tram line; city buses 14-22 km/h per
  line; regional lines at night 25-44 km/h. Each line is tight (3-12% spread).
- **Best explanation: the timetable's planned running time from the vehicle's
  position to the stop.** Trams match TPBI's GTFS within 17 s (just the
  whole-minute rounding); several day bus lines run a fixed 6-29% slower than
  GTFS, a per-line factor that also changes with time of day, which suggests
  info.stb uses its own (rush-hour) running times.
- **Same type, same distance, same ETA.** Two vehicles of the same model at the
  same distance (+-150 m, >= 2 km, within 15 min): within 60 s in 89% of pairs
  (92% on the same line), within 120 s in 95%.
- **Accuracy at night:** vehicles followed to the stop arrived a median 12-20 s
  after the estimate, typical error about 1 min, even from 20+ min out.
  Daytime accuracy was not measured.
- **Coverage:** in the daytime watches info.stb gave no ETA to 34-45% of the
  live vehicles on the road (it lists about 3 per line); at night to 1%.

So OpenTB can estimate those vehicles the same way: distance along the route /
the line's speed learned from info.stb (error ~85-105 s), or better, the GTFS
running time from the vehicle's position times a per-line factor (~60-70 s).
Like info.stb's, such estimates ignore traffic.

## OpenTB's own estimate (backend/src/services/etaEstimate.ts)

Built from the result above, for the live vehicles info.stb leaves without an
ETA (it lists about three per line):

1. **info.stb's own curve.** Every ETA info.stb gives for a vehicle at a known
   distance is a point on its curve for that line and stop. The last 10 minutes
   of points are kept per (line, direction, stop), merged per 30 s and made
   monotone; an estimate reads the curve at the vehicle's distance.
2. **Shape between and beyond the points** comes from the GTFS running times
   (a run profile per line and stop, rebuilt per quarter hour from the trips
   passing each upstream stop around now; regional PV1 routes matched to the
   stop by position). Beyond the farthest point the last stretch's pace
   continues; with no points yet, planned time x the line's learned factor.
3. **No run profile** (stb-<id> lines): the same curve in plain distance, with
   the line's learned speed.
4. Rounded to whole minutes like info.stb; never earlier than the vehicle ahead;
   nothing for a vehicle waiting at its first stop, past the look-ahead window,
   or on a line info.stb gives no live ETA at all (a night bus waiting at the
   Piata Unirii hub would read "now" for half an hour).

API: live entries carry `eta_source` (`info_stb` | `estimate`) and `eta_model`
(the estimate before that poll's info.stb ETAs were learned, for monitoring).
The panel tags estimated times "estimated"; the timetable stays the fallback
for trips with no vehicle on the road.

Replay of the study data (`eta_replay.mjs`, predict-then-learn, 3,810 long
pairs): estimate within 60 s of info.stb's ETA for 95% (day 97%, night 89%),
exact minute 67%. Live case, predicting the farthest vehicle from the nearer
ones (1,216): within 60 s 94% (day 97%, night 85%), within 120 s 97%. For scale,
distance / class speed gets 58%. `estimate_unit_test.mjs`: 19 checks.

## Files

- `eta_sampler.mjs` - runs inside the backend container on the compiled
  modules; one stop every GAP_MS (default 3.5 s, use 6000), never a burst:

      docker cp tools/eta-study/eta_sampler.mjs opentb-backend:/app/
      docker exec -e SECONDS=1800 -e GAP_MS=6000 -e INFO_STB_VEHICLES_TTL_MS=1000 \
        -e INFO_STB_STOP_ARRIVALS_TTL_MS=1000 opentb-backend node /app/eta_sampler.mjs
      docker exec opentb-backend cat /app/eta_samples.jsonl > eta_samples.jsonl

- `eta_pairs_day.mjs` - turns saved /arrivals watch recordings into pairs
  (`eta_pairs_day.jsonl`); optional.
- `eta_analyze.py` - tests T1-T7, T10, T11 (speeds, formula fits, same-model
  pairs, standing still, per line, time of day, distance bands, reality check,
  coverage).
- `eta_schedule.py` - T8, T9, T12: compares each ETA with the GTFS running time
  from the vehicle's point to the stop (reads the DB through `docker exec`).

- `eta_replay.mjs` - replays pairs through the estimator inside the backend
  container (no upstream requests); `DEBUG_LINE=137` prints one line's readings.
- `estimate_unit_test.mjs` - unit checks of the estimator's pure parts.
- `live_watch.mjs` + `live_analyze.py` - live check through /arrivals, one stop
  every GAP ms: agreement with info.stb (out of sample), handover jumps when an
  estimated vehicle gets info.stb's ETA, arrival reality check.

Run the Python scripts from the folder holding the .jsonl files (numpy needed).
