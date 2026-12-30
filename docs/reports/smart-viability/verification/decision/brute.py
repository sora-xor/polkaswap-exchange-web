"""Own evaluation of the small random problems: exhaustive policies for the exit, plain recursion for the cycle.
Exact fractions. The study rounds down at each step, so its values may lie a few base units below."""
import os
import json,itertools
from fractions import Fraction as F
from functools import lru_cache
S=os.environ['VERIFY']+'/'
B=json.load(open(S+'data/brute.json')); W=2**40
worst=0; policies=0
for c in B['exits']:
    n=len(c['rows']); H=c['hours']; st=[int(x) for x in c['settled']]; sg=[None if x is None else int(x) for x in c['signed']]; fin=[int(x) for x in c['final']]
    fee=int(c['fee']); e,l,q=F(c['exposure']),F(c['loss']),F(c['lapse']); fl=c['flats'] and [[int(x) for x in r] for r in c['flats']]
    P=[{r['from']+k:F(int(w),W) for k,w in enumerate(r['w'])} for r in c['rows']]
    ch=c.get('charges'); K=(ch if ch is not None else H)
    states=[(h,i,k) for h in range(1,H+1) for i in range(n) for k in range(min(H-h,K)+1) if sg[i] is not None and k<K+(1 if ch is None else 0)]
    if ch is not None: states=[s for s in states if s[2]<ch]
    if len(states)>14: states=states  # enumerated through reachable decisions below
    def idle(h,i): return F(fin[i]) if h==0 else sum(p*idle(h-1,j) for j,p in P[i].items())
    def run(h,i,k,pol):
        if h==0: return F(fin[i])
        nxt=lambda kk:sum(p*run(h-1,j,kk,pol) for j,p in P[i].items())
        if not pol.get((h,i,k)): return nxt(k)
        flat=lambda j:F(fl[h-1][j]) if fl else F(0)
        still=sum(p*flat(j) for j,p in P[i].items())
        stay=(1-l)*(st[i]+still)+l*nxt(k+1)
        mv=sum(p*(((1-l)*(st[j]+flat(j))+l*run(h-1,j,k+1,pol)) if st[j]>=sg[i] else run(h-1,j,k+1,pol)) for j,p in P[i].items())
        inc=(1-e)*stay+e*mv-fee
        free=idle(h,i) if c.get('blocked') else nxt(k)
        return (1-q)*inc+q*free
    for i0 in range(n):
        # decisions reachable from i0 only, to keep the enumeration complete and small
        seen=set(); todo=[(H,i0,0)]
        while todo:
            h,i,k=todo.pop()
            if h==0 or (h,i,k) in seen: continue
            seen.add((h,i,k))
            for j in P[i]: todo+= [(h-1,j,k),(h-1,j,k+1)]
        dec=[s for s in seen if s in set(states)]
        if len(dec)>13: continue
        best=max(run(H,i0,0,dict(zip(dec,bits))) for bits in itertools.product((0,1),repeat=len(dec))) ; policies+=2**len(dec)
        d=best-int(c['value'][i0]); worst=max(worst,abs(d))
        if not -1<=d<=60: print('EXIT differs',float(d),{k:c[k] for k in('hours','exposure','loss','lapse','blocked')},ch,i0)
print('exit problems',len(B['exits']),'policies tried',policies,'largest difference in base units',float(worst))
RATE=10**20; SELL=600000000000000018
def buy(b,q,h): i=q*994//1000; return i*b[1]//(b[0]+i)*(10000-h)//10000
def sell(b,d,h,f): u,v=b[0]//f,b[1]//f; return d*u//(v+d)*(RATE-SELL)//RATE*(10000-h)//10000
worst=0;cnt=0
for c in B['cycles']:
    bk=[(int(b['x']),int(b['t'])) for b in c['books']]; n=len(bk); q=int(c['size']); hc=c['costs']['haircut']; f=2 if c['costs']['depth']==50 else 1
    fee=int(c['fee']); e,l,qq=F(c['exposure']),F(c['loss']),F(c['lapse']); mk=c['unsold']=='marked'; ef=c.get('entryFrom')
    P=[{r['from']+k:F(int(w),W) for k,w in enumerate(r['w'])} for r in c['rows']]
    def fin(d,i): return max(0,sell(bk[i],d,hc,f)-fee) if mk else 0
    @lru_cache(None)
    def dead(h,i,d): return F(fin(d,i)) if h==0 else sum(p*dead(h-1,j,d) for j,p in P[i].items())
    @lru_cache(None)
    def flat(h,i):
        if h==0: return F(0)
        wait=sum(p*flat(h-1,j) for j,p in P[i].items())
        if ef is not None and c['gaps'][i]<ef-1e-12: return wait
        m=buy(bk[i],q,50); own=lambda j:buy(bk[j],q,hc)
        fill=sum(p*hold(h-1,j,own(i)) for j,p in P[i].items())-q
        mv=sum(p*((1-l)*(hold(h-1,j,own(j))-q)+l*flat(h-1,j) if own(j)>=m else flat(h-1,j)) for j,p in P[i].items())
        v=(1-qq)*((1-e)*((1-l)*fill+l*wait)+e*mv-fee)+qq*(0 if c['blocked'] else wait)
        return max(v,wait)
    @lru_cache(None)
    def hold(h,i,d):
        if h==0: return F(fin(d,i))
        wait=sum(p*hold(h-1,j,d) for j,p in P[i].items())
        if 19*d>bk[i][1]//f: return wait
        aft=lambda j:flat(h-1,j) if c['repeat'] else F(0)
        m=sell(bk[i],d,50,f); got=lambda j:sell(bk[j],d,hc,f)
        still=got(i)+sum(p*aft(j) for j,p in P[i].items())
        mv=sum(p*((1-l)*(got(j)+aft(j))+l*hold(h-1,j,d) if got(j)>=m else hold(h-1,j,d)) for j,p in P[i].items())
        v=(1-qq)*((1-e)*((1-l)*still+l*wait)+e*mv-fee)+qq*(dead(h,i,d) if c['blocked'] else wait)
        return max(v,wait)
    for i in range(n):
        d=flat(c['hours'],i)-int(c['flat'][i]); worst=max(worst,abs(d)); cnt+=1
        if not -5<=d<=200: print('CYCLE differs',float(d),{k:c.get(k) for k in('hours','exposure','loss','lapse','blocked','repeat','unsold','entryFrom','costs')},'n',n,'i',i,float(flat(c['hours'],i))/1e18,int(c['flat'][i])/1e18)
print('cycle problems',len(B['cycles']),'values',cnt,'largest difference in base units',float(worst), 'with a purchase',sum(int(x)>0 for c in B['cycles'] for x in c['flat']))
for w in B['walks']: print(w)
for g in B['goal']: print(g['name'],round(g['exposure'],4),'chance',round(g['chance'],4),'states that wait at a covering offer:',[(w['h'],w['k'],str(w['waits'])+'/'+str(w['covering'])) for w in g['waits']][:12])
