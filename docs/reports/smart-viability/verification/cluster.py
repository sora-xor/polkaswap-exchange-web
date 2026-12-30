"""How often would the stage-1 rule (24 or more misses in 502 hourly quotes) stop the program at a true rate below 3.1%?
Beta-binomial clusters of one start each, with the correlation the prospect study reports (0.0364)."""
import math
def betabin(n, p, rho):
    s = 1 / rho - 1; a, b = p * s, (1 - p) * s; lg = math.lgamma
    return [math.exp(lg(n+1)-lg(k+1)-lg(n-k+1)+lg(k+a)+lg(n-k+b)-lg(n+a+b)+lg(a+b)-lg(a)-lg(b)) for k in range(n+1)]
def conv(x, y):
    out = [0.0] * (len(x) + len(y) - 1)
    for i, a in enumerate(x):
        for j, b in enumerate(y): out[i + j] += a * b
    return out
for p in (.01, .02, .025, .0306):
    d = conv(betabin(336, p, .03642), betabin(166, p, .03642))
    print('true rate %.2f%%: stop (>=24) %.1f%%, "proved below" (<=7) %.1f%%' % (100*p, 100*sum(d[24:]), 100*sum(d[:8])))
for p in (.05, .08):
    d = conv(betabin(336, p, .03642), betabin(166, p, .03642))
    print('true rate %.2f%%: "proved below" (<=7) although above: %.1f%%' % (100*p, 100*sum(d[:8])))
# What a missed purchase itself costs, from the two rows used for the 3.1% line
floor, limit, miss, charge = .037507615538792692, -.015620084893581939, .043311688, .100020612589707326
print('drop floor to limit per lot', floor - limit, 'of which missed purchases', miss * (floor + charge), 'share', miss * (floor + charge) / (floor - limit))
print('miss rate that cancels the gain if nothing else changes', floor / (floor + charge))
