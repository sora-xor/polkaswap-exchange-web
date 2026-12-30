# Recount of the finished labels behind every published forecast, and of the first round's coverage. Only named files.
import gzip, json, collections, statistics as st
H = 3600000
def rows(p):
    with gzip.open(p, 'rt') as f:
        for l in f: yield json.loads(l)
D = 'docs/reports/smart-lifetime/'
hist = [r for r in rows('docs/reports/smart-regime-odds/replay.ndjson.gz')]
print('label files', len(hist), collections.Counter(len(r.get('labels', [])) for r in hist).most_common(4))
json.dump([r['labels'] for r in hist if 'labels' in r], open(__import__('sys').argv[1], 'w'))
n = exact = days = 0; ages = collections.Counter(); kinds = collections.Counter(); keys = None
for k, r in enumerate(rows(D + 'replay.ndjson.gz')):
    kinds[r['kind']] += 1
    for arm in ('life414', 'life126'):
        for c in r[arm]['trial']['checks']:
            n += 1; e = c['forecast']['latestEnd']
            assert e is None or e <= c['startMs'], 'a label that was not over'
            exact += e == c['startMs']; ages[(c['startMs'] - e) // H if e else None] += 1
print('forecasts', n, 'newest label ended exactly at the start', exact, dict(kinds)); print(sorted(ages.items(), key=str)[:12])
c = [json.loads(l) for l in open(D + 'causality.ndjson')]
one = [r for r in c if 'round' not in r]; two = [r for r in c if r.get('round') == 2]
print(len(one), collections.Counter(r['status'] for r in one), len(two), collections.Counter(r['status'] for r in two))
for k in ('reserves', 'delays', 'haircut'):
    p = [r['compared'] for r in one if r['check'] == k and r['status'] == 'passed']; q = [r['compared'] for r in one if r['check'] == k and r['status'] == 'inconclusive']
    print(k, len(p), min(p), st.median(p), max(p), 'below five', sum(x < 5 for x in p), '| inconclusive', len(q), q and (min(q), max(q)))
p = [r['compared'] for r in one if r['check'] != 'redraw' and r['status'] == 'passed']; print('all', len(p), min(p), st.median(p), max(p), sum(x < 5 for x in p))
print('61 in', [(r['case'], r['check'], r['status']) for r in one if r['compared'] == 61 and r['check'] != 'redraw'])
silent = {(r['case'], r['arm']) for r in one if r['check'] == 'reserves' and r['status'] == 'inconclusive'}
print('same cells', silent == {(r['case'], r['arm']) for r in two}, 'hours', len({(r['start'], r['hour']) for r in two}))
