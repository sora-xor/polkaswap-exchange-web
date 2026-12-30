import os
import sys,json,math,collections
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dp import *
S=os.environ['VERIFY']+'/'
pub=json.load(open('docs/reports/smart-control/summary.json'))
eng=json.load(open(S+'data/engine77.json')); tapes={t['startMs']:t for t in json.load(open(S+'data/tapes.json'))}
z={s:[math.log(int(b)/int(a)) for a,b in zip(t['xs'],t['ts'])] for s,t in tapes.items()}
P=502
out=collections.defaultdict(list); inp=pub['inputs']
for e_name,expo in (('minute',60/3600),('limit',414/3600)):
    for l in eng:
        s=l['startMs']; at=P+l['hour']; H=P+335-at; q=int(l['gross'])/1e18
        gap=z[s][at]-sum(z[s][at-168:at])/168
        X,D=int(tapes[s]['xs'][at])/1e18,int(tapes[s]['ts'][at])/1e18
        g,rows=chain(inp[str(s)]['sd24'],inp[str(s)]['fitted'],inp[str(s)]['update'],H,gap,2)
        i0=min(range(len(g)),key=lambda i:abs(g[i]-gap)); books=[book(X,D,x-gap) for x in g]; d=buy((X,D),q)
        rec=[sell(b,d) for b in books]; ok=[fits(b,d) for b in books]; mins=[None]+[int(m)/1e18 for m in l['min']]
        for acc in ('zero','marked'):
            fin=[0.]*len(g) if acc=='zero' else [max(0,r-FEE) for r in rec]
            V,_=exit_program(rows,rec,ok,H-1,fin,expo)
            W,_=exit_program(rows,rec,ok,H-1,fin,expo,rule=lambda h,i,k:rec[i]>=mins[h]+k*FEE,layers=6)
            out[(e_name,acc,s)].append((ev(rows[i0],V[H-1][0]),ev(rows[i0],W[H-1][0])))
for e in('minute','limit'):
    for acc in('zero','marked'):
        m=[(s,len(v),sum(a-b for a,b in v)/len(v)) for (x,y,s),v in out.items() if x==e and y==acc]
        allv=[a-b for (x,y,s),v in out.items() if x==e and y==acc for a,b in v]
        st=pub['insideModel'][e]['fitted-'+acc]['lostByShippedExit']
        print(e,acc,'mine: starts %.4f pooled %.4f'%(sum(x[2] for x in m)/len(m),sum(allv)/len(allv)),'study: %.4f pooled %.4f'%(st['value'],st['pooled']),[(x[1],round(x[2],3)) for x in m])
