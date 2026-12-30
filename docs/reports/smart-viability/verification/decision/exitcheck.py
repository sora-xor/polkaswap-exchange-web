import os
import json,collections,datetime
S=os.environ['VERIFY']+'/'
R=json.load(open(S+'data/exitcheck.json'))
day=lambda ms: datetime.datetime.fromtimestamp(ms/1000,datetime.UTC).date().isoformat()
for e in('floor','limit'):
    sold=[r for r in R if 'out' in r[e]]
    dev=[(float(r[e]['out'])-r[e]['edgeReceipt']) for r in sold if r[e]['edgeReceipt'] is not None]
    print(e,'sold',len(sold),'below the model minimum by >0.02:',sum(d<-.02 for d in dev),'>0.1:',sum(d<-.1 for d in dev),'above by >0.02 at sale',sum(d>.02 for d in dev), 'min dev',round(min(dev),3),'median',round(sorted(dev)[len(dev)//2],3))
    be=[float(r[e]['out'])<int(r['gross'])/1e18+0.200041 for r in sold]
    print('   sold below its own break-even',sum(be),'of',len(be))
    early=[r for r in sold if r[e]['receiptReachesEdgeAfter'] is not None and r[e]['receiptReachesEdgeAfter']<r[e]['sellHour']]
    never=[r for r in sold if r[e]['receiptReachesEdgeAfter'] is None]
    later=[r for r in sold if r[e]['receiptReachesEdgeAfter'] is not None and r[e]['receiptReachesEdgeAfter']>r[e]['sellHour']]
    same=[r for r in sold if r[e]['receiptReachesEdgeAfter']==r[e]['sellHour']]
    print('   same hour as the receipt threshold',len(same),'threshold met earlier but not sold',len(early),'threshold met only later',len(later),'threshold never met',len(never))
    h=sorted(r[e]['sellHour'] for r in sold); print('   hours to sale median',h[len(h)//2],'mean',sum(h)/len(h))
    by=collections.defaultdict(list)
    for r in sold: by[day(r['startMs'])].append((r[e]['sellHour'],r[e]['receiptReachesEdgeAfter'],round(float(r[e]['out']),3),round(r[e]['edgeReceipt'],3)))
    for k,v in by.items(): print('    ',k,v[:6],len(v))
for age in ('6','12','18','24','48','72','96'):
    v=[r['hurdles'][age] for r in R if age in r['hurdles']]
    d=[ (float(x['withSignals'])-float(x['plain'])) if x['withSignals'] else None for x in v]
    c=collections.Counter(None if x is None else round(x,2) for x in d)
    print(age,len(v),'plain != real',sum(x is None or abs(x)>1e-6 for x in d),dict(c))
