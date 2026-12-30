import os
import sys,json
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dp import *
pub=json.load(open('docs/reports/smart-control/summary.json'))
T=pub['thresholds']['limit']['typical']; q=float(T['size']); X,D=float(T['book']['x']),float(T['book']['t']); g0=T['gap']; H=T['hours']
g,rows=chain(T['moves']['sd24'],T['fitted'],T['moves']['update'],H,g0,2); at=min(range(len(g)),key=lambda i:abs(g[i]-g0))
books=[book(X,D,x-g0) for x in g]; d=buy((X,D),q); rec=[sell(b,d) for b in books]; ok=[fits(b,d) for b in books]
V,G=exit_program(rows,rec,ok,H-1,[0.]*len(g),0)
p=[0.]*len(g)
for j,w in enumerate(rows[at][1]): p[rows[at][0]+j]+=w
cdf=[];alive=1
for h in range(H-1,0,-1):
    sold=sum(p[i] for i in range(len(g)) if G[h][0][i] is not None and G[h][0][i]>=0); 
    p=[0. if (G[h][0][i] is not None and G[h][0][i]>=0) else p[i] for i in range(len(g))]
    alive-=sold; cdf.append(1-alive)
    n=[0.]*len(g)
    for i,x in enumerate(p):
        if x:
            a,w=rows[i]
            for j,y in enumerate(w): n[a+j]+=x*y
    p=n
print('model: share sold by hour 24 %.3f, 48 %.3f, 103 %.3f; median %d h'%(cdf[23],cdf[47],cdf[102],next(i+1 for i,c in enumerate(cdf) if c>=.5)))
