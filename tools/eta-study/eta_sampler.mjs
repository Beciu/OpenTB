// ETA sampler: raw info.stb arrival times next to raw vehicle positions,
// to find out how info.stb computes its ETAs. Runs inside the backend
// container on the compiled modules (same request pool, auth and 412
// handling as the app). One stop at a time, never a burst.
//
// Per stop visit: /lines/stop (every line's upcoming ETA list with
// is_timetable flags) -> for each line with live ETAs, the vehicles of
// that line+direction and info.stb's own shape + stop list for it. Each
// approaching vehicle gets its along-route distance and the number of
// stops still to pass; ETAs are paired to vehicles nearest-first (the
// only pairing possible: info.stb never says which vehicle an ETA is for).
//
// Env: SECONDS (default 1500), GAP_MS between stop visits (default 3500).
// Run with INFO_STB_*_TTL_MS=1000 so every visit is a fresh upstream read.

import fs from 'node:fs';

const stb = await import('/app/dist/services/stbInfo.js');
const geo = await import('/app/dist/services/geo.js');
const veh = await import('/app/dist/services/vehicles.js');

const STOPS = (process.env.STOPS || '6886,7428,7025,3684,3418,6061,6131,3785,3818,3854,7462,7512,3196,3826').split(',');
const SECONDS = Number(process.env.SECONDS || 1500);
const GAP_MS = Number(process.env.GAP_MS || 3500);
const OUT = process.env.OUT || '/app/eta_samples.jsonl';
const out = fs.createWriteStream(OUT, { flags: 'a' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const modelCache = new Map();
async function modelOf(fleet) {
  if (!modelCache.has(fleet)) {
    const n = parseInt(fleet, 10);
    modelCache.set(fleet, await veh.lookupVehicle(Number.isFinite(n) ? n : null));
  }
  return modelCache.get(fleet);
}

// Per (line, dir, stop): the target's coordinates and each stop's
// distance to the target along info.stb's shape.
const geomCache = new Map();
async function geometry(lineId, dir, stopId) {
  const key = `${lineId}:${dir}:${stopId}`;
  if (geomCache.has(key)) return geomCache.get(key);
  const ld = await stb.fetchLineDirection(lineId, dir);
  const target = ld.stops.find((s) => s.stop_id === String(stopId));
  let g = null;
  if (target && ld.shape.length > 1) {
    const tgt = [target.stop_lat, target.stop_lon];
    const stopDists = [];
    for (const s of ld.stops) {
      const d = geo.distanceAlongShape([s.stop_lat, s.stop_lon], tgt, ld.shape, 200);
      if (typeof d === 'number' && d > 0) stopDists.push(d);
    }
    g = { tgt, shape: ld.shape, stopDists, nStops: ld.stops.length, targetIndex: ld.stops.indexOf(target) };
  }
  geomCache.set(key, g);
  return g;
}

let visits = 0, errors = 0, samples = 0;
const started = Date.now();
while (Date.now() - started < SECONDS * 1000) {
  for (const stopId of STOPS) {
    if (Date.now() - started >= SECONDS * 1000) break;
    const visitStart = Date.now();
    try {
      const tA = Date.now();
      const arr = await stb.fetchStopArrivals(stopId);
      visits++;
      for (const L of arr.lines ?? []) {
        const list = L.arriving_times ?? [];
        const liveEtas = list.filter((x) => !x.is_timetable).map((x) => x.sec).sort((a, b) => a - b);
        if (liveEtas.length === 0) continue;
        const dir = L.direction === 1 ? 1 : 0;
        const g = await geometry(L.id, dir, stopId);
        if (!g) continue;
        const tV = Date.now();
        const vs = await stb.fetchVehicles(L.id, dir);
        const ranked = [];
        for (const v of vs) {
          const d = geo.distanceAlongShape([v.lat, v.lon], g.tgt, g.shape, 300);
          if (typeof d !== 'number') continue;
          ranked.push({ v, d });
        }
        ranked.sort((a, b) => a.d - b.d);
        const rec = {
          t: tA, tV, stop: stopId, line: L.id, name: L.name, type: L.type, dir,
          raw: list, lead: L.arriving_time, nVehicles: vs.length, nApproaching: ranked.length,
          targetIndex: g.targetIndex, nStops: g.nStops, pairs: [],
        };
        for (let i = 0; i < Math.min(liveEtas.length, ranked.length); i++) {
          const { v, d } = ranked[i];
          const m = await modelOf(v.fleet);
          rec.pairs.push({
            rank: i, eta: liveEtas[i], fleet: v.fleet, model: m.model, cls: m.class,
            dAlong: Math.round(d),
            dStraight: Math.round(geo.haversine([v.lat, v.lon], g.tgt)),
            stopsBetween: g.stopDists.filter((sd) => sd < d).length,
            lat: v.lat, lon: v.lon,
          });
          samples++;
        }
        out.write(JSON.stringify(rec) + '\n');
      }
    } catch (e) {
      errors++;
      console.log('error at stop', stopId, String(e).slice(0, 160));
      await sleep(10_000);
    }
    const spent = Date.now() - visitStart;
    if (spent < GAP_MS) await sleep(GAP_MS - spent);
  }
  console.log(`${Math.round((Date.now() - started) / 1000)} s: ${visits} stop visits, ${samples} ETA-vehicle pairs, ${errors} errors`);
}
out.end();
console.log('done', { visits, samples, errors });
process.exit(0);
