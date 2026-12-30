// @vitest-environment node
/** Synthetic fee-only, pending and idle grants exercise every label without reading scored files. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSurge, surgeAttribution, surgeFiles } from '../../../../scripts/bots/smart-surge-attribution';

type Data = Parameters<typeof attributeSurge>[0];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Deliberately make the archived Horizon and Surge outcomes different. */
function ledger(arm: keyof Data) {
  const id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  const t: Data['horizon']['traces'][number] = {
    arm,
    phase: 0,
    scenario: 'delay',
    panel: 'older',
    startMs: 0,
    events: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
  let result = flat;
  if (arm === 'horizon' || arm === 'surgeRisk' || arm === 'recheck') {
    const at = (arm === 'surgeRisk' ? 335 : 24) * hour;
    t.events.push({
      at,
      side: 'buy',
      action: 'submit',
      input: toCodec('1', 18),
      minimum: toCodec('10', 18),
      fee: toCodec('0.1', 18),
    });
    if (arm !== 'surgeRisk')
      t.failed.push({ side: 'buy', timestamp: at + hour, quotedAt: at, fee: '0.1', reason: 'slippage' });
    result = arm === 'surgeRisk' ? '0,0,0,0,0,0,false,0,true' : '-0.1,-0.1,0.1,100,0,0,false,1,false';
  }
  return {
    csv: [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n'),
    traces: [t],
  };
}
const fixture = (): Data => ({
  horizon: ledger('horizon'),
  screen: ledger('screen'),
  surgeEntry: ledger('surgeEntry'),
  surgeRisk: ledger('surgeRisk'),
  surge: ledger('surge'),
  recheck: ledger('recheck'),
});

it('preserves Horizon and Surge identities for all ten pairs and the additional Recheck comparison', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributeSurge(data);
  assert.deepEqual(data, before);
  assert.equal(rows.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const names = Object.keys(data).filter((k) => k !== 'recheck');
  for (const row of rows) {
    assert.deepEqual(Object.keys(row.summary), Object.keys(data));
    assert.deepEqual(
      row.comparisons.map((r) => [r.baseline, r.candidate]),
      names.flatMap((b, i) => names.slice(0, i).map((a) => [a, b]))
    );
    assert.equal(row.recheckComparison.baseline, 'recheck');
    assert.equal(row.recheckComparison.candidate, 'surge');
  }
  const row = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(row.recheckComparison.cashDeltaXor, '0.1');
  assert.equal(
    row.comparisons.find((p) => p.baseline === 'horizon' && p.candidate === 'surge')?.sizing.newlyIdle.starts,
    1
  );
  assert.equal(row.summary.horizon.networkFeesXor, '0.1');
  assert.equal(row.summary.surge.networkFeesXor, '0');
  assert.equal(row.summary.surgeRisk.pending, 1);
  assert.equal(row.summary.surgeEntry.idle, 1);
  assert.equal(row.summary.surge.saleWaits, 0);
  assert.equal(row.recheckComparison.saleWaits, 0);
});

it('rejects mislabeled or altered evidence and reads only the requested scored ledgers', () => {
  const d = fixture();
  assert.throws(() => attributeSurge({ ...d, surge: d.horizon }), /Unexpected grant arm/);
  assert.throws(() => attributeSurge({ ...d, surge: { ...d.surge, traces: d.screen.traces } }), /Unexpected trace arm/);
  d.recheck.csv = d.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeSurge(d), /Different controls/);
  assert.throws(() => surgeAttribution('synthetic', () => ''), /Changed Horizon grants/);
  assert.deepEqual(
    surgeFiles('synthetic', 'surge', (path) => path),
    { csv: 'synthetic/surge/grants.csv', fills: 'synthetic/surge/fills.json' }
  );
});

it('rejects voluntary sale skips even when the zero-receipt totals would still balance', () => {
  const data = fixture();
  data.surge.traces[0].events.push({ at: hour, side: 'sell', action: 'wait', input: '1', minimum: '1', fee: '1' });
  assert.throws(() => attributeSurge(data), /Unexpected deferred submission/);
});
