# Would matching info.stb's ETAs to vehicles by OpenTB's estimate beat
# matching them nearest-first? Uses live_watch.mjs output, where every live
# vehicle carries its distance and eta_model (estimate before learning) and
# the info.stb ETAs sit on the vehicles the backend paired them with.
#   python match_eval.py live.jsonl
import json, sys, collections
import numpy as np

rows = [json.loads(l) for l in open(sys.argv[1] if len(sys.argv) > 1 else 'live.jsonl', encoding='utf-8') if l.strip()]
groups = collections.defaultdict(list)
for r in rows:
    if r.get('d') is not None:
        groups[(r['t'], r['stop'], r['line'], r['dir'])].append(r)

def best_match(etas, models):
    # Order-preserving: the i-th ETA to a vehicle after the (i-1)-th's.
    # Minimise total |eta - model|; every ETA gets a vehicle (k <= n).
    k, n = len(etas), len(models)
    INF = float('inf')
    cost = [[INF] * (n + 1) for _ in range(k + 1)]
    back = [[None] * (n + 1) for _ in range(k + 1)]
    for j in range(n + 1):
        cost[0][j] = 0
    for i in range(1, k + 1):
        for j in range(i, n + 1):
            skip = cost[i][j - 1]
            take = cost[i - 1][j - 1] + abs(etas[i - 1] - models[j - 1])
            if take <= skip:
                cost[i][j], back[i][j] = take, 'take'
            else:
                cost[i][j], back[i][j] = skip, 'skip'
    out, i, j = [None] * k, k, n
    while i > 0:
        if back[i][j] == 'take':
            out[i - 1] = j - 1; i -= 1; j -= 1
        else:
            j -= 1
    return out

changed = total = 0
rank_assign, dp_assign = {}, {}
for key, vs in groups.items():
    vs.sort(key=lambda r: r['d'])
    etas = sorted(r['eta'] for r in vs if r['src'] == 'info_stb' and r['eta'] is not None)
    if not etas or any(r['model'] is None for r in vs) or len(etas) > len(vs):
        continue
    models = [r['model'] for r in vs]
    dp = best_match(etas, models)
    rk = list(range(len(etas)))
    total += 1
    if dp != rk:
        changed += 1
    for i, e in enumerate(etas):
        rank_assign[(key, vs[rk[i]]['fleet'])] = (e, vs[rk[i]]['model'], key[0])
        dp_assign[(key, vs[dp[i]]['fleet'])] = (e, vs[dp[i]]['model'], key[0])

print(f"{total} line readings with info.stb ETAs; the estimate-based match differs from nearest-first in {changed} ({100 * changed / max(1, total):.1f}%)")

def consistency(assign, label):
    # Per vehicle over successive polls: (info.stb ETA - model) should hold
    # steady if the ETA really belongs to that vehicle.
    seq = collections.defaultdict(list)
    for (key, fleet), (e, m, t) in assign.items():
        seq[(key[1], key[2], key[3], fleet)].append((t, e - m))
    jumps = []
    for obs in seq.values():
        obs.sort()
        for (t1, a), (t2, b) in zip(obs, obs[1:]):
            if t2 - t1 <= 180:
                jumps.append(abs(b - a))
    j = np.array(jumps, float)
    print(f"  {label:22s} {len(j)} successive pairs: |change in (ETA - estimate)| median {np.median(j):.0f}s, >= 3 min in {100 * np.mean(j >= 180):.1f}%")

consistency(rank_assign, 'nearest-first')
consistency(dp_assign, 'estimate-based')
