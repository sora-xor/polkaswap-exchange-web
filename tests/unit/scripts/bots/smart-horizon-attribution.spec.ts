// @vitest-environment node
/** Synthetic receipts only. The prior Rebound policy can wait, while Horizon cannot. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeHorizon, horizonAttribution, horizonFiles } from '../../../../scripts/bots/smart-horizon-attribution';

type Data = Parameters<typeof attributeHorizon>[0];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Rebound skips a retry and ends open. Two Horizon arms settle the sale. */
function ledger(arm: keyof Data) {
  const id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  const t: Data['screen']['traces'][number] = {
    arm,
    phase: 0,
    scenario: 'delay',
    panel: 'older',
    startMs: 0,
    events: [],
    fills: [],
    failed: [],
    heldDai: '10',
  };
  const fee = toCodec('0.1', 18);
  t.events.push({ at: 0, action: 'submit', side: 'buy', fee, input: toCodec('1', 18), minimum: toCodec('10', 18) });
  t.fills.push({ side: 'buy', quotedAt: 0, timestamp: hour, fee: '0.1', input: '1', output: '10', swapFeeXor: '0.01' });
  const sell = { side: 'sell' as const, fee, input: toCodec('10', 18), minimum: toCodec('1.4', 18) };
  t.events.push({ ...sell, at: 2 * hour, action: 'submit' });
  t.failed.push({ side: 'sell', quotedAt: 2 * hour, timestamp: 3 * hour, fee: '0.1', reason: 'slippage' });
  let result = '-1.2,-0.1,0.21,800,1,0,true,1,false';
  if (arm === 'rebound') t.events.push({ ...sell, at: 4 * hour, action: 'wait' });
  if (arm === 'horizon' || arm === 'horizonExit') {
    t.events.push({ ...sell, at: 4 * hour, action: 'submit' });
    t.fills.push({
      side: 'sell',
      quotedAt: 4 * hour,
      timestamp: 5 * hour,
      fee: '0.1',
      input: '10',
      output: '1.4',
      swapFeeXor: '0.01',
      roundTripNetXor: '0.1',
    });
    t.heldDai = '0';
    result = '0.1,0.1,0.32,300,2,0,false,1,false';
  }
  return {
    csv: [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n'),
    traces: [t],
  };
}
const fixture = (): Data => ({
  rebound: ledger('rebound'),
  screen: ledger('screen'),
  horizonEntry: ledger('horizonEntry'),
  horizonExit: ledger('horizonExit'),
  horizon: ledger('horizon'),
  recheck: ledger('recheck'),
});

it('keeps Rebound as an independent reference in all ten pairs, plus Recheck', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributeHorizon(data);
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
    assert.equal(row.recheckComparison.candidate, 'horizon');
  }
  const row = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  const { rebound, horizon } = row.summary;
  assert.equal(rebound.saleWaits, 1);
  assert.equal(rebound.saleSubmissions, 1);
  assert.equal(horizon.saleWaits, 0);
  assert.equal(horizon.settledSaleAttempts, 2);
  assert.equal(horizon.postFailureHours, 2);
  assert.equal(horizon.feesXor, '0.32');
  assert.equal(horizon.completedCycles, 1);
  const pair = row.comparisons.find((p) => p.baseline === 'rebound' && p.candidate === 'horizon')!;
  assert.equal(pair.cashDeltaXor, '1.3');
  assert.equal(pair.saleWaits, -1);
});

it('rejects mislabeled treatments, Horizon waits and changed prior evidence', () => {
  const data = fixture();
  assert.throws(() => attributeHorizon({ ...data, horizon: data.rebound }), /Unexpected grant arm/);
  assert.throws(
    () => attributeHorizon({ ...data, horizon: { ...data.horizon, traces: data.screen.traces } }),
    /Unexpected trace arm/
  );
  data.horizonEntry.traces[0].events.push(data.rebound.traces[0].events[2]);
  assert.throws(() => attributeHorizon(data), /Invalid wait/);
  assert.throws(() => horizonAttribution('synthetic', () => ''), /Changed Rebound grants/);
  assert.deepEqual(
    horizonFiles('synthetic', 'horizon', (path) => path),
    { csv: 'synthetic/horizon/grants.csv', fills: 'synthetic/horizon/fills.json' }
  );
});
