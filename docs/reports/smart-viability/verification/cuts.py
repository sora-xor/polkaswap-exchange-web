"""Where the lifetime causality tool cuts: distinct places and what happens after the cut. Reads the archived replays."""
import gzip, json, datetime, collections
H = 3600000; rows = {(r['case'], r['arm']): r for r in map(json.loads, open('docs/reports/smart-lifetime/causality.ndjson')) if r['check'] == 'reserves'}
places, silent, quiet = collections.Counter(), collections.Counter(), 0
with gzip.open('docs/reports/smart-lifetime/replay.ndjson.gz', 'rt') as f:
    for i, line in enumerate(f):
        r = json.loads(line)
        for a in ('life414', 'life126'):
            e, trial = r[a]['expired'], r[a]['trial']; outs = trial['replay']['outcomes']
            pool = e or [dict(t, startMs=g['startMs']) for g in outs for t in g['traces']]
            c = pool[len(pool) // 2]; s = c['startMs']; h = (c['quotedAt'] // H * H - s) // H; cut = s + (h + 1) * H
            at = [t['quotedAt'] for g in outs if g['startMs'] == s for t in g['traces']] + [t['quotedAt'] for t in e if t['startMs'] == s] + [x['at'] for x in trial['denials'] + trial['checks'] if x['startMs'] == s]
            place = (datetime.datetime.fromtimestamp(s / 1000, datetime.UTC).date().isoformat(), h); places[place] += 1
            later = sum(x >= cut for x in at)
            if rows[i, a]['status'] != 'passed': silent[place] += 1; assert later == 0
            elif not later: quiet += 1
print('cuts', sum(places.values()), 'distinct places', len(places), 'in starts', len({p[0] for p in places}))
print('no effect', sum(silent.values()), 'distinct places', len(silent), dict((' '.join(map(str, k)), v) for k, v in silent.items()))
print('passed although nothing is signed or refused after the cut', quiet)
