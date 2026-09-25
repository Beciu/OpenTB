# How does info.stb compute its ETAs? Test suite over ETA-vehicle pairs.
#   night: eta_samples.jsonl  (raw info.stb, this session, eta_sampler.mjs)
#   day:   eta_pairs_day.jsonl (earlier /arrivals watches, 23-24 Sep)
# Hypothesis H: ETA = along-route distance / constant speed, nothing else
# (no traffic, no time of day, no stops). Each test says what H predicts.
import json, math, sys, collections
import numpy as np

def load(path, src):
    out = []
    try:
        lines = open(path, encoding='utf-8').read().splitlines()
    except FileNotFoundError:
        return out
    for ln in lines:
        r = json.loads(ln)
        t = r['t'] / 1000 if r['t'] > 1e11 else r['t']
        for p in r['pairs']:
            out.append(dict(src=src if src != 'day' else r['src'].replace('.json', ''), t=t, stop=r['stop'], line=str(r['name']),
                            cls=(p.get('cls') or r.get('type') or '').lower(), model=p.get('model') or '', fleet=p.get('fleet') or '',
                            d=p['dAlong'], ds=p['dStraight'], eta=p['eta'], rank=p['rank'], stops=p.get('stopsBetween')))
    return out

night = load('eta_samples.jsonl', 'night')
day = load('eta_pairs_day.jsonl', 'day')
allp = night + day
CLS = {'cable_car': 'trolleybus'}
for p in allp:
    p['cls'] = CLS.get(p['cls'], p['cls'])
    p['hour'] = (((p['t'] + 3 * 3600) % 86400) / 3600)  # Bucharest EEST

def kmh(p):
    return p['d'] / p['eta'] * 3.6

def stats(xs):
    xs = np.array(xs, dtype=float)
    q1, med, q3 = np.percentile(xs, [25, 50, 75])
    return f"n={len(xs):4d}  median {med:5.1f}  IQR {q1:5.1f}-{q3:5.1f}  spread(IQR/median) {100 * (q3 - q1) / med:4.0f}%"

LONG = lambda p: p['eta'] >= 300 and p['d'] >= 1000
print(f"pairs: night {len(night)}, day {len(day)}; long (ETA >= 5 min, >= 1 km): {sum(map(LONG, allp))}")
print(f"ETA values are whole minutes: {100 * np.mean([p['eta'] % 60 == 0 for p in allp]):.1f}% of them (rounding noise alone: +-30 s)")

print("\n== T1  Implied speed = distance / ETA on long pairs. H: one speed, tight spread")
for src in ['night', 'day']:
    for cls in ['bus', 'trolleybus', 'tram']:
        xs = [kmh(p) for p in allp if LONG(p) and p['cls'] == cls and (p['src'] == 'night') == (src == 'night')]
        if len(xs) >= 8:
            print(f"  {src:5s} {cls:10s} km/h  {stats(xs)}")

print("\n== T2  Best formulas on long pairs, per class (RMSE of ETA in seconds; +-30 s rounding alone gives ~17 s)")
def fit(rows, cols):
    X = np.column_stack(cols)
    y = np.array([p['eta'] for p in rows], dtype=float)
    coef, *_ = np.linalg.lstsq(X, y, rcond=None)
    res = y - X @ coef
    return coef, math.sqrt(np.mean(res ** 2)), np.median(np.abs(res))
for cls in ['bus', 'trolleybus', 'tram']:
    for src in ['night', 'day']:
        rows = [p for p in allp if LONG(p) and p['cls'] == cls and (p['src'] == 'night') == (src == 'night')]
        if len(rows) < 12:
            continue
        d = np.array([p['d'] for p in rows], float)
        ds = np.array([p['ds'] for p in rows], float)
        one = np.ones(len(rows))
        c0, r0, m0 = fit(rows, [d])
        c1, r1, m1 = fit(rows, [one, d])
        c3, r3, m3 = fit(rows, [one, ds])
        line = f"  {src:5s} {cls:10s} n={len(rows):4d} | d/v: v={3.6 / c0[0]:5.1f} km/h RMSE {r0:4.0f}s | a+d/v: a={c1[0]:4.0f}s v={3.6 / c1[1]:5.1f} RMSE {r1:4.0f}s (median err {m1:3.0f}s) | straight-line: RMSE {r3:4.0f}s"
        if src == 'night' and all(p['stops'] is not None for p in rows):
            st = np.array([p['stops'] for p in rows], float)
            c2, r2, m2 = fit(rows, [one, d, st])
            line += f" | +stops: {c2[2]:4.0f}s/stop RMSE {r2:4.0f}s"
        print(line)

print("\n== T3  Your test: two different vehicles of the SAME model, same distance (+-150 m), both >= 2 km, within 15 min.")
print("       H: ETAs within ~1 min of each other")
def pairs_test(pred, label):
    rows = [p for p in allp if p['d'] >= 2000 and p['eta'] >= 300]
    rows.sort(key=lambda p: p['d'])
    diffs, same_line, cross = [], [], []
    for i, a in enumerate(rows):
        for b in rows[i + 1:]:
            if b['d'] - a['d'] > 150:
                break
            if a['fleet'] == b['fleet'] or abs(a['t'] - b['t']) > 900 or not pred(a, b):
                continue
            dd = abs(a['eta'] - b['eta'])
            diffs.append(dd)
            (same_line if a['line'] == b['line'] else cross).append(dd)
    if not diffs:
        print(f"  {label}: no pairs"); return
    arr = np.array(diffs)
    print(f"  {label}: {len(arr)} pairs, ETA gap median {np.median(arr):4.0f}s, within 60 s: {100 * np.mean(arr <= 60):3.0f}%, within 120 s: {100 * np.mean(arr <= 120):3.0f}%, worst {arr.max():4.0f}s"
          + (f" | same line {len(same_line)} (<=60s {100 * np.mean(np.array(same_line) <= 60):3.0f}%)" if same_line else '')
          + (f" | different lines {len(cross)} (<=60s {100 * np.mean(np.array(cross) <= 60):3.0f}%)" if cross else ''))
pairs_test(lambda a, b: a['model'] == b['model'] and a['model'] not in ('', 'Unknown'), 'same model')
pairs_test(lambda a, b: a['cls'] == b['cls'], 'same class ')

print("\n== T4  A vehicle standing still (moved < 25 m) between two readings 30-240 s apart.")
print("       H (distance only): ETA unchanged. A clock/schedule/traffic model: ETA drops by about the time waited")
seq = collections.defaultdict(list)
for p in allp:
    seq[(p['src'] == 'night', p['stop'], p['line'], p['fleet'])].append(p)
still, moving = [], []
for k, obs in seq.items():
    obs.sort(key=lambda p: p['t'])
    # Each reading against the first later one 45-180 s on (the day
    # watches polled every few seconds, so not just the next reading).
    last_used = -1
    for i, a in enumerate(obs):
        if a['t'] < last_used or a['eta'] < 240:
            continue
        b = next((x for x in obs[i + 1:] if 45 <= x['t'] - a['t'] <= 180), None)
        if b is None:
            continue
        last_used = b['t']  # non-overlapping intervals
        dt = b['t'] - a['t']
        if abs(b['d'] - a['d']) < 25:
            still.append((dt, a['eta'] - b['eta'], k[0]))
        elif a['d'] - b['d'] > 150:
            moving.append((a['d'] - b['d'], a['eta'] - b['eta'], a['cls'], dt))
for label, sel in [('night', [x for x in still if x[2]]), ('day', [x for x in still if not x[2]])]:
    if not sel:
        print(f"  {label}: no standing-still intervals")
        continue
    dts = np.array([x[0] for x in sel]); drops = np.array([x[1] for x in sel])
    print(f"  {label}: {len(sel)} standing-still intervals (mean wait {dts.mean():.0f}s): ETA drop median {np.median(drops):.0f}s, mean {drops.mean():.0f}s; "
          f"unchanged in {100 * np.mean(drops == 0):.0f}%, dropped by >= half the wait in {100 * np.mean(drops >= dts / 2):.0f}%")
if moving:
    r = np.array([m[1] / m[3] for m in moving])
    print(f"  {len(moving)} moving intervals: ETA drop per second of clock time, median {np.median(r):.2f} (1.00 = keeps pace with the clock), "
          f"per km travelled median {np.median([m[1] / m[0] * 1000 for m in moving]):.0f} s/km")

print("\n== T5  Implied speed by line (long pairs, >= 10 readings). H: the same everywhere")
by = collections.defaultdict(list)
for p in allp:
    if LONG(p):
        by[(p['cls'], p['line'])].append(kmh(p))
for (cls, line), xs in sorted(by.items(), key=lambda kv: (kv[0][0], np.median(kv[1]))):
    if len(xs) >= 10:
        print(f"  {cls:10s} {line:>5s}: {stats(xs)}")

print("\n== T6  Speed by time of day (long bus pairs). H: flat; a traffic model: slower at rush hour")
bins = collections.defaultdict(list)
for p in allp:
    if LONG(p) and p['cls'] == 'bus':
        bins[int(p['hour'])].append(kmh(p))
for h in sorted(bins):
    if len(bins[h]) >= 8:
        print(f"  {h:02d}:00  {stats(bins[h])}")

print("\n== T7  Distance bands (all long pairs, by class): does speed change with distance?")
for cls in ['bus', 'trolleybus', 'tram']:
    for lo, hi in [(1000, 2000), (2000, 4000), (4000, 7000), (7000, 99999)]:
        xs = [kmh(p) for p in allp if LONG(p) and p['cls'] == cls and lo <= p['d'] < hi]
        if len(xs) >= 8:
            print(f"  {cls:10s} {lo / 1000:.0f}-{min(hi, 99999) / 1000:.0f} km: {stats(xs)}")

print("\n== T10 Reality check (night sampler): vehicles followed until they reached the stop (<= 100 m).")
print("       Predicted ETA at the first sighting vs the time it actually took")
errs = collections.defaultdict(list)
for k, obs in seq.items():
    if not k[0]:
        continue
    obs.sort(key=lambda p: p['t'])
    arrived = next((p for p in obs if p['d'] <= 100), None)
    if not arrived:
        continue
    for p in obs:
        if p['t'] >= arrived['t'] or p['eta'] < 180:
            continue
        actual = arrived['t'] - p['t']
        band = '3-10 min' if p['eta'] < 600 else '10-20 min' if p['eta'] < 1200 else '20+ min'
        errs[band].append((actual - p['eta'], actual / p['eta']))
for band in ['3-10 min', '10-20 min', '20+ min']:
    if errs[band]:
        e = np.array([x[0] for x in errs[band]]); r = np.array([x[1] for x in errs[band]])
        print(f"  predicted {band:9s}: n={len(e):3d}  actual - predicted median {np.median(e):5.0f}s, |error| median {np.median(np.abs(e)):4.0f}s, actual/predicted median {np.median(r):.2f}")
print("  (the sampler revisits each stop every ~80 s, so 'arrived' is late by up to that much)")

print("\n== T11 How many approaching vehicles info.stb gives no live ETA for (night sampler)")
recs = [json.loads(l) for l in open('eta_samples.jsonl', encoding='utf-8').read().splitlines()]
appr = sum(r['nApproaching'] for r in recs); paired = sum(len(r['pairs']) for r in recs)
print(f"  {len(recs)} line readings: {appr} approaching vehicles, {paired} got a live ETA, {appr - paired} ({100 * (appr - paired) / max(appr, 1):.0f}%) got none (timetable rows shown instead)")
