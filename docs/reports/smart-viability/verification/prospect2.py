"""Second pass: attack the prospect study's new tests and trace its constants. Reads three published development
summaries only. Usage: python3 -I prospect2.py REPO PART   (PART: exact, gain, dismiss, power, stop)"""
import json, math, random, sys
from decimal import Decimal as D
R = sys.argv[1] + '/docs/reports/'; PART = sys.argv[2]
comp = json.load(open(R + 'smart-viability/comparator.json'))
hz = json.load(open(R + 'smart-hazard/summary.json'))
B, M, U, S = 3.28, 0.036, 0.25, (0.25, 0.5, 0.75, 1.0)
LN16, LN20 = math.log(16), math.log(20)
starts = [s['startMs'] for s in comp['starts'] if s['approved']]
def col(book, kind):
    return [float(D(s[kind]['totalXor']) / s['sessions']['approved']) for s in comp['books'][book]['byStart'] if s['value'] in starts]
def mom(v):
    m = sum(v) / len(v); return m, math.sqrt(sum((x - m) ** 2 for x in v) / (len(v) - 1))
fewest = lambda g, b, power=0.8, a=0.05: math.ceil(math.log(power / a) / math.log1p(g / b))
out = {}

if PART == 'exact':
    FEE = 0.100020612589707326
    fees = int(2 / FEE)                       # charges that fit in the 2 XOR allowance
    lot = 1.28                                # 10 - 87.2% of the peak, purchase charge included
    tight = lot + (fees - 1) * FEE            # every later charge is a failed sale
    out['charges that fit in the allowance'] = fees
    out['tightest loss of a session, spendable XOR'] = round(tight, 4)
    g = {k: [mom(col(b, k))[0] for b in ('hourly', 'persistent')] for k in ('spendable', 'marked')}
    out['development mean per approved session'] = g
    gs, gm = min(g['spendable']), min(g['marked'])
    out['smallest start mean, spendable / marked'] = [min(col('hourly', k) + col('persistent', k)) for k in ('spendable', 'marked')]
    out['fewest starts, spendable'] = {str(b): [fewest(0.036, b), fewest(gs, b)] for b in (3.28, 3.18, round(tight, 4), 1.28)}
    # Marked wealth: DAI valued at spot less 0.6% swap fee and one charge. The loss then depends on how far DAI per XOR rises.
    order = lot - FEE
    def marked(rise):  # purchase signed at its minimum in a 65 XOR pool, then DAI per XOR up by `rise` from the pool after it
        pool = 65; paid = order * 0.994; part = paid / (pool + paid)
        dai = part * 0.995                                  # share of the DAI side, signed minimum
        x, t = pool + paid, 1 - part
        spot = t / x * (1 + rise)
        return lot - max(0, dai / spot * 0.994 - FEE)
    out['marked loss of today\'s largest lot by rise of DAI per XOR'] = {f'{int(100 * r)}%': round(marked(r), 3) for r in (0, 0.4, 1.08, 3)} | {'no limit': lot}
    rows = {}
    for name, b in (('no limit on price, all charges', tight), ('no limit on price, one lot only', lot), ('rise at most 108%, all charges', marked(1.08) + (fees - 1) * FEE), ('rise at most 108%, one lot only', marked(1.08))):
        rows[name] = {'B': round(b, 3), 'gain 0.036': fewest(0.036, b), 'development gain in marked value': fewest(gm, b)}
    out['fewest starts, marked wealth'] = rows
    out['bound needed for 57 / 26 starts at 0.036'] = [round(0.036 / math.expm1(LN16 / n), 3) for n in (57, 26)]
    c = {n: hz['offerDelays']['shipped:' + n]['signed']['compact'] for n in ('floor', 'limit', 'ceiling')}
    for w in ('startMeanXor', 'meanXor'):
        gain = float(c['floor'][w]); p = gain + FEE; pts = []
        for n in ('floor', 'limit', 'ceiling'):
            k = c[n]['classes']; fs = c[n]['failedOrders'] - k['missed']; closed = sum(k['closed%d' % i] for i in range(4))
            pts.append((k['missed'], fs / (fs + closed), float(c[n][w])))
        i = next(j for j, x in enumerate(pts) if x[2] < 0); a, b = pts[i - 1], pts[i]; s = a[2] / (a[2] - b[2])
        zp, zq = (a[j] + s * (b[j] - a[j]) for j in (0, 1))
        q = (gain - p * zp) / zq
        out['stop rule from ' + w] = {'gain': round(gain, 5), 'per missed purchase': round(p, 5), 'per missed sale quote': round(q, 5), 'zero at': [round(zp, 4), round(zq, 4)], 'between': i,
            'same rate': round(gain / (p + q), 4), 'cases': [[round(v, 4) for v in x] for x in pts], 'line at the limit case against the study': [round(gain - p * pts[1][0] - q * pts[1][1], 4), round(pts[1][2], 4)]}

def first(draw, step, horizon):
    w = None
    for n in range(1, horizon + 1):
        w, claim = step(w, draw(n), n)
        if claim: return n
    return math.inf
def gain_step(w, r, n):
    w = [a + math.log1p(max(d, -B) / B) if d > -B else -math.inf for a, d in zip(w or [0.0] * len(r), r)]
    return w, all(a >= LN20 for a in w)
def dis_step(w, r, n):
    w = w or [[1.0] * 4 for _ in r]
    for k, d in enumerate(r): w[k] = [a * (1 + s * (M - min(d, U)) / (U - M)) for a, s in zip(w[k], S)]
    return w, sum(map(sum, w)) / (4 * len(r)) >= 20
def share(make, step, reps, horizons):
    t = [first(make(i), step, max(horizons)) for i in range(reps)]
    return {str(h): round(sum(x <= h for x in t) / reps, 4) for h in horizons}
def two(rng, loss, p, g): return -loss if rng.random() < p else g

if PART == 'gain':
    reps, H = 2000, (57, 315, 1500)
    def iid(g, loss): 
        p = g / (g + loss)
        def make(i):
            rng = random.Random(f'{g}/{loss}/{i}'); return lambda n: [two(rng, loss, p, g)]
        return make
    for g, l in ((0.05, 1.2), (0.036, 1.164), (0.036, 3.28), (0.5, 3.28), (0.2, 0.2)): out[f'steady {g}, loss {l}'] = share(iid(g, l), gain_step, reps, H)
    def heavy(i):                               # Pareto losses, index 1.1, cut at B, shifted to mean zero
        rng = random.Random(f'h{i}'); cutmean = sum(min(B, 0.02 * ((k + .5) / 20000) ** (-1 / 1.1)) for k in range(20000)) / 20000 if not hasattr(heavy, 'm') else heavy.m
        heavy.m = cutmean; return lambda n: [cutmean - min(B, 0.02 * rng.random() ** (-1 / 1.1))]
    out['heavy tailed losses (Pareto 1.1)'] = share(heavy, gain_step, reps, H)
    def drift(period, amp):                     # expected value falls first, then rises, so the running average is never above zero
        def make(i):
            rng = random.Random(f'd{period}/{amp}/{i}')
            def f(n):
                mu = -amp if (n - 1) % (2 * period) < period else amp
                return [mu + rng.choice((-0.2, 0.2))]
            return f
        return make
    for a in ((20, 0.05), (100, 0.1), (400, 0.2)): out[f'expected value -{a[1]} then +{a[1]}, {a[0]} starts each'] = share(drift(*a), gain_step, reps, H)
    def adaptive(i):                            # chooses the size of the rare loss from its own evidence: aims to land exactly on 20
        rng = random.Random(f'a{i}'); st = {'w': 0.0}
        def f(n):
            need = math.exp(LN20 - st['w']) - 1  # relative step that reaches 20 at once
            g = min(B * need * (1 + 1e-9), 1.5); p = g / (g + B); d = two(rng, B, p, g)
            st['w'] = -math.inf if d <= -B else st['w'] + math.log1p(d / B); return [d if st['w'] > -math.inf else 0.0]
        return f
    out['history dependent, steers towards the threshold (20,000 studies)'] = share(adaptive, gain_step, 20000, (57, 315))
    out['steady 0.036, loss 3.28 (20,000 studies)'] = share(iid(0.036, 3.28), gain_step, 20000, (57, 315))
    def after_loss(i):                          # gains 0.1 for sure after a loss, pays for it after a gain; conditional mean zero throughout
        rng = random.Random(f'l{i}'); st = {'last': 1}
        def f(n):
            g, l = (0.1, 0.5) if st['last'] < 0 else (0.03, 3.28); d = two(rng, l, g / (g + l), g); st['last'] = d; return [d]
        return f
    out['history dependent, risk rises after gains'] = share(after_loss, gain_step, reps, H)
    out['the same path in both books'] = 'same as one book, since both must reach 20'

if PART == 'dismiss':
    reps, H = 3000, (57, 300, 1000)
    def coin(lo, shared, hi=U):                 # +U or -lo with mean m
        p = (hi - M) / (hi + lo)
        def make(i):
            rng = random.Random(f'c{lo}/{shared}/{i}')
            def f(n):
                u, v = rng.random(), rng.random(); v = u if rng.random() < shared else v
                return [-lo if x < p else hi for x in (u, v)]
            return f
        return make
    for lo in (0.05, 0.25, 1.28, 3.28):
        for sh in (0, 1): out[f'+{U} or -{lo}, books {"identical" if sh else "independent"}'] = share(coin(lo, sh), dis_step, reps, H)
    def opposed(i):
        rng = random.Random(f'o{i}'); p = (U - M) / (2 * U)
        def f(n):
            u = rng.random(); return [-U if u < p else U, -U if u > 1 - p else U]
        return f
    out['books opposed'] = share(opposed, dis_step, reps, H)
    def steer(i):                               # the loss is as large as needed for one book to reach 40 at once
        rng = random.Random(f's{i}'); st = [[1.0] * 4, [1.0] * 4]
        def f(n):
            r = []
            for k in (0, 1):
                w = sum(st[k]) / 4; lo = max(0.05, min(50, (40 / max(w, 1e-9) - 1) * (U - M) / max(sum(a * s for a, s in zip(st[k], S)) / sum(st[k]), 1e-9) - M))
                d = -lo * 1.0001 if rng.random() < (U - M) / (U + lo) else U; r.append(d)
                st[k] = [a * (1 + s * (M - d) / (U - M)) for a, s in zip(st[k], S)]
            return r
        return f
    out['history dependent, steers one book to 40'] = share(steer, dis_step, reps, H)
    h, p = col('hourly', 'spendable'), col('persistent', 'spendable'); mh, mp = mom(h)[0], mom(p)[0]
    def pub(target):
        rows = [(a - mh + target, b - mp + target) for a, b in zip(h, p)]
        def make(i):
            rng = random.Random(f'p{target}/{i}'); return lambda n: rng.choice(rows)
        return make
    out['published starts, mean m'] = share(pub(M), dis_step, reps, H)
    out['published starts, mean 0 (correct dismissal)'] = share(pub(0), dis_step, reps, (26, 38, 54, 78))
    out['published starts, mean -m (correct dismissal)'] = share(pub(-M), dis_step, reps, (13, 20, 26))
    n, w = 0, None
    while True:
        n += 1; w, c = dis_step(w, [0.0, 0.0], n)
        if c: break
    out['never differs: dismissed after'] = n

if PART == 'power':
    reps, cap = 2000, 1600
    life = json.load(open(R + 'smart-lifetime/summary.json'))
    def lf(a, b): return [-float(D(s['change']['cashXor']) / 180) for s in life[a][b]['byStart'] if s['value'] in starts]
    h, p = col('hourly', 'spendable'), col('persistent', 'spendable'); mh, mp = mom(h)[0], mom(p)[0]
    sets = {'reference': list(zip(h, p)), 'half': [(a - mh + mh / 2, b - mp + mh / 2) for a, b in zip(h, p)], 'life414': list(zip(lf('life414', 'hourly'), lf('life414', 'persistent'))), 'life126': list(zip(lf('life126', 'hourly'), lf('life126', 'persistent')))}
    def need(rows, bound, tag, normal=False):
        logs = [[math.log1p(x / bound) for x in r] for r in rows]; mu = [mom([r[k] for r in rows]) for k in (0, 1)]; t = []
        for i in range(reps):
            rng = random.Random(f'{tag}/{i}'); a = b = 0.0; hit = math.inf
            for n in range(1, cap + 1):
                if normal: z = rng.gauss(0, 1); x, y = (math.log1p(max(-.999 * bound, m + s * z) / bound) for m, s in mu)
                else: x, y = rng.choice(logs)
                a += x; b += y
                if a >= LN20 and b >= LN20: hit = n; break
            t.append(hit)
        t.sort(); return t[math.ceil(.8 * reps) - 1]
    for k, r in sets.items(): out[k] = {'80% power, starts': need(r, B, k), 'fewest': fewest(min(mom([x[j] for x in r])[0] for j in (0, 1)), B)}
    out['reference, normal draws'] = need(sets['reference'], B, 'n', True)
    for b in (3.0804, 1.28): out[f'reference, bound {b}'] = need(sets['reference'], b, f'b{b}')
    mk = list(zip(col('hourly', 'marked'), col('persistent', 'marked')))
    for b in (3.0804, 1.28, 0.85): out[f'reference in marked value, bound {b}'] = need(mk, b, f'm{b}')
    out['marked value, mean and spread by book'] = [mom([r[k] for r in mk]) for k in (0, 1)]

if PART == 'stop':
    P, Q, T, hours, reps = 0.2008, 0.6253, 0.1836, (336, 166), 20000
    def beta(rng, mean, icc): 
        if mean <= 0: return 0.0
        k = 1 / icc - 1; return rng.betavariate(mean * k, (1 - mean) * k)
    def quant(mean, icc, n=20000):
        if mean <= 0: return [0.0] * n
        rng = random.Random(f'q{mean}'); return sorted(beta(rng, mean, icc) for _ in range(n))
    def binom(rng, n, p):                       # normal approximation is not used: exact by gaps
        if p <= 0: return 0
        c, k, l = 0, 0, math.log1p(-p)
        while True:
            c += int(math.log(1 - rng.random()) / l) + 1
            if c > n: return k
            k += 1
    def rate(p, q, icc, together=True, blocks=hours, reps=reps, tag=''):
        a, b = quant(p, icc), quant(q, icc); rng = random.Random(f's{p}{q}{icc}{tag}'); N = sum(blocks); c = 0
        for _ in range(reps):
            x = 0.0
            for n in blocks:
                u = rng.randrange(20000); v = u if together else rng.randrange(20000)
                x += P * binom(rng, n, a[u]) + Q * binom(rng, n, b[v])
            c += x / N >= T
        return round(c / reps, 4)
    gain = 0.100787; line = lambda i: ((1 - i) * gain / P, i * gain / Q)
    out['chance to stop on the line, correlation 0.046'] = {str(i): rate(*line(i), 0.046) for i in (0, 0.25, 0.5, 0.75, 1)}
    same = gain / (P + Q)
    out['same rate at the line'] = round(same, 4)
    for icc in (0.036, 0.046, 0.08, 0.15): out[f'same rate on both sides at the line, correlation {icc}'] = rate(same, same, icc)
    out['one shared condition for all 502 hours, correlation 0.046'] = {'same rate': rate(same, same, 0.046, blocks=(502,)), 'sales only': rate(*line(1), 0.046, blocks=(502,))}
    out['power at the same rate'] = {str(r): rate(r, r, 0.046) for r in (0.05, 0.1, 0.15, 0.2, 0.25, 0.3)}
    out['by the lot-weighted line (same rate 3.5%): chance to stop at 5%, 10%'] = [rate(.05, .05, .046, tag='x'), rate(.1, .1, .046, tag='x')]
print(json.dumps(out, indent=1))
