"""Third pass: lost starts, sample sizes at a loss bound of 3.0804 XOR and the wider stop rule. Own code, reads two
published summaries. Usage: python3 -I prospect3.py REPO PART   (PART: lost, need, stop, shape)"""
import json, math, random, sys
from decimal import Decimal as D
R = sys.argv[1] + '/docs/reports/'; PART = sys.argv[2]
comp = json.load(open(R + 'smart-viability/comparator.json'))
starts = [s['startMs'] for s in comp['starts'] if s['approved']]
def col(book, kind):
    return [float(D(s[kind]['totalXor']) / s['sessions']['approved']) for s in comp['books'][book]['byStart'] if s['value'] in starts]
B, M, U, S, GOAL = 3.0804, 0.036, 0.25, (0.25, 0.5, 0.75, 1.0), 20
LOST = None
def gain(w, r, lost=-B):
    return [0.0 if a <= 0 else a * max(0.0, 1 + (lost if d is None else d) / B) for a, d in zip(w or [1.0] * len(r), r)]
def dis(w, r, lost=U):
    w = w or [[1.0] * 4 for _ in r]
    return [[a * (1 + s * (M - min(lost if d is None else d, U)) / (U - M)) for a, s in zip(x, S)] for x, d in zip(w, r)]
level = lambda w: sum(map(sum, w)) / (4 * len(w))
def run(make, claim, horizon, reps, skip=False, lost=None):
    """share of studies that ever claim. skip: a lost start is left out instead of counted"""
    c = 0
    for i in range(reps):
        f, w = make(i), None
        for n in range(1, horizon + 1):
            r = f(n, w)
            if skip and r[0] is None: continue
            if claim == 'better':
                w = gain(w, r, -B if lost is None else lost)
                if min(w) >= GOAL: c += 1; break
                if max(w) <= 0: break
            else:
                w = dis(w, r, U if lost is None else lost)
                if level(w) >= GOAL: c += 1; break
    return round(c / reps, 4)
out = {}
if PART == 'lost':
    def halves(mean, a, drop):                 # result = mean + first half + second half; the observer sees the first
        def make(i):
            rng = random.Random(f'h{mean}/{a}/{drop}/{i}')
            def f(n, w):
                x, y = rng.choice((-a, a)), rng.choice((-a, a))
                return [None, None] if (x < 0) == (drop == 'bad') else [mean + x + y] * 2
            return f
        return make
    def last_moment(mean, loss, g, drop):      # the observer knows the whole result before the start ends
        p = (g - mean) / (g + loss)
        def make(i):
            rng = random.Random(f'l{mean}/{loss}/{drop}/{i}')
            def f(n, w):
                d = -loss if rng.random() < p else g
                return [None, None] if (d < 0) == (drop == 'bad') else [d, d]
            return f
        return make
    def steer(i):                              # gives a start up only if that lifts the evidence for a dismissal
        rng = random.Random(f's{i}'); p = (U - M) / (U + 0.3)
        def f(n, w):
            d = [-0.3 if rng.random() < p else U for _ in (0, 1)]
            return [None, None] if level(dis(w, d)) < level(dis(w, [None, None])) else d
        return f
    for a in (0.1, 0.4):
        for skip in (True, False): out[f'better, true mean 0, halves of {a}, bad ones given up, ' + ('left out' if skip else 'counted at the worst value')] = run(halves(0, a, 'bad'), 'better', 57, 4000, skip)
    for skip in (True, False): out['better, 1.28 lost in 2.7% of starts, all of these given up, ' + ('left out' if skip else 'counted at the worst value')] = run(last_moment(0, 1.28, 0.036, 'bad'), 'better', 1500, 1500, skip)
    for a in (0.05, 0.1):
        out[f'dismissed, both books gain m, halves of {a}, good ones given up, left out'] = run(halves(M, a, 'good'), 'dismissed', 57, 4000, True)
        out[f'dismissed, both books gain m, halves of {a}, good ones given up, counted at U'] = run(halves(M, a, 'good'), 'dismissed', 57, 4000)
        out[f'dismissed, both books gain m, halves of {a}, good ones given up, counted at -B'] = run(halves(M, a, 'good'), 'dismissed', 57, 4000, False, -B)
    for h in (57, 400): out[f'dismissed, both books gain m, start given up only if that raises the evidence, {h} starts'] = run(steer, 'dismissed', h, 4000)
    # the proof in one line each: the counted value is never above (gain) / below in evidence (dismissal) any true result
    out['largest factor of a lost start, gain and dismissal'] = [1 - B / B, [1 + s * (M - U) / (U - M) for s in S]]
if PART == 'need':
    h, p = col('hourly', 'spendable'), col('persistent', 'spendable'); mean = lambda v: sum(v) / len(v); mh, mp = mean(h), mean(p)
    fewest = lambda g, b: math.ceil(math.log(16) / math.log1p(g / b))
    out['means'] = [mh, mp]; mk = (col('hourly', 'marked'), col('persistent', 'marked')); out['marked means'] = [mean(x) for x in mk]
    out['fewest'] = {'0.036 at 3.0804': fewest(.036, B), '0.036 at 1.28': fewest(.036, 1.28), 'marked at 3.0804': fewest(min(mean(x) for x in mk), B)}
    def need(rows, b, reps=4000, cap=1500):
        t = []
        for i in range(reps):
            rng = random.Random(f'n{b}/{i}'); a = c = 0.0; hit = cap + 1
            for n in range(1, cap + 1):
                x, y = rng.choice(rows); a += math.log1p(x / b); c += math.log1p(y / b)
                if a >= math.log(20) and c >= math.log(20): hit = n; break
            t.append(hit)
        t.sort(); return t[math.ceil(.8 * reps) - 1]
    out['80% power'] = {'spendable, 3.0804': need(list(zip(h, p)), B), 'spendable, 1.28': need(list(zip(h, p)), 1.28), 'marked, 3.0804': need(list(zip(*mk)), B)}
    zero = [(a - mh, b - mp) for a, b in zip(h, p)]
    def when(first_lost, reps=6000, cap=200, rows=zero):
        t = []
        for i in range(reps):
            rng = random.Random(f'w{i}'); w = None; hit = cap + 1
            for n in range(1, cap + 1):
                w = dis(w, [None, None] if n <= first_lost else rng.choice(rows))
                if level(w) >= GOAL: hit = n; break
            t.append(hit)
        t.sort(); return t
    for k in (0, 1, 2):
        t = when(k); out[f'dismissal without a true gain, {k} lost starts'] = {'80% within': t[math.ceil(.8 * len(t)) - 1], 'within 38, 54, 65, 78': [round(sum(x <= n for x in t) / len(t), 3) for n in (38, 54, 65, 78)]}
    for k in (0, 1):
        w, n = None, 0
        while True:
            n += 1; w = dis(w, [None, None] if n <= k else [0.0, 0.0])
            if level(w) >= GOAL: break
        out[f'never differs, {k} lost'] = n
P, Q, G, REPS = 0.2008, 0.6253, 0.100787, 40000
P2, Q2, G2 = 0.138, 0.933, 0.038
def binom(rng, n, p):
    if p <= 0: return 0
    c, k, l = 0, 0, math.log1p(-p)
    while True:
        c += int(math.log(1 - rng.random()) / l) + 1
        if c > n: return k
        k += 1
def quant(m, icc, tag, n=20000):
    if m <= 0: return [0.0] * n
    rng = random.Random(f'q{m}/{icc}/{tag}'); k = 1 / icc - 1; return sorted(rng.betavariate(m * k, (1 - m) * k) for _ in range(n))
def rate(p, q, icc, blocks, cost=(P, Q), T=0.26, reps=REPS):
    a, b = quant(p, icc, 'a'), quant(q, icc, 'b'); rng = random.Random(f'r{p}/{q}/{icc}/{blocks}'); c = 0
    for _ in range(reps):
        x = 0.0
        for n in blocks:
            u = rng.randrange(20000); x += cost[0] * binom(rng, n, a[u]) + cost[1] * binom(rng, n, b[u])
        c += x / sum(blocks) >= T
    return round(c / reps, 4)
ONE, TWO = (502,), (336, 166)
if PART == 'stop':
    line = lambda i, g, p, q: ((1 - i) * g / p, i * g / q)
    for name, icc, blocks in (('measured (0.046), separate', .046, TWO), ('measured (0.046), one', .046, ONE), ('0.08, separate', .08, TWO), ('0.08, one', .08, ONE), ('0.15, one', .15, ONE)):
        row = {'false stop, largest of 5 points of the line': max(rate(*line(i, G, P, Q), icc, blocks) for i in (0, .25, .5, .75, 1)), 'false stop at equal rates': rate(G / (P + Q), G / (P + Q), icc, blocks)}
        for r in (.2, .25, .3, .4): row[f'{int(100 * r)}%'] = rate(r, r, icc, blocks)
        row['38% and 49%'] = rate(.38, .49, icc, blocks); out[name] = row
    out['by lots, 0.16: false stop at 0.08 and 0.15, one condition'] = [max(rate(*line(i, G2, P2, Q2), icc, ONE, (P2, Q2), .16) for i in (0, .25, .5, .75, 1)) for icc in (.08, .15)]
if PART == 'shape':
    # one condition for all hours, equal rates on the line, same correlation, but two states (calm or bad) instead of a beta
    p = G / (P + Q)
    for icc in (.036, .046, .08):
        best = (0, None); var = icc * p * (1 - p)
        for hi in [x / 200 for x in range(60, 100)]:
            w = var / (var + (hi - p) ** 2); lo = p - (hi - p) * w / (1 - w)
            if lo < 0: continue
            rng = random.Random(f't{icc}/{hi}'); c = 0
            for _ in range(8000):
                r = hi if rng.random() < w else lo
                c += (P * binom(rng, 502, r) + Q * binom(rng, 502, r)) / 502 >= .26
            if c / 8000 > best[0]: best = (c / 8000, {'bad state': hi, 'share': round(w, 3), 'calm state': round(lo, 3)})
        out[f'two states, correlation {icc}: largest false stop'] = best
print(json.dumps(out, indent=1))
