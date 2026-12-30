import os
import sys,json,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dp import *
S=os.environ['VERIFY']+'/'
pub=json.load(open('docs/reports/smart-control/summary.json'))
T=pub['thresholds']['limit']['typical']; q=float(T['size']); X,D=float(T['book']['x']),float(T['book']['t']); g0=T['gap']; H=T['hours']
eng={(r['left'],r['lag']):int(r['out'])/1e18 for r in json.load(open(S+'data/engine.json'))}
EX={'minute':60/3600,'limit':414/3600}
for name,hl in (('fitted',T['fitted']),('long',163.),('walk',None)):
  for det in ((2,4) if name=='fitted' else (3,)):
    t0=time.time(); g,rows=chain(T['moves']['sd24'],hl,T['moves']['update'],H,g0,det)
    at=min(range(len(g)),key=lambda i:abs(g[i]-g0)); books=[book(X,D,x-g0) for x in g]
    d=buy((X,D),q); rec=[sell(b,d) for b in books]; ok=[fits(b,d) for b in books]
    for e in ('minute','limit'):
      for acc in ('zero','marked'):
        fin=[0.]*len(g) if acc=='zero' else [max(0,r-FEE) for r in rec]
        V,G=exit_program(rows,rec,ok,H-1,fin,EX[e])
        worth=ev(rows[at],V[H-1][0])
        rule=lambda h,i,k:(rec[i]>=eng[(h,414000)]+k*FEE)
        W,_=exit_program(rows,rec,ok,H-1,fin,EX[e],rule=rule,layers=7)
        ship=ev(rows[at],W[H-1][0])
        line=[(H-1-0-(a-0)+1 if False else a,round(edge(g,rec,G[H-a][0]) if edge(g,rec,G[H-a][0]) is not None else -1,4)) for a in (1,6,12,48,172,190,194,195)]
        mine={r['hoursHeld']:r['best'][name+'-'+acc]['receiptXor'] for r in pub['thresholds'][e]['rows']}
        print(name,det,e,acc,'grid',len(g),'held value %.4f (study %s) shipped %.4f, lost %.4f'%(worth,pub['thresholds'][e]['budget'][name+'-'+acc]['unlimited'][:7],ship,worth-ship))
        print('    held, mine, study:',[(a,v,None if mine.get(a) is None else round(mine[a],4)) for a,v in line], round(time.time()-t0,1),'s',flush=True)
