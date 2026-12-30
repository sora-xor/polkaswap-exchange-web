// @vitest-environment node
/** Synthetic orders only. No study ledgers are loaded. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributePassage, passageAttribution } from '../../../../scripts/bots/smart-passage-attribution';

type Data = Parameters<typeof attributePassage>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** The old Survival cost rule pays a stale sale fee. The new Passage cost rule submits
 * a sale that is still pending. Their labels must remain distinct in both directions.
 */
function ledger(arm: keyof Data) {
  const id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  const t: Trace = {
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
  if (arm !== 'recheck') {
    const fee = toCodec('0.1', 18);
    t.events.push({ at: 0, side: 'buy', action: 'submit', input: toCodec('1', 18), minimum: toCodec('10', 18), fee });
    t.fills.push({
      side: 'buy',
      timestamp: hour,
      quotedAt: 0,
      input: '1',
      output: '10',
      fee: '0.1',
      swapFeeXor: '0.01',
    });
    const at = (arm === 'passageCost' ? 335 : 2) * hour;
    t.events.push({ at, side: 'sell', action: 'submit', input: toCodec('10', 18), minimum: toCodec('1.3', 18), fee });
    if (arm === 'passageCost' || arm === 'survivalCost') {
      t.heldDai = '10';
      if (arm === 'survivalCost')
        t.failed.push({ side: 'sell', timestamp: at + hour, quotedAt: at, fee: '0.1', reason: 'slippage' });
      result = arm === 'survivalCost' ? '-1.2,-0.1,0.21,810,1,0,true,1,false' : '-1.1,-0.1,0.11,710,1,0,true,0,true';
    } else {
      const net = arm === 'passage' ? '0.100000000000000001' : '0.1';
      t.fills.push({
        side: 'sell',
        timestamp: at + hour,
        quotedAt: at,
        input: '10',
        output: arm === 'passage' ? '1.300000000000000001' : '1.3',
        fee: '0.1',
        swapFeeXor: '0.01',
        roundTripNetXor: net,
      });
      result = [net, net, '0.22', 300, 2, 0, false, 0, false].join();
    }
  }
  const csv = [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n');
  return { csv, traces: [t] };
}
const fixture = (): Data => ({
  survivalCost: ledger('survivalCost'),
  screen: ledger('screen'),
  passageTime: ledger('passageTime'),
  passageCost: ledger('passageCost'),
  passage: ledger('passage'),
  recheck: ledger('recheck'),
});

it('retains ten comparisons and a separate Recheck pair with original arms and exact results', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributePassage(data);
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
    assert.equal(row.recheckComparison.candidate, 'passage');
  }
  const row = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  assert.equal(row.recheckComparison.sizing.activated.starts, 1);
  assert.equal(
    row.comparisons.find((p) => p.baseline === 'screen' && p.candidate === 'passage')?.cashDeltaXor,
    '0.000000000000000001'
  );
  assert.equal(row.summary.passageTime.completedCycles, 1);
  assert.equal(row.summary.passage.networkFeesXor, '0.2');
  assert.equal(row.summary.passage.poolFeesXor, '0.02');
});

it('distinguishes pending and paid sales in the cost policies and preserves exposure and omissions', () => {
  const row = attributePassage(fixture()).find((r) => r.scenario === 'delay' && !r.daily)!;
  const a = row.summary.survivalCost,
    b = row.summary.passageCost;
  assert.equal(a.failedSales, 1);
  assert.equal(a.open.failedSaleFeesXor, '0.1');
  assert.equal(a.postFailureHours, 333);
  assert.equal(b.holdingHours, 335);
  assert.equal(b.pendingSales, 1);
  assert.equal(b.settledSaleAttempts, 0);
  const pair = row.comparisons.find((p) => p.baseline === 'survivalCost' && p.candidate === 'passageCost')!;
  assert.equal(pair.saleSubmissions, 0);
  assert.equal(pair.settledSaleAttempts, -1);
  assert.equal(pair.pendingSales, 1);
  assert.equal(pair.sizing.sameSize.feesDeltaXor, '-0.1');
  assert.equal(pair.omitFailedSale.minimum?.cashDeltaXor, '0');
});

it('rejects reversed or mislabeled arms, mismatched controls and tampered archived evidence', () => {
  const d = fixture();
  assert.throws(() => attributePassage({ ...d, passageCost: d.survivalCost }), /Unexpected grant arm/);
  assert.throws(
    () => attributePassage({ ...d, passage: { ...d.passage, traces: d.screen.traces } }),
    /Unexpected trace arm/
  );
  d.recheck.csv = d.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributePassage(d), /Different controls/);
  const paths: string[] = [];
  assert.throws(
    () =>
      passageAttribution('synthetic', (path) => {
        paths.push(path);
        return 'changed';
      }),
    /Changed archived grants/
  );
  assert.deepEqual(paths, [
    'docs/reports/smart-survival/survivalCost/grants.csv',
    'docs/reports/smart-survival/survivalCost/fills.json',
  ]);
});
