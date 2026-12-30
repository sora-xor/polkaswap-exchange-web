import os
import sys,json,math,statistics
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from dp import *
S=os.environ['VERIFY']+'/'
pub=json.load(open('docs/reports/smart-control/summary.json')); inp=pub['inputs']
tapes={t['startMs']:t for t in json.load(open(S+'data/tapes.json'))}; P=502
def cycle(m,level,q,hours,expo,fee=FEE,det=2,f=2,anchor=0.,marked=False):
    sd,hl,u=m; g,rows=chain(sd,hl,u,hours,anchor,det,4.5); n=len(g); bk=[book(*level,x) for x in g]
    d=[buy(b,q) for b in bk]; first=next(i for i,x in enumerate(g) if x>=-1e-12); lo=max(0,first-1)
    rec=[[sell(b,d[k],.995,f) for b in bk] for k in range(n)]; ok=[[fits(b,d[k],f) for b in bk] for k in range(n)]
    hold=[[max(0,r-fee) if marked else 0. for r in rec[k]] for k in range(n)]; flat=[0.]*n; edges={}
    for h in range(1,hours+1):
        nf=[0.]*n; gain=[None]*n; wf=[ev(r,flat) for r in rows]
        for i in range(n):
            nf[i]=wf[i]
            if i<first: continue
            a,w=rows[i]; same=ev(rows[i],hold[i])-q
            mv=sum(p*(hold[j][j]-q if d[j]>=d[i]-1e-15 else flat[j]) for p,j in zip(w,range(a,a+len(w)))) if expo else 0
            v=(1-expo)*same+expo*mv-fee; gain[i]=v-wf[i]
            if v>wf[i]: nf[i]=v
        for k in range(lo,n):
            H=hold[k]; R=rec[k]; out=[0.]*n
            for i in range(n):
                a,w=rows[i]; wait=ev(rows[i],H)
                if ok[k][i]:
                    mv=sum(p*(R[j]+flat[j] if R[j]>=R[i]-1e-15 else H[j]) for p,j in zip(w,range(a,a+len(w)))) if expo else 0
                    s=(1-expo)*(R[i]+wf[i])+expo*mv-fee
                    if s>wait: wait=s
                out[i]=wait
            hold[k]=out
        flat=nf
        e=next((i for i in range(n) if gain[i] is not None and gain[i]>0),None)
        if e is None: edges[h]=None
        else:
            b=gain[e-1] if e else None; edges[h]=g[e] if b is None else g[e]-(g[e]-g[e-1])*gain[e]/(gain[e]-b)
    c=min(range(n),key=lambda i:abs(g[i])); return edges,flat[c],n
q=1.090092756653682967
for name in('fitted','short'):
    E=[]
    for s,i in inp.items():
        t=tapes[int(s)]; z=[math.log(int(b)/int(a)) for a,b in zip(t['xs'],t['ts'])]; ref=sum(z[P-168:P])/168
        lev=book(int(t['xs'][P])/1e18,int(t['ts'][P])/1e18,ref-z[P])
        e,v,n=cycle((i['sd24'],i['fitted'] if name=='fitted' else 15.6,i['update']),lev,q,335,414/3600); E.append(e)
    st={r['hoursLeft']:r for r in pub['band']['rules'][name+'-zero']['edges']}
    for h in(330,168,48,24):
        v=sorted(x[h] for x in E if x[h] is not None); med=v[(len(v)-1)//2]
        print(name,h,'mine %.3f in %d starts'%(math.exp(med)-1,len(v)),'study %.3f in %d'%(st[h]['medianRise'],st[h]['startsWithEntry']),flush=True)
T=pub['thresholds']['limit']['typical']; lv=(float(T['book']['x']),float(T['book']['t'])); m=(T['moves']['sd24'],T['fitted'],T['moves']['update'])
sens={(r['setting'],r['model']):float(r['zero']['sessionXor']) for r in pub['sensitivity']}
x=414/3600
for lab,a in (('base',(m,lv,q,335,x)),('fee × 0',(m,lv,q,335,x,0.)),('fee × 0.25',(m,lv,q,335,x,FEE/4)),('depth × 2',(m,(lv[0]*2,lv[1]*2),q,335,x)),('depth × 0.5',(m,(lv[0]/2,lv[1]/2),q,335,x)),('depth × 1000000',(m,(lv[0]*1e6,lv[1]*1e6),q,335,x)),('half-life 2 h',((m[0],2.,m[2]),lv,q,335,x)),('half-life 60 h',((m[0],60.,m[2]),lv,q,335,x)),('exposure 1',(m,lv,q,335,1.)),('exposure 0',(m,lv,q,335,0.))):
    k=[v for (s,mm),v in sens.items() if s==lab and mm=='fitted']
    try: r=cycle(*a); print(lab,'mine %.4f'%r[1],'study',k,'grid',r[2],flush=True)
    except AssertionError as e: print(lab,'fails',e)
print([s for s,mm in sens if mm=='fitted'])
