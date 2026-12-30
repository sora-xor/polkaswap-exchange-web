"""False-claim rates of the sequential test under continuous monitoring. Own code, synthetic scores only."""
import math, random, json, sys
S = (0.25, 0.5, 0.75, 1.0); REPS = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
def run(make, horizon, m=0.0, reps=REPS, seed=1):
    """Share of studies in which E(n, m) reaches 20 at a look where the claim is false."""
    rnd = random.Random(seed); hits = 0; early = 0
    for _ in range(reps):
        w = [1.0] * 4; step = make(rnd); total = 0.0
        for n in range(1, horizon + 1):
            x, mu = step(w); total += mu - m
            y = (x - m) / (1 + m)
            w = [a * (1 + s * y) for a, s in zip(w, S)]
            e = sum(w)
            if e >= 80 and total <= 1e-9:
                hits += 1; early += n <= 57; break
            if e < 1e-9: break
    return {'ever': round(hits / reps, 4), 'within57': round(early / reps, 4), 'se': round(math.sqrt(max(hits, 1)) / reps, 4)}
coin = lambda r: lambda w: ((1.0 if r.random() < .5 else -1.0), 0.0)
small = lambda r: lambda w: ((.3 if r.random() < .5 else -.3), 0.0)
skew = lambda r: lambda w: ((.05 if r.random() < .95 else -.95), 0.0)
rare = lambda r: lambda w: ((-.02 if r.random() < 50/51 else 1.0), 0.0)
def drift(r):  # losses first, then gains: the running average never rises above zero
    n = [0]
    def step(w):
        n[0] += 1; mu = -.1 if (n[0] - 1) % 80 < 40 else .1
        return (1.0 if r.random() < (1 + mu) / 2 else -1.0), mu
    return step
def adaptive(r):  # the market reacts to past scores: big swings after success, small ones otherwise
    def step(w):
        a = 1.0 if sum(w) > 8 else .4
        return (a if r.random() < .5 else -a), 0.0
    return step
def heavy(r):  # Student t with 2 degrees of freedom, scaled, cut to [-1, 1]. Symmetric, so the cut mean is 0
    def step(w):
        z = r.gauss(0, 1); v = r.gammavariate(1, 2) / 2
        return max(-1.0, min(1.0, .3 * z / math.sqrt(v))), 0.0
    return step
out = {'null holds at every look': {k: run(f, h) for k, f, h in (('coin +-1', coin, 1500), ('small +-0.3', small, 1500), ('many small gains, rare loss', skew, 1500), ('many small losses, rare gain', rare, 1500), ('drift, running mean <= 0', drift, 1500), ('reacts to earlier scores', adaptive, 1500), ('heavy tails cut at the bound', heavy, 1500))}}
def disaster(p, gain, bound=.25, reps=REPS, seed=7, horizon=57):
    """True mean zero: gain with 1-p, a loss of gain(1-p)/p XOR otherwise. Any loss beyond the bound ends the study."""
    r = random.Random(seed); claims = 0; loss = gain * (1 - p) / p
    for _ in range(reps):
        w = [1.0] * 4
        for n in range(horizon):
            if r.random() < p:
                if loss > bound: break
                x = -loss / bound
            else: x = gain / bound
            w = [a * (1 + s * x) for a, s in zip(w, S)]
            if sum(w) >= 80: claims += 1; break
    return {'loss per session, XOR': round(loss, 3), 'cut mean, XOR': round(gain * (1 - p) - min(loss, bound) * p, 4), 'claims better': round(claims / reps, 4)}
out['uncut mean exactly 0, horizon 57'] = {'%g%% disasters, gain %g' % (100 * p, g): disaster(p, g) for p, g in ((.05, .06), (.04, .05), (.03, .036), (.1, .1))}
def futility(rho, reps=REPS, horizon=1500, seed=11, m=.144):
    """Both books gain exactly m. How often does either book, or book one alone, say 'not worthwhile'?"""
    r = random.Random(seed); one = any_ = short = 0
    for _ in range(reps):
        a, b = [1.0] * 4, [1.0] * 4; first = either = None
        for n in range(1, horizon + 1):
            p = (1 + m) / 2; u = r.random(); v = u if r.random() < rho else r.random()
            for w, q in ((a, u), (b, v)):
                x = 1.0 if q < p else -1.0
                y = (m - x) / (1 - m)
                for i, s in enumerate(S): w[i] *= 1 + s * y
            if first is None and sum(a) >= 80: first = n
            if either is None and (sum(a) >= 80 or sum(b) >= 80): either = n
            if either and first: break
            if sum(a) < 1e-9 and sum(b) < 1e-9: break
        one += first is not None; any_ += either is not None; short += either is not None and either <= 57
    return {'one book': round(one / reps, 4), 'either book': round(any_ / reps, 4), 'either book within 57': round(short / reps, 4)}
out['true gain equals m in both books, claim "not worthwhile"'] = {'books independent': futility(0), 'books 90% shared': futility(.9)}
print(json.dumps(out, indent=1))
