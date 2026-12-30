import os
import gzip,json,collections,math,datetime
S=os.environ['VERIFY']+'/'
tapes={t['startMs']:t for t in json.load(open(S+'data/tapes.json'))}
appr=[s for s,t in tapes.items() if t['approved']]; P=502; E=P+335; FEE=100020612589707326; ONE=10**18
RATE=10**20; SELL=600000000000000018
def sale(b,d,h,f): u,v=b[0]//f,b[1]//f; return d*u//(v+d)*(RATE-SELL)//RATE*(10000-h)//10000
def bk(s,h): return int(tapes[s]['xs'][h]),int(tapes[s]['ts'][h])
day=lambda ms: datetime.datetime.fromtimestamp(ms/1000,datetime.UTC).date().isoformat()
runs={}
def lines(f):
    with gzip.open(f,'rt') as h:
        for l in h: yield json.loads(l)
for r in lines('docs/reports/smart-second-entry/replay.ndjson.gz'):
    if r['kind'] in('primary','normal'): runs.setdefault((r['control']['replay']['carry'],'archived' if r['kind']=='primary' else 'fast'),[]).append((r['control']['replay'],[]))
    runs.setdefault('kinds',collections.Counter())[r['kind']]+=1
for r in lines('docs/reports/smart-lifetime/replay.ndjson.gz'):
    if r['kind']=='primary': runs.setdefault((r['life414']['trial']['replay']['carry'],'life414'),[]).append((r['life414']['trial']['replay'],r['life414']['expired']))
print(runs.pop('kinds'))
T10=2.262157
def lots(tr,s,sch):
    f=2 if sch['depth']==50 else 1; end=bk(s,E); out=[]
    by=collections.defaultdict(list)
    for o in tr: by[o['wallet']].append(o)
    for w,os in by.items():
        os.sort(key=lambda o:o['quotedAt']); i=0
        while i<len(os):
            b=os[i]; i+=1; assert b['side']=='buy'; ss=[]
            while i<len(os) and os[i]['side']=='sell': ss.append(os[i]); i+=1
            held=int(b['output']) if b['status']=='filled' else 0
            gross=(int(b['input'])*1000+993)//994
            net=-FEE*sum(o['status']!='pending' for o in [b]+ss)-(gross if b['status']=='filled' else 0)
            for o in ss:
                if o['status']=='filled': held-=int(o['input']); net+=int(o['output'])
            m=max(0,sale(end,held,50,f)-FEE) if held else 0
            out.append(dict(w=w,net=net,marked=net+m,held=held,buy=b,sales=ss,pend=any(o['status']=='pending' for o in [b]+ss),filled=b['status']=='filled'))
    return out
def score(own,reading):
    rows=[]; info=collections.Counter(); left=[]
    for rep,ex in own:
        sch=rep['schedule']
        for g in rep['outcomes']:
            s=g['startMs']
            if s not in appr: continue
            tr=g['traces']; stop={}
            if reading in('stopped','stopped-filled-only'):
                for e in ex:
                    if e['startMs']==s: stop[e['wallet']]=min(stop.get(e['wallet'],1e18),e['quotedAt'])
                for o in tr:
                    if o['due']-o['quotedAt']>90000: stop[o['wallet']]=min(stop.get(o['wallet'],1e18),o['quotedAt']+1)
                full=lots(tr,s,sch)
                tr=[o for o in tr if o['quotedAt']<stop.get(o['wallet'],1e18)]
            L=lots(tr,s,sch); per=collections.defaultdict(lambda:[0,0,0])
            for l in L:
                per[l['w']][0]+=l['net']; per[l['w']][1]+=l['marked']; per[l['w']][2]+=l['filled']
                if l['held']: left.append((s,sch['name'],l,sch))
            for w in range(len(g['rows'])): rows.append((s,w,*per[w]))
            for o in tr: info['orders']+=1; info['slow']+=o['due']-o['quotedAt']>90000; info['status '+o['status']]+=1
    return rows,info,left
def stat(rows,c):
    d=collections.defaultdict(list)
    for r in rows: d[r[0]].append(r[c]/1e18)
    m=[sum(v)/len(v) for v in d.values()]; mu=sum(m)/len(m); sd=math.sqrt(sum((x-mu)**2 for x in m)/(len(m)-1))
    return '%+.4f [%+.4f,%+.4f]'%(mu,mu-T10*sd/math.sqrt(len(m)),mu+T10*sd/math.sqrt(len(m)))
def daibehind(s,n): 
    a,b=bk(s,P),bk(s,E); return (10*ONE+n)*b[1]*a[0] < 10*ONE*a[1]*b[0]
for carry in(False,True):
    for key,rd in (('archived','archived'),('fast','fast'),('life414','life414'),('life414','stopped')):
        own=runs[(carry,key)]; rows,info,left=score(own,rd); n=len(rows)
        tail=sorted(r[2] for r in rows)[:max(1,math.ceil(n*.05))]
        print('persistent' if carry else 'hourly',rd,'schedules',len(own),{(r['schedule']['users'],r['schedule']['profile'],r['schedule']['depth'],r['schedule']['haircut']) for r,_ in own} if rd=='fast' else '','sessions',n)
        print('   spendable',stat(rows,2),'marked',stat(rows,3),'worst5 %.4f'%(sum(tail)/len(tail)/1e18),'behind XOR %.4f DAI %.4f both %.4f ahead both %.4f'%(sum(r[2]<0 for r in rows)/n,sum(daibehind(r[0],r[3]) for r in rows)/n,sum(r[2]<0 and daibehind(r[0],r[3]) for r in rows)/n,sum(r[2]>0 and not daibehind(r[0],r[2]) for r in rows)/n),'purchases',sum(r[4] for r in rows),'unsold lots',len(left),'worth marked',round(sum(l['marked']-l['net'] for _,_,l,_ in left)/1e18,2),dict(info))
        filled=collections.Counter((s,l['buy']['quotedAt']//3600000) for s,_,l,_ in left)
        if rd in('fast',):
            pts=collections.Counter()
            for rep,_ in own:
                for g in rep['outcomes']:
                    if g['startMs'] in appr:
                        for o in g['traces']:
                            if o['side']=='buy': pts[(g['startMs'],o['quotedAt']//3600000)]+=1
            print('   distinct purchase hours',len(pts),'starts',len({a for a,_ in pts}))
        if rd=='archived':
            f=collections.Counter(); g=0;mk=0;byp=collections.defaultdict(float); samehour=collections.Counter()
            for s,name,l,sch in left:
                fac=2 if sch['depth']==50 else 1; q=bk(s,E-1); got=sale(q,l['held'],sch['haircut'],fac)-FEE
                assert 19*l['held']<=q[1]//fac
                byp['pending' if l['pend'] else 'free']+=got/1e18; byp['mk '+('pending' if l['pend'] else 'free')]+=(got-(l['marked']-l['net']))/1e18
                f['pending' if l['pend'] else 'free']+=1; samehour[(name,s)]+=1
                if l['pend']:
                    o=[x for x in l['sales'] if x['status']=='pending'][-1]; f['pending quote hour '+str((o['quotedAt']-s)//3600000)]+=1
            print('   forced sale',dict(f),{k:round(v,3) for k,v in byp.items()},'schedule-starts',len(samehour),'most wallets together',max(samehour.values()),'wallets sharing',sum(v for v in samehour.values() if v>1))
        if rd=='stopped':
            d=collections.Counter()
            for s,name,l,sch in left:
                last=([l['buy']]+l['sales'])[-1]; slow=last['due']-last['quotedAt']>90000
                d['stopped after a slow purchase' if slow and not l['sales'] else 'stopped otherwise']+=1
            print('   unsold',dict(d))
delays=collections.Counter()
for rep,_ in runs[(False,'archived')]:
    for g in rep['outcomes']:
        for o in g['traces']:
            x=(o['due']-o['quotedAt'])/1000; delays['<=90' if x<=90 else '<=126' if x<=126 else '<=414' if x<=414 else '<3600' if x<3600 else '3600']+=1
print('archived receipts by delay (s)',dict(delays),{(r['schedule']['profile']) for r,_ in runs[(False,'archived')]})
print('staying out behind DAI',sum(daibehind(s,0) for s in appr),'of',len(appr))
