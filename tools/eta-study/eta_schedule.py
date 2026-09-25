# T8: is info.stb's ETA the timetable's planned running time from where the
# vehicle is now to the stop? For every ETA-vehicle pair, find the GTFS trips
# of that line that pass the vehicle's position around now (same weekday
# service), interpolate their scheduled time at the vehicle's point between
# the two stops around it, and take (time at the target stop - time at the
# vehicle). Compare with info.stb's ETA, and with a plain distance/speed fit.
import csv, io, json, math, subprocess, collections, datetime
import numpy as np

def psql_csv(sql):
    out = subprocess.run(['docker', 'exec', 'opentb-db', 'psql', '-U', 'opentb', '-d', 'opentb', '-c', f"COPY ({sql}) TO STDOUT WITH CSV HEADER"],
                         capture_output=True, text=True, encoding='utf-8', check=True).stdout
    return list(csv.DictReader(io.StringIO(out)))

def load(path, kind):
    rows = []
    try:
        lines = open(path, encoding='utf-8').read().splitlines()
    except FileNotFoundError:
        return rows
    for ln in lines:
        r = json.loads(ln)
        t = r['t'] / 1000 if r['t'] > 1e11 else r['t']
        for p in r['pairs']:
            rows.append(dict(kind=kind, t=t, stop=str(r['stop']), line=str(r['line']), name=str(r['name']), cls=(p.get('cls') or '').lower(),
                             model=p.get('model') or '', fleet=p.get('fleet') or '', lat=p.get('lat'), lon=p.get('lon'), d=p['dAlong'], eta=p['eta']))
    return rows

night = load('eta_samples.jsonl', 'night')
day = load('eta_pairs_day.jsonl', 'day')

# Day records lack raw positions; recover them from the watch files is not
# needed: rebuild positions by re-reading the pairs file is impossible, so
# day records use their route-distance only (see below).
# Map info.stb line ids (night) to GTFS route ids.
rmap = {r['info_stb_line_id']: r['route_id'] for r in psql_csv("select route_id, info_stb_line_id::text from routes where info_stb_line_id is not null")}
for p in night:
    p['route'] = rmap.get(p['line'], p['line'])
for p in day:
    p['route'] = p['line']
rows = [p for p in night + day]
routes = sorted({p['route'] for p in rows})
rlist = ','.join(f"'{r}'" for r in routes)
print(f"pairs: night {len(night)}, day {len(day)}; routes {len(routes)}")

st = psql_csv(f"""select t.trip_id, t.route_id, t.shape_id, t.service_id, st.stop_sequence, st.stop_id, st.arrival_time, s.stop_lat, s.stop_lon
  from trips t join stop_times st on st.trip_id = t.trip_id join stops s on s.stop_id = st.stop_id where t.route_id in ({rlist})""")
shape_ids = sorted({r['shape_id'] for r in st if r['shape_id']})
sp = psql_csv(f"select shape_id, seq, lat, lon from shape_points where shape_id in ({','.join(repr(s) for s in shape_ids)}) order by shape_id, seq")
cal = {r['service_id']: r for r in psql_csv("select * from calendar")}
print(f"stop_times rows {len(st)}, shapes {len(shape_ids)}")

R = 6371000
def hav(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0]); dl = math.radians(b[1] - a[1])
    return 2 * R * math.asin(math.sqrt(math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2))

shapes = collections.defaultdict(list)
for r in sp:
    shapes[r['shape_id']].append((float(r['lat']), float(r['lon'])))
cum = {}
for sid, pts in shapes.items():
    c = [0.0]
    for a, b in zip(pts, pts[1:]):
        c.append(c[-1] + hav(a, b))
    cum[sid] = c

def project(pt, sid, lo_seg=0, hi_s=None):
    pts, c = shapes[sid], cum[sid]
    k = math.cos(math.radians(pt[0]))
    best = (1e18, None, None)
    for i in range(lo_seg, len(pts) - 1):
        a, b = pts[i], pts[i + 1]
        ax, ay, bx, by, px, py = a[1] * k, a[0], b[1] * k, b[0], pt[1] * k, pt[0]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy
        t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
        foot = (ay + dy * t, (ax + dx * t) / k)
        off = hav(pt, foot)
        s = c[i] + (c[i + 1] - c[i]) * t
        if hi_s is not None and s > hi_s:
            continue
        if off < best[0]:
            best = (off, s, i)
    return best

def secs(hms):
    h, m, s = map(int, hms.split(':'))
    return h * 3600 + m * 60 + s

# Trips -> stop patterns with along-shape positions (computed once per pattern).
trips = collections.defaultdict(list)
for r in st:
    trips[r['trip_id']].append(r)
patterns = {}
trip_pat = {}
for tid, rs in trips.items():
    rs.sort(key=lambda r: int(r['stop_sequence']))
    sid = rs[0]['shape_id']
    if sid not in shapes:
        continue
    key = (sid, tuple(r['stop_id'] for r in rs))
    if key not in patterns:
        pos, seg = [], 0
        for r in rs:
            off, s, i = project((float(r['stop_lat']), float(r['stop_lon'])), sid, lo_seg=seg)
            if s is None:
                pos = None; break
            pos.append(s); seg = i
        patterns[key] = pos
    if patterns[key] is None:
        continue
    trip_pat[tid] = (key, [secs(r['arrival_time']) for r in rs], rs[0]['route_id'], rs[0]['service_id'])

by_route = collections.defaultdict(list)
for tid, v in trip_pat.items():
    by_route[v[2]].append((tid, *v))

WD = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
TZ = datetime.timezone(datetime.timedelta(hours=3))

def scheduled_run(p):
    local = datetime.datetime.fromtimestamp(p['t'], TZ)
    now_s = local.hour * 3600 + local.minute * 60 + local.second
    wd = WD[local.weekday()]
    runs = []
    cache = {}
    for tid, key, times, route, service in by_route.get(p['route'], []):
        c = cal.get(service)
        if c and c[wd] not in ('t', 'true', 'True'):
            continue
        sid, stops = key
        if p['stop'] not in stops:
            continue
        k = stops.index(p['stop'])
        pos = patterns[key]
        if key not in cache:
            if p['lat'] is not None:
                off, sv, _ = project((p['lat'], p['lon']), sid, hi_s=pos[k])
                cache[key] = sv if sv is not None and off < 150 else None
            else:
                # Day records: place the vehicle by its route distance.
                cache[key] = pos[k] - p['d'] if pos[k] - p['d'] >= 0 else None
        sv = cache[key]
        if sv is None or sv >= pos[k]:
            continue
        i = max(j for j in range(k + 1) if pos[j] <= sv) if pos[0] <= sv else None
        if i is None or i >= k:
            continue
        seg = pos[i + 1] - pos[i]
        tv = times[i] + (times[i + 1] - times[i]) * ((sv - pos[i]) / seg if seg > 0 else 0)
        if abs(tv - now_s) <= 30 * 60:
            runs.append(times[k] - tv); p["nstops"] = k - i - 1
    return (float(np.median(runs)), len(runs)) if runs else (None, 0)

res = []
for p in rows:
    if p['eta'] < 300 or p['d'] < 1000:
        continue
    run, n = scheduled_run(p)
    if run is not None:
        res.append((p, run, n))
print(f"long pairs with a scheduled running time: {len(res)} of {sum(1 for p in rows if p['eta'] >= 300 and p['d'] >= 1000)}")

def report(sel, label):
    if len(sel) < 5:
        return
    eta = np.array([p['eta'] for p, r, n in sel], float)
    run = np.array([r for p, r, n in sel], float)
    diff = eta - run
    print(f"  {label:26s} n={len(sel):4d}  ETA - timetable: median {np.median(diff):5.0f}s, |diff| median {np.median(np.abs(diff)):4.0f}s, within 60 s {100 * np.mean(np.abs(diff) <= 60):3.0f}%, within 120 s {100 * np.mean(np.abs(diff) <= 120):3.0f}%  | ETA/timetable ratio median {np.median(eta / run):.2f}")

print("\n== T8  info.stb ETA vs the timetable's own running time from the vehicle's point to the stop")
for kind in ['night', 'day']:
    report([x for x in res if x[0]['kind'] == kind], f"{kind} all")
    for cls in ['bus', 'trolleybus', 'cable_car', 'tram']:
        report([x for x in res if x[0]['kind'] == kind and x[0]['cls'] == cls], f"{kind} {cls}")

print("\n   by line (ETA - timetable, median; ratio):")
byl = collections.defaultdict(list)
for x in res:
    byl[(x[0]['kind'], x[0]['name'])].append(x)
for (kind, name), sel in sorted(byl.items()):
    if len(sel) >= 8:
        eta = np.array([p['eta'] for p, r, n in sel], float); run = np.array([r for p, r, n in sel], float)
        print(f"   {kind:5s} {name:>5s} n={len(sel):4d}  diff median {np.median(eta - run):5.0f}s  |diff| median {np.median(np.abs(eta - run)):4.0f}s  ratio {np.median(eta / run):.2f}")

# Which explains ETA better: the timetable run, or distance/speed fitted per line?
print("\n== T9  Head to head on the same pairs, per line fit (RMSE, s):")
for kind in ['day', 'night']:
    e_run, e_dist, e_run_fit = [], [], []
    for (k2, name), sel in byl.items():
        if k2 != kind or len(sel) < 8:
            continue
        eta = np.array([p['eta'] for p, r, n in sel], float)
        run = np.array([r for p, r, n in sel], float)
        d = np.array([p['d'] for p, r, n in sel], float)
        v = np.sum(eta * d) / np.sum(d * d)          # eta = d * v (per line)
        a = np.sum(eta * run) / np.sum(run * run)    # eta = a * run (per line)
        e_dist += list(eta - d * v); e_run += list(eta - run); e_run_fit += list(eta - a * run)
    if e_run:
        rm = lambda e: math.sqrt(np.mean(np.array(e) ** 2))
        print(f"  {kind}: timetable run as is {rm(e_run):4.0f}s | timetable run x per-line factor {rm(e_run_fit):4.0f}s | distance / per-line speed {rm(e_dist):4.0f}s")

print("\n== T12 Where info.stb and the timetable differ: does the gap grow per stop or per km?")
for kind in ['day', 'night']:
    for (k2, name), sel in sorted(byl.items()):
        if k2 != kind or len(sel) < 15:
            continue
        diff = np.array([p['eta'] - r for p, r, n in sel], float)
        stops = np.array([p.get('nstops', 0) for p, r, n in sel], float)
        km = np.array([p['d'] / 1000 for p, r, n in sel], float)
        run = np.array([r for p, r, n in sel], float)
        X1 = np.column_stack([stops]); c1, *_ = np.linalg.lstsq(X1, diff, rcond=None); r1 = math.sqrt(np.mean((diff - X1 @ c1) ** 2))
        X2 = np.column_stack([run]); c2, *_ = np.linalg.lstsq(X2, diff, rcond=None); r2 = math.sqrt(np.mean((diff - X2 @ c2) ** 2))
        X3 = np.column_stack([km]); c3, *_ = np.linalg.lstsq(X3, diff, rcond=None); r3 = math.sqrt(np.mean((diff - X3 @ c3) ** 2))
        print(f"  {kind:5s} {name:>5s} n={len(sel):3d}  gap median {np.median(diff):4.0f}s | per stop {c1[0]:5.1f}s (RMSE {r1:3.0f}) | per timetable-second x{1 + c2[0]:.2f} (RMSE {r2:3.0f}) | per km {c3[0]:5.0f}s (RMSE {r3:3.0f})")
