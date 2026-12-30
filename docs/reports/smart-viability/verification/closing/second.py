# The 22 second-round cuts, located again from the published replay without the author's code.
import gzip, json, datetime, collections
H = 3600000; D = 'docs/reports/smart-lifetime/'
rows = [json.loads(l) for l in open(D + 'causality.ndjson')]; two = [r for r in rows if r.get('round') == 2]
want = collections.defaultdict(list)
for r in two: want[r['case']].append(r)
ok = moved = 0; hours = set(); one = {}
with gzip.open(D + 'replay.ndjson.gz', 'rt') as f:
    for i, line in enumerate(f):
        if i not in want: continue
        rec = json.loads(line)
        for r in want[i]:
            t = rec[r['arm']]; tr = t['trial']; day = lambda ms: datetime.datetime.fromtimestamp(ms / 1000, datetime.UTC).date().isoformat()
            G = {g['startMs']: [x['quotedAt'] for x in g['traces']] + [e['quotedAt'] for e in t['expired'] if e['startMs'] == g['startMs']] for g in tr['replay']['outcomes']}
            asked = collections.defaultdict(list)
            for k in ('denials', 'checks'):
                for x in tr[k]: asked[x['startMs']].append(x['at'])
            pool = t['expired'] or [dict(x, startMs=g['startMs']) for g in tr['replay']['outcomes'] for x in g['traces']]
            first = pool[len(pool) // 2]['startMs']
            s = next(s for s in G if day(s) == r['start']); cut = s + r['hour'] * H
            alld = G[s] + asked[s]; last = max(G[s]); before = sum(a < cut for a in alld); after = [a for a in alld if a >= cut]
            single = len({a // H for a in G[first] + asked[first]})
            good = last // H * H == cut and before == r['compared'] and len(after) >= 1 and last >= cut
            ok += good; moved += s != first; hours.add((s, r['hour']))
            print(i, r['arm'], r['start'], 'hour', r['hour'], 'before', before, 'after', len(after), 'orders after', sum(a >= cut for a in G[s]), 'moved from ' + day(first) + ', hours with decisions there %d' % single if s != first else '', '' if good else 'MISMATCH')
print('agree', ok, 'of', len(two), 'moved', moved, 'distinct', len(hours))
