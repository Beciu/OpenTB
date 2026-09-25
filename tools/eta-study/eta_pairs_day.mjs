// Turns the earlier daytime watch recordings (our /arrivals responses
// with positions) into ETA-vehicle pairs with along-route distance, in
// the same shape as eta_sampler.mjs writes. Shapes come from our own API
// (database copy), one request at a time, cached to disk.
import fs from 'node:fs';

const FILES = ['multi_watch.json', 'multi_watch_after.json', 'watch_pod.json', 'watch_depart.json'];
const API = 'http://localhost:3000/api/v1';
const shapeFile = 'eta_shapes.json';
const shapes = fs.existsSync(shapeFile) ? JSON.parse(fs.readFileSync(shapeFile, 'utf8')) : {};

const R = 6371000, rad = (x) => (x * Math.PI) / 180;
const hav = (a, b) => {
  const p1 = rad(a[0]), p2 = rad(b[0]), dl = rad(b[1] - a[1]);
  return 2 * R * Math.asin(Math.sqrt(Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2));
};
// Projection onto a polyline: returns arc length (m) at the nearest foot and its offset.
function project(p, line) {
  const k = Math.cos(rad(p[0]));
  let best = { off: Infinity, s: 0 };
  let acc = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    const ax = a[1] * k, ay = a[0], bx = b[1] * k, by = b[0], px = p[1] * k, py = p[0];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
    const foot = [ay + dy * t, (ax + dx * t) / k];
    const off = hav(p, foot);
    const seg = hav(a, b);
    if (off < best.off) best = { off, s: acc + seg * t };
    acc += seg;
  }
  return best;
}

async function shapeOf(routeId, dir) {
  const key = `${routeId}|${dir}`;
  if (!(key in shapes)) {
    try {
      const s = await fetch(`${API}/routes/${encodeURIComponent(routeId)}/shape`).then((r) => r.json());
      shapes[key] = dir === 1 ? s.retour : s.tour;
    } catch { shapes[key] = null; }
    fs.writeFileSync(shapeFile, JSON.stringify(shapes));
    await new Promise((r) => setTimeout(r, 400));
  }
  return shapes[key];
}

const out = fs.createWriteStream('eta_pairs_day.jsonl');
let n = 0;
for (const f of FILES) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const s of d.samples.filter((x) => x.kind === 'arrivals' && x.body)) {
    const stop = [s.body.stop.stop_lat, s.body.stop.stop_lon];
    for (const L of s.body.lines ?? []) {
      const dir = L.direction === 1 ? 1 : 0;
      const live = L.vehicles_upcoming.filter((u) => u.is_live && u.lat != null && u.arriving_time != null);
      if (!live.length) continue;
      const shape = await shapeOf(L.id, dir);
      if (!shape || shape.length < 2) continue;
      const ps = project(stop, shape);
      const pairs = [];
      live.forEach((u, i) => {
        const pv = project([u.lat, u.lon], shape);
        if (pv.off > 300 || ps.off > 300) return;
        const dAlong = ps.s - pv.s;
        if (dAlong <= 0) return;
        pairs.push({ rank: i, eta: u.arriving_time, fleet: u.fleet, model: u.model, cls: L.class, dAlong: Math.round(dAlong), dStraight: Math.round(hav([u.lat, u.lon], stop)), lat: u.lat, lon: u.lon });
      });
      if (!pairs.length) continue;
      out.write(JSON.stringify({ src: f, t: s.wall ?? s.t, stop: s.stop, line: L.id, name: L.name, type: L.class, dir, pairs }) + '\n');
      n += pairs.length;
    }
  }
}
out.end();
console.log('pairs', n, 'shapes', Object.keys(shapes).length);
