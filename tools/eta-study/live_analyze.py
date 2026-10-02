# Analyses live_watch.mjs output (one live entry per poll per line).
#   python live_analyze.py live.jsonl
import json, sys, collections
import numpy as np

rows = [json.loads(l) for l in open(sys.argv[1] if len(sys.argv) > 1 else 'live.jsonl', encoding='utf-8') if l.strip()]
print(f"{len(rows)} live entries, {len({(r['stop'], r['t']) for r in rows})} stop polls")

def summary(label, errs):
    if not errs:
        print(f"  {label}: none"); return
    e = np.array(errs, float); a = np.abs(e)
    print(f"  {label:44s} n={len(e):4d}  bias {np.median(e):5.0f}s  |err| median {np.median(a):4.0f}s  p90 {np.percentile(a, 90):4.0f}s  "
          f"exact {100 * np.mean(a == 0):3.0f}%  <=60s {100 * np.mean(a <= 60):3.0f}%  <=120s {100 * np.mean(a <= 120):3.0f}%")

src = collections.Counter(r['src'] or 'none' for r in rows)
print(f"sources: {dict(src)}  ({100 * src['estimate'] / max(1, sum(src.values())):.0f}% of live vehicles timed by OpenTB)")

print("\n== 1  Agreement: OpenTB's estimate made before seeing info.stb's ETA, vs info.stb's ETA")
ist = [r for r in rows if r['src'] == 'info_stb' and r['model'] is not None and r['eta'] is not None]
summary('all info.stb-timed vehicles', [r['model'] - r['eta'] for r in ist])
summary('ETA >= 3 min', [r['model'] - r['eta'] for r in ist if r['eta'] >= 180])
summary('ETA >= 10 min', [r['model'] - r['eta'] for r in ist if r['eta'] >= 600])
for cls in ['tram', 'trolleybus', 'bus']:
    summary(f'  {cls}, ETA >= 3 min', [r['model'] - r['eta'] for r in ist if r['eta'] >= 180 and r['cls'] == cls])

print("\n== 2  Handover: an estimated vehicle later gets info.stb's own ETA. Jump = info.stb ETA - (last estimate - time elapsed)")
seq = collections.defaultdict(list)
for r in rows:
    seq[(r['stop'], r['line'], r['dir'], r['fleet'])].append(r)
jumps = []
for obs in seq.values():
    obs.sort(key=lambda r: r['t'])
    for a, b in zip(obs, obs[1:]):
        if a['src'] == 'estimate' and b['src'] == 'info_stb' and b['t'] - a['t'] <= 180:
            jumps.append(b['eta'] - (a['eta'] - (b['t'] - a['t'])))
summary('estimate -> info.stb handovers', jumps)

print("\n== 3  Reality: vehicles followed until they reached the stop (<= 100 m)")
real = collections.defaultdict(list)
for obs in seq.values():
    obs.sort(key=lambda r: r['t'])
    arrived = next((r for r in obs if r['d'] is not None and r['d'] <= 100), None)
    if not arrived:
        continue
    for r in obs:
        if r['t'] >= arrived['t'] or r['eta'] is None or r['eta'] < 180:
            continue
        real[r['src']].append(arrived['t'] - r['t'] - r['eta'])
for s in ['info_stb', 'estimate']:
    summary(f'{s}: actual - predicted', real[s])
print("  (each stop is revisited every ~70 s, so 'arrived' can be late by up to that)")

print("\n== 4  Vehicles left without any ETA")
none = [r for r in rows if r['eta'] is None]
print(f"  {len(none)} entries without an ETA; distance median {np.median([r['d'] for r in none]) if none else 0:.0f} m (terminus layovers and beyond the look-ahead window)")
