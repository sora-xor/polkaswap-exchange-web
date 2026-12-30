"""Second implementation of the prospect study's numbers. Reads two published development summaries only.
Usage: python3 -I prospect.py REPO"""
import json, math, random, sys
from fractions import Fraction as F
from decimal import Decimal as D
R = sys.argv[1] + '/docs/reports/'
comp = json.load(open(R + 'smart-viability/comparator.json'))
life = json.load(open(R + 'smart-lifetime/summary.json'))
S = (0.25, 0.5, 0.75, 1.0)
out = {}

# ---------- distributions, by plain numerical integration ----------
phi = lambda z: 0.5 * math.erfc(-z / math.sqrt(2))
def tpower(n, d, a=0.05):
    df = n - 1
    logc = math.log(2) + df / 2 * math.log(df / 2) - math.lgamma(df / 2)
    N = 4000; top = 1 + 12 / math.sqrt(df); h = top / N
    grid = [(i * h, (1 if i == N else 4 if i % 2 else 2) * math.exp(logc + (df - 1) * math.log(i * h) - df * (i * h) ** 2 / 2)) for i in range(1, N + 1)]
    tail = lambda t, nc: sum(w * phi(nc - t * s) for s, w in grid) * h / 3
    lo, hi = 0.0, 60.0
    for _ in range(45):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if tail(m, 0) > a else (lo, m)
    return tail(lo, d * math.sqrt(n))
def fixed(d):
    guess = max(3, int(6.18 / d / d) - 3)
    while tpower(guess, d) >= 0.8: guess -= 1
    while tpower(guess, d) < 0.8: guess += 1
    return guess

# ---------- per-start scores: one number per start, the unit of the test ----------
starts = sorted(s['startMs'] for s in comp['starts'] if s['approved'])
def ref(book):
    return [float(D(s['spendable']['totalXor']) / s['sessions']['approved']) for s in comp['books'][book]['byStart'] if s['value'] in starts]
def lf(arm, book):
    return [-float(D(s['change']['cashXor']) / 180) for s in life[arm][book]['byStart'] if s['value'] in starts]
def mom(v):
    m = sum(v) / len(v); return m, math.sqrt(sum((x - m) ** 2 for x in v) / (len(v) - 1))
def seq(rows, reps, horizon, seed, bound=0.25):
    rnd = random.Random(seed); rows = [[max(-1, min(1, x / bound)) for x in r] for r in rows]; t = []
    for _ in range(reps):
        w = [[1.0] * 4 for _ in rows[0]]; hit = None
        for n in range(1, horizon + 1):
            r = rnd.choice(rows); ok = True
            for k, x in enumerate(r):
                w[k] = [a * (1 + s * x) for a, s in zip(w[k], S)]
                if sum(w[k]) < 80: ok = False
            if ok: hit = n; break
        t.append(hit if hit else math.inf)
    t.sort(); return t
def report(rows, seed, bound=0.25, reps=4000):
    t = seq(rows, reps, 700, seed, bound)
    return {'median': t[math.ceil(.5 * reps) - 1], 'power80': t[math.ceil(.8 * reps) - 1], 'within': {n: round(sum(x <= n for x in t) / reps, 4) for n in (13, 19, 26, 38, 52, 57)}}
h, p = ref('hourly'), ref('persistent')
out['reference'] = {b: {'n': len(v), 'mean': round(mom(v)[0], 5), 'sd': round(mom(v)[1], 5), 'fixed': fixed(mom(v)[0] / mom(v)[1])} for b, v in (('hourly', h), ('persistent', p))}
m, sd = mom(h); se = sd / math.sqrt(10)
out['meanInterval95 (t, 9 df)'] = [round(m - 2.2622 * se, 4), round(m + 2.2622 * se, 4)]
out['fixed at sd limits'] = [fixed(m / (sd * k)) for k in (math.sqrt(9 / 19.0228), math.sqrt(9 / 2.7004))]
out['between wallets instead of starts'] = 'not used: ten numbers per book enter the variance'
out['sequential reference hourly'] = report([[x] for x in h], 1)
out['sequential reference both'] = report(list(zip(h, p)), 2)
for a in ('life414', 'life126'):
    x, y = lf(a, 'hourly'), lf(a, 'persistent')
    out[a] = {'mean': round(mom(x)[0], 5), 'sd': round(mom(x)[1], 5), 'fixed': [fixed(mom(v)[0] / mom(v)[1]) for v in (x, y)], 'both': report(list(zip(x, y)), 3)}
for b in (0.5, 1.28): out['bound %s' % b] = report([[x] for x in h], 4, b)
out['approved starts per year'] = round(365.25 / 14 * 10 / 14, 2)

# ---------- exact binomials (integers and fractions) ----------
def cdf(k, n, q):  # q Fraction
    a, b = q.numerator, q.denominator
    return F(sum(math.comb(n, i) * a ** i * (b - a) ** (n - i) for i in range(k + 1)), b ** n)
def cp(k, n, c=0.95):
    tail = (1 - c) / 2
    g = lambda k, q: math.fsum(math.exp(math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * math.log(q) + (n - i) * math.log1p(-q)) for i in range(k + 1))
    def solve(f, goal):
        lo, hi = 1e-12, 1 - 1e-12
        for _ in range(70):
            m = (lo + hi) / 2
            lo, hi = (m, hi) if f(m) > goal else (lo, m)
        return lo
    return (0.0 if k == 0 else solve(lambda q: g(k - 1, q), 1 - tail), 1.0 if k == n else solve(lambda q: g(k, q), tail)), g
pct = lambda f: round(float(f) * 100, 3)
out['clean orders'] = {
    '14 in time if 20% late': pct(cdf(0, 14, F(1, 5))), '8 in time if 33.3% late': pct(cdf(0, 8, F(1, 3))),
    '149 in time if 2% late': pct(cdf(0, 149, F(1, 50))), '148': pct(cdf(0, 148, F(1, 50))), '299 if 1%': pct(cdf(0, 299, F(1, 100))),
    'two-sided 95% interval after 14 / 149 clean, upper %': [pct(1 - 0.025 ** (1 / 14)), pct(1 - 0.025 ** (1 / 149))],
    'clean orders needed two-sided for 20% / 2%': [math.ceil(math.log(.025) / math.log(.8)), math.ceil(math.log(.025) / math.log(.98))]}
line = 0.030582
out['502 quotes'] = {k: [pct(v) for v in cp(k, 502)[0]] for k in (7, 8, 15, 23, 24)}
g = cp(1, 502)[1]
out['one-sided error at the line: P(X>=24), P(X<=7) in %'] = [pct(1 - g(23, line)), pct(g(7, line))]
out['P(X>=24) at 5.6%, P(X<=7) at 1.1%'] = [pct(1 - g(23, .056)), pct(g(7, .011))]
out['21 hours'] = {k: [pct(v) for v in cp(k, 21)[0]] for k in (3, 4, 5, 6)}
out['1148 at 2%'] = {k: [pct(v) for v in cp(k, 1148)[0]] for k in (22, 23, 24)}
n = 400
while True:
    lo, hi = cp(round(.02 * n), n)[0]
    if hi <= .03 and lo >= .01: break
    n += 1
out['smallest n whose interval at 2% first fits +-1 point'] = n

# ---------- break-even miss, from the failure study's table ----------
hz = json.load(open(R + 'smart-hazard/summary.json'))['offerDelays']
pt = lambda n: (lambda c: (c['classes']['missed'], float(c['meanXor']), float(c['startMeanXor']), c['failedOrders']))(hz['shipped:' + n]['signed']['compact'])
f, l, c = pt('floor'), pt('limit'), pt('ceiling')
root = lambda a, b, i: a[0] + (b[0] - a[0]) * a[i] / (a[i] - b[i])
out['break-even'] = {'per lot, floor to limit': round(root(f, l, 1), 5), 'per lot, floor to ceiling': round(root(f, c, 1), 5), 'per start, limit to ceiling': round(root(l, c, 2), 5), 'per start, floor to ceiling': round(root(f, c, 2), 5),
    'charge of a missed purchase alone at 3.06%, XOR per lot': round(.0306 * .100020612589707326, 5), 'gain it must cancel': round(f[1], 5)}
print(json.dumps(out, indent=1, default=str))
