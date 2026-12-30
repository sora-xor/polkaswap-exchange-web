import os
import sys,json
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dp import *
pub=json.load(open('docs/reports/smart-control/summary.json'))
T=pub['thresholds']['limit']['typical']; q=float(T['size']); X,D=float(T['book']['x']),float(T['book']['t']); g0=T['gap']
print('chance to cover all costs within 96 h: best program / take the first covering offer / worst single state gap')
for name,hl in (('7h',T['fitted']),('163h',163.),('walk',None)):
    g,rows=chain(T['moves']['sd24'],hl,T['moves']['update'],97,g0,3); at=min(range(len(g)),key=lambda i:abs(g[i]-g0))
    books=[book(X,D,x-g0) for x in g]; d=buy((X,D),q); rec=[sell(b,d) for b in books]; ok=[fits(b,d) for b in books]; K=4; n=len(g)
    for e in (0,60/3600,414/3600,.5,1):
        best=[[0.]*n for _ in range(K+1)]; first=[[0.]*n for _ in range(K+1)]; gap=0
        for h in range(96):
            nb=[];nf=[]
            for k in range(K+1):
                need=q+FEE*(k+2); wb=[ev(r,best[k]) for r in rows]; wf=[ev(r,first[k]) for r in rows]; vb=wb[:]; vf=wf[:]
                if k<K:
                    for i in range(n):
                        if not ok[i]: continue
                        a,w=rows[i]
                        def s(V): return (1-e)*(rec[i]>=need)+(e*sum(p*((rec[j]>=need) if rec[j]>=rec[i]-1e-15 else V[k+1][j]) for p,j in zip(w,range(a,a+len(w)))) if e else 0)
                        sb=s(best); vb[i]=max(vb[i],sb)
                        if rec[i]>=need: vf[i]=s(first); gap=max(gap,wb[i]-sb)
                nb.append(vb); nf.append(vf)
            best,first=nb,nf
        print(name,round(e,4),'%.5f %.5f difference %.5f, largest one-state advantage of waiting %.5f'%(best[0][at],first[0][at],best[0][at]-first[0][at],gap))
