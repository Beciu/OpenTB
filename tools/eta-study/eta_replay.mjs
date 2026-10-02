// Replays recorded info.stb ETA-vehicle pairs through OpenTB's estimator
// (backend/src/services/etaEstimate.ts) to measure how closely it
// reproduces info.stb. Runs inside the backend container (database, compiled
// modules); makes no upstream requests.
//
//   docker cp tools/eta-study/eta_replay.mjs opentb-backend:/app/
//   docker cp eta_samples.jsonl opentb-backend:/app/     (and/or eta_pairs_day.jsonl)
//   docker exec opentb-backend node /app/eta_replay.mjs
//
// Chronological, predict-then-learn: every ETA is predicted from what the
// model had learned before that reading. Three views:
//   A  every long pair (ETA >= 3 min), predicted before teaching;
//   B  production case: per line reading, teach from the nearest vehicle,
//      predict the ones behind it;
//   C  no calibration (factor 1, class speeds) and speed-only, for scale.

import fs from 'node:fs';

const est = await import('/app/dist/services/etaEstimate.js');
const geo = await import('/app/dist/services/geo.js');
const poly = await import('/app/dist/services/polylineSync.js');
const gtfs = await import('/app/dist/services/gtfs.js');
const { db } = await import('/app/dist/db/client.js');
const { sql } = await import('drizzle-orm');

const FILES = (process.env.FILES || '/app/eta_samples.jsonl,/app/eta_pairs_day.jsonl').split(',').filter((f) => fs.existsSync(f));
const records = [];
for (const f of FILES) {
  const kind = f.includes('day') ? 'day' : 'night';
  for (const ln of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!ln.trim()) continue;
    const r = JSON.parse(ln);
    r.kind = kind;
    r.t = r.t > 1e11 ? r.t / 1000 : r.t;
    records.push(r);
  }
}
records.sort((a, b) => a.t - b.t);

const routeRows = (await db.execute(sql`SELECT route_id, info_stb_line_id, route_type FROM routes`)).rows;
const routeOfStb = new Map(routeRows.filter((r) => r.info_stb_line_id != null).map((r) => [String(r.info_stb_line_id), r.route_id]));
const stbOfRoute = new Map(routeRows.filter((r) => r.info_stb_line_id != null).map((r) => [r.route_id, Number(r.info_stb_line_id)]));
const stopCache = new Map();
async function stopPos(id) {
  if (!stopCache.has(id)) {
    const r = (await db.execute(sql`SELECT stop_lat, stop_lon FROM stops WHERE stop_id = ${id}`)).rows[0];
    stopCache.set(id, r ? [Number(r.stop_lat), Number(r.stop_lon)] : null);
  }
  return stopCache.get(id);
}
const shapeCache = new Map();
async function shapeOf(routeId, dir) {
  const k = `${routeId}|${dir}`;
  if (!shapeCache.has(k)) {
    let s = await poly.getCachedPolyline(routeId, dir);
    if (!s) {
      const dirs = await gtfs.getDirectionShapesForRoute(routeId);
      const sid = dir === 0 ? dirs.tour : dirs.retour;
      s = sid ? await gtfs.getShape(sid) : null;
    }
    shapeCache.set(k, s);
  }
  return shapeCache.get(k);
}
const clsOf = (r, p) => {
  const c = String(p.cls || r.type || '').toLowerCase();
  return c === 'cable_car' ? 'trolleybus' : c === 'unknown' ? 'bus' : c;
};

const A = [], B = [], C0 = [], CS = [];
let skipped = 0;
for (const r of records) {
  const routeId = r.kind === 'night' ? routeOfStb.get(String(r.line)) : String(r.line);
  const lineId = r.kind === 'night' ? Number(r.line) : stbOfRoute.get(String(r.line));
  const dir = r.dir === 1 ? 1 : 0;
  const pos = await stopPos(String(r.stop));
  const shape = routeId ? await shapeOf(routeId, dir) : null;
  if (!routeId || lineId == null || !pos || !shape || shape.length < 2) { skipped += r.pairs.length; continue; }
  const profile = await est.getRunProfile(routeId, dir, String(r.stop), pos, shape, Math.floor(r.t));
  const key = est.calibKey(lineId, dir);
  const pairs = r.pairs
    .filter((p) => p.lat != null)
    .map((p) => {
      const d = geo.distanceAlongShape([p.lat, p.lon], pos, shape, 500);
      return typeof d === 'number' ? { ...p, d, cls: clsOf(r, p) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.d - b.d);
  if (!pairs.length) continue;

  est._setClock(() => r.t * 1000);
  const sk = est.stopKey(lineId, dir, String(r.stop));
  const predict = (p) => est.estimate(key, sk, p.cls, p.d, profile);
  const learn = (p) => {
    est.observe(sk, p.d, p.eta);
    est.teach(key, p.eta, p.d, profile ? est.plannedRun(profile, p.d) : null);
  };
  if (process.env.DEBUG_LINE && String(r.name) === process.env.DEBUG_LINE) {
    console.log(`DBG ${r.kind} ${new Date(r.t * 1000).toISOString().slice(11, 16)} stop ${r.stop} ${profile ? 'profile' : 'no profile'} | ` +
      pairs.map((p) => `d ${Math.round(p.d)} eta ${p.eta} est ${Math.round(predict(p)?.seconds ?? -1)}`).join(' ; '));
  }
  // A: every long pair, before learning from this reading.
  for (const p of pairs) {
    if (p.eta < 180) continue;
    const e = predict(p);
    if (e) A.push({ kind: r.kind, cls: p.cls, line: r.name, eta: p.eta, est: est.roundLikeInfoStb(e.seconds), method: e.method, anchored: e.anchored });
  }
  // B: the live case. Learn from every vehicle info.stb covered but the
  // farthest, then predict the farthest (our estimates are for vehicles
  // beyond info.stb's last one).
  const far = pairs.length >= 2 ? pairs[pairs.length - 1] : null;
  for (const p of pairs) if (p !== far) learn(p);
  if (far) {
    if (far.eta >= 180) {
      const e = predict(far);
      if (e) B.push({ kind: r.kind, cls: far.cls, line: r.name, eta: far.eta, est: est.roundLikeInfoStb(e.seconds), method: e.method, anchored: e.anchored });
    }
    learn(far);
  }
  // C: timetable as is (factor 1), and speed-only with class speeds.
  for (const p of pairs) {
    if (p.eta < 180) continue;
    const run = profile ? est.plannedRun(profile, p.d) : null;
    if (run != null) C0.push({ kind: r.kind, cls: p.cls, eta: p.eta, est: est.roundLikeInfoStb(run) });
    const v = { tram: 13.4, trolleybus: 16.5, bus: 16 }[p.cls] ?? 15;
    CS.push({ kind: r.kind, cls: p.cls, eta: p.eta, est: est.roundLikeInfoStb(p.d / (v / 3.6)) });
  }
}

function report(label, rows) {
  if (rows.length === 0) { console.log(`  ${label}: none`); return; }
  const err = rows.map((x) => x.est - x.eta).sort((a, b) => a - b);
  const abs = err.map(Math.abs).sort((a, b) => a - b);
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  const within = (s) => Math.round(100 * abs.filter((e) => e <= s).length / abs.length);
  console.log(`  ${label.padEnd(34)} n=${String(rows.length).padStart(4)}  bias ${String(q(err, 0.5)).padStart(4)}s  |err| median ${String(q(abs, 0.5)).padStart(3)}s  p90 ${String(q(abs, 0.9)).padStart(4)}s  exact ${String(within(0)).padStart(3)}%  <=60s ${String(within(60)).padStart(3)}%  <=120s ${String(within(120)).padStart(3)}%`);
}
function breakdown(title, rows) {
  console.log(`\n${title}`);
  report('all', rows);
  for (const kind of ['day', 'night']) {
    report(kind, rows.filter((x) => x.kind === kind));
    for (const cls of ['tram', 'trolleybus', 'bus']) report(`${kind} ${cls}`, rows.filter((x) => x.kind === kind && x.cls === cls));
  }
  if (rows[0]?.method) for (const m of ['timetable', 'speed']) report(`method ${m}`, rows.filter((x) => x.method === m));
  if (rows[0]?.anchored !== undefined) for (const a of [true, false]) report(a ? 'anchored on info.stb points' : 'no info.stb points yet', rows.filter((x) => x.anchored === a));
}
console.log(`records ${records.length}, skipped pairs ${skipped}`);
breakdown('== A  every long pair, predicted before learning from its reading', A);
breakdown('== B  live case: learn from the nearer vehicles, predict the farthest', B);
breakdown('== C0 timetable as is, no factor', C0);
breakdown('== CS distance / class speed, no learning', CS);

// Worst lines in B, to see where the model misses.
const byLine = new Map();
for (const x of B) (byLine.get(`${x.kind} ${x.line}`) ?? byLine.set(`${x.kind} ${x.line}`, []).get(`${x.kind} ${x.line}`)).push(x);
console.log('\n== B by line (n >= 8), worst first');
[...byLine.entries()].filter(([, v]) => v.length >= 8)
  .map(([k, v]) => [k, v, v.map((x) => Math.abs(x.est - x.eta)).sort((a, b) => a - b)[v.length >> 1]])
  .sort((a, b) => b[2] - a[2]).slice(0, 15)
  .forEach(([k, v]) => report(k, v));
process.exit(0);
