# Largest false-stop chance of the rule 0.2008 p + 0.6253 q >= 0.26 when the weeks are either calm or bad.
from math import lgamma, log, exp
P, Q, STOP = .2008, .6253, .26
line = .1006 / 1  # mean index on the break-even line, set below from equal rates
def pmf(n, x):
    if x <= 0: return [1.] + [0.] * n
    if x >= 1: return [0.] * n + [1.]
    return [exp(lgamma(n+1)-lgamma(k+1)-lgamma(n-k+1)+k*log(x)+(n-k)*log(1-x)) for k in range(n+1)]
def tail(n, x, need): return sum(pmf(n, x)[need:])
N = 502; need = next(k for k in range(N + 1) if (P + Q) * k / N >= STOP - 1e-12)
for mu in (.1220, .1225):
    for rho in (.046, .08, .15):
        v = rho * mu * (1 - mu); one = (0,); two = (0,)
        for i in range(1, 700):
            b = mu + i / 1000
            if b > 1: break
            w = v / (v + (b - mu) ** 2); a = mu - v / (b - mu)
            if a < 0: continue
            one = max(one, (w * tail(N, b, need) + (1 - w) * tail(N, a, need), b, w, a))
            if i % 4 == 0:
                A, B = {}, {}
                for s, x in ((0, a), (1, b)): A[s], B[s] = pmf(336, x), pmf(166, x)
                t = 0
                for s in (0, 1):
                    for u in (0, 1):
                        cum = [0.] * 168
                        for k in range(166, -1, -1): cum[k] = cum[k + 1] + B[u][k]
                        t += (w if s else 1 - w) * (w if u else 1 - w) * sum(A[s][j] * (cum[max(0, need - j)] if need - j <= 166 else 0) for j in range(337))
                two = max(two, (t, b, w, a))
        print(mu, rho, 'one condition %.1f%%' % (100 * one[0]), 'two conditions %.1f%%' % (100 * two[0]), 'needs', need, 'bad rate %.2f share %.2f calm %.2f' % one[1:], 'Cantelli %.1f%%' % (100 * v / (v + (need / N - mu) ** 2)))
