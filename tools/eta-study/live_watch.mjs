// Live check of OpenTB's own ETAs through the public /arrivals endpoint,
// one stop at a time (about the load of a few people watching stops).
//   node live_watch.mjs [seconds=1500] [gapMs=6000] [stops=comma list] > live.jsonl
// Each line: one live entry at one poll.
const API = process.env.API || 'http://localhost:3000/api/v1';
const SECONDS = Number(process.argv[2] || 1500);
const GAP = Number(process.argv[3] || 6000);
const STOPS = (process.argv[4] || '7428,6886,3684,6061,7462,3418,7512,6131,3785,3818,3854,7025').split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
let polls = 0, errors = 0;
while (Date.now() - t0 < SECONDS * 1000) {
  for (const stop of STOPS) {
    if (Date.now() - t0 >= SECONDS * 1000) break;
    const started = Date.now();
    try {
      const res = await fetch(`${API}/stops/${stop}/arrivals?with_positions=true`, { signal: AbortSignal.timeout(60_000) });
      const j = await res.json();
      polls++;
      for (const L of j.lines ?? []) {
        for (const e of L.vehicles_upcoming) {
          if (!e.is_live || !e.fleet) continue;
          process.stdout.write(JSON.stringify({
            t: started / 1000, stop, line: L.name, cls: L.class, dir: L.direction, fleet: e.fleet,
            d: e.distance_m, eta: e.arriving_time, src: e.eta_source ?? null, model: e.eta_model ?? null,
          }) + '\n');
        }
      }
    } catch (err) {
      errors++;
      console.error('error', stop, String(err).slice(0, 120));
    }
    const spent = Date.now() - started;
    if (spent < GAP) await sleep(GAP - spent);
  }
  console.error(`${Math.round((Date.now() - t0) / 1000)} s: ${polls} polls, ${errors} errors`);
}
