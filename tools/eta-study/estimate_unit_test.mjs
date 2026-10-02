// Unit tests for the estimator's pure parts (backend/src/services/etaEstimate.ts).
//   docker cp tools/eta-study/estimate_unit_test.mjs opentb-backend:/app/
//   docker exec opentb-backend node /app/estimate_unit_test.mjs
const est = await import('/app/dist/services/etaEstimate.js');
let pass = 0, fail = 0;
const check = (name, got, want, tol = 0) => {
  const ok = typeof want === 'number' ? got != null && Math.abs(got - want) <= tol : JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(ok ? 'ok ' : 'BAD', name, 'got', got, 'want', want);
};
let now = 1_800_000_000_000;
est._setClock(() => now);

// A run profile: 1 km per 180 s near the stop, faster (1 km per 120 s) beyond 2 km.
const profile = { points: [{ dist: 0, run: 0 }, { dist: 1000, run: 180 }, { dist: 2000, run: 360 }, { dist: 4000, run: 600 }], startDist: 4000 };
check('plannedRun at 0', est.plannedRun(profile, 0), 0);
check('plannedRun interpolates', est.plannedRun(profile, 1500), 270);
check('plannedRun between far points', est.plannedRun(profile, 3000), 480);
check('plannedRun extrapolates up to 1.5 km', est.plannedRun(profile, 5000), 750);
check('plannedRun gives up far beyond', est.plannedRun(profile, 7000), null);

// No info.stb points: timetable x factor (1 until taught).
const L = est.calibKey(1, 0), S = est.stopKey(1, 0, 's1');
check('cold: timetable as is', est.estimate(L, S, 'bus', 2000, profile).seconds, 360);
// info.stb runs 20% slower than the timetable here: taught factor.
est.teach(L, 432, 2000, 360);
check('factor learned', est.estimate(L, S, 'bus', 1000, profile).seconds, 216, 1);

// info.stb's own points anchor the curve.
est.observe(S, 1000, 240);
est.observe(S, 2000, 420);
check('between points: follows info.stb', est.estimate(L, S, 'bus', 1500, profile).seconds, 330, 1);
// Beyond the farthest point: last stretch's pace (180 s over 180 planned) -> 1.0.
check('beyond: last stretch pace', est.estimate(L, S, 'bus', 3000, profile).seconds, 420 + 120, 1);
const e = est.estimate(L, S, 'bus', 1500, profile);
check('anchored flag', e.anchored, true);
check('method timetable', e.method, 'timetable');

// A mis-paired point that breaks monotonicity is flattened, not followed.
const S2 = est.stopKey(1, 0, 's2');
est.observe(S2, 1000, 400);
est.observe(S2, 2000, 300);
const a = est.estimate(L, S2, 'bus', 1000, profile).seconds, b = est.estimate(L, S2, 'bus', 2000, profile).seconds;
check('isotonic: never decreasing', b >= a, true);

// Old points expire (10 min by default).
now += 11 * 60 * 1000;
check('expired points: back to timetable x factor', est.estimate(L, S, 'bus', 1500, profile).anchored, false);

// No profile: distance over speed, learned from info.stb.
const L3 = est.calibKey(3, 1), S3 = est.stopKey(3, 1, 's3');
check('no profile, class speed (bus 16 km/h)', est.estimate(L3, S3, 'bus', 4000, null).seconds, 900, 1);
est.teach(L3, 600, 4000, null);
check('no profile, learned speed', est.estimate(L3, S3, 'bus', 2000, null).seconds, 300, 1);
check('method speed', est.estimate(L3, S3, 'bus', 2000, null).method, 'speed');

// Rounding like info.stb: whole minutes, nearest.
check('round 89 s -> 60', est.roundLikeInfoStb(89), 60);
check('round 90 s -> 120', est.roundLikeInfoStb(90), 120);
check('round negative -> 0', est.roundLikeInfoStb(-5), 0);

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
