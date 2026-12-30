import os
import json,math,datetime
from fractions import Fraction as Fr
S=os.environ['VERIFY']+'/'
L=json.load(open(S+'data/lives.json'))
day=lambda ms: datetime.datetime.fromtimestamp(ms/1000,datetime.UTC).date().isoformat()
T={3:4.302653,4:3.182446,5:2.776445,6:2.570582,7:2.446912,8:2.364624,9:2.306004,10:2.262157}
def val(r,k): return sum(l['p']*int(l[k]) for l in r['lives'])/1e18
def starts(rows,k):
    d={}
    for r in rows: d.setdefault(r['startMs'],[]).append(val(r,k))
    return {s:sum(v)/len(v) for s,v in d.items()}, {s:len(v) for s,v in d.items()}
def ci(m):
    n=len(m); mu=sum(m)/n; sd=math.sqrt(sum((x-mu)**2 for x in m)/(n-1)); h=T[n]*sd/math.sqrt(n); return mu,mu-h,mu+h
out={}
for e in ('floor','minute','limit','ceiling'):
    for k in ('net','marked'):
        rs,rh=L['signed-'+e],L['hours-'+e]
        W=sum(l['p'] for r in rs for l in r['lives'] if int(l[k])>0); G=sum(l['p']*int(l[k]) for r in rs for l in r['lives'] if int(l[k])>0)/1e18/W
        Q=sum(l['p'] for r in rs for l in r['lives'] if int(l[k])<=0); Lo=-sum(l['p']*int(l[k]) for r in rs for l in r['lives'] if int(l[k])<=0)/1e18/Q
        ms,n=starts(rs,k); mh,_=starts(rh,k)
        v=ci(list(ms.values())); h10=sum(mh.values())/len(mh); h8=sum(mh[s] for s in ms)/len(ms)
        r10=-h10/(v[0]-h10) if v[0]>0 else None; r8=-h8/(v[0]-h8) if v[0]>0 else None
        print(e,k,'p %.4f g %.4f L %.4f need %.4f'%(W/(W+Q),G,Lo,Lo/(G+Lo)),'value %+.4f [%+.4f,%+.4f]'%v,'hours %.4f same8 %.4f'%(h10,h8),'r',r10 and round(r10,3),r8 and round(r8,3))
        if e=='minute':
            for s in ms:
                m=[x for t,x in ms.items() if t!=s]; c=ci(m)
                hh=[x for t,x in mh.items() if t!=s]; a=sum(hh)/len(hh)
                print('   without',day(s),'lots',n[s],'mean %+.4f'%ms[s],'-> %+.4f [%+.4f,%+.4f]'%c,'r %.3f'%(-a/(c[0]-a)))
            # jackknife / bootstrap for r over ten starts, signed mean over those that have signed lots
            import random
            random.seed(1); S10=list(mh); bs=[];none=0
            for _ in range(20000):
                pick=[random.choice(S10) for _ in S10]
                sg=[ms[s] for s in pick if s in ms]; a=sum(mh[s] for s in pick)/10
                if not sg: continue
                v1=sum(sg)/len(sg)
                if v1<=0: bs.append(9.0); none+=1
                else: bs.append(-a/(v1-a) if a<0 else 0)
            bs.sort(); print('   bootstrap r 2.5%%/50%%/97.5%%: %.3f %.3f %.3f, share with no solution %.3f'%(bs[500],bs[10000],bs[19499],none/20000))
