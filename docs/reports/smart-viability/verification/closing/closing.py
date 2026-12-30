# Exact resamples of the ten starts and the turning points of the robust table. Reads two of my extracts and summary.json.
import json, math, sys
from collections import defaultdict
S = sys.argv[1]
L = json.load(open(S + '/p3/data/lives.json'))
val = lambda r, k: sum(l['p'] * int(l[k]) for l in r['lives']) / 1e18
def starts(rows, k):
    d = defaultdict(list)
    for r in rows: d[r['startMs']].append(val(r, k))
    return {s: sum(v) / len(v) for s, v in d.items()}
def draws(n):
    out = [0] * n
    def go(i, left, w):
        if i == n - 1: out[i] = left; yield out, w / math.factorial(left); return
        for c in range(left + 1):
            out[i] = c; yield from go(i + 1, left - c, w / math.factorial(c))
    yield from go(0, n, math.factorial(n))
for k in ('net', 'marked'):
    ms, mh = starts(L['signed-minute'], k), starts(L['hours-minute'], k); T = list(mh); n = len(T); r = []; none = skipped = tot = 0
    for c, w in draws(n):
        m = sum(c[i] for i, s in enumerate(T) if s in ms); p = w / n ** n; tot += p
        if not m: skipped += p; continue
        v = sum(c[i] * ms[s] for i, s in enumerate(T) if s in ms) / m; a = sum(c[i] * mh[s] for i, s in enumerate(T)) / n
        if v <= 0: none += p; r.append((9., p))
        else: r.append((max(0, -a / (v - a)), p))
    r.sort(); q = {}
    for t in (.025, .5, .975):
        x = 0
        for y, p in r:
            x += p
            if x >= t * (1 - skipped): q[t] = y; break
    print(k, 'starts', n, 'signed', len(ms), 'weight', round(tot, 9), 'no share', round(none / (1 - skipped), 4), 'above 1', round(sum(p for y, p in r if y > 1), 4), {a: round(b, 3) for a, b in q.items()})
d = json.load(open('docs/reports/smart-control/summary.json'))['robust']
def turn(e, drop=()):
    v = defaultdict(dict)
    for n, x in e.items():
        a, b = n.rsplit(', ', 1); v[a][b == 'skill lasts'] = float(x)
    v = {a: x for a, x in v.items() if a not in drop}; best = max(x[True] for x in v.values())
    f = lambda r: max(-(x[False] + r * (x[True] - x[False])) for x in v.values())
    if f(1) > best: return 'never: at full persistence worst %.3f best %.3f' % (-f(1), best)
    lo, hi = 0, 1
    for _ in range(60):
        m = (lo + hi) / 2
        if f(m) > best: lo = m
        else: hi = m
    return '%.3f' % hi
for k in ('spendable', 'marked'):
    for how in ('startMean', 'pooled'):
        e = d['lot'][k][how]['enter']; print('lot', k, how, turn(e), '| without ceiling', turn(e, ('ceiling',)))
for kind in ('session', 'today'):
    for b in d[kind]:
        for k in ('spendable', 'marked'):
            e = b[k]['enter']; print(kind, b['book'], k, turn(e), '|', {n: turn({x: y for x, y in e.items() if x.startswith(n)}) for n in dict.fromkeys(x.rsplit(', ', 1)[0] for x in e)} if kind == 'today' else '')
