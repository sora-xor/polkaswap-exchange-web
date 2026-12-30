// @vitest-environment node
/** Synthetic development grants with a failed sale and an optional unsigned retry. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import {
  attributeRebound,
  deferredSales,
  reboundAttribution,
  reboundFiles,
} from '../../../../scripts/bots/smart-rebound-attribution';

type Data = Parameters<typeof attributeRebound>[0];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Only the two retry modes skip an eligible sale. One retry pays for a close, the other expires. */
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
  if (arm === 'rebound' || arm === 'reboundRetry') {
    t.events.push({ ...sell, at: 4 * hour, action: 'wait' });
    t.events.push({ ...sell, at: (arm === 'rebound' ? 335 : 6) * hour, action: 'submit' });
    if (arm === 'reboundRetry') {
      t.fills.push({
        side: 'sell',
        quotedAt: 6 * hour,
        timestamp: 7 * hour,
        fee: '0.1',
        input: '10',
        output: '1.4',
        swapFeeXor: '0.01',
        roundTripNetXor: '0.1',
      });
      t.heldDai = '0';
      result = '0.1,0.1,0.32,300,2,0,false,1,false';
    } else result = '-1.2,-0.1,0.21,800,1,0,true,1,true';
  }
  return {
    csv: [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n'),
    traces: [t],
  };
}
const fixture = (): Data => ({
  joint: ledger('joint'),
  screen: ledger('screen'),
  reboundEntry: ledger('reboundEntry'),
  reboundRetry: ledger('reboundRetry'),
  rebound: ledger('rebound'),
  recheck: ledger('recheck'),
});

it('preserves all ten pairs and Recheck while distinguishing unsigned, pending and settled retries', () => {
  const data = fixture(),
    before = structuredClone(data);
  const rows = attributeRebound(data);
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
    assert.equal(row.recheckComparison.candidate, 'rebound');
  }
  const row = rows.find((r) => r.scenario === 'delay' && r.daily)!;
  const { joint, rebound, reboundRetry } = row.summary;
  assert.equal(joint.saleWaits, 0);
  assert.equal(rebound.saleWaits, 1);
  assert.equal(rebound.saleSubmissions, 2);
  assert.equal(rebound.settledSaleAttempts, 1);
  assert.equal(rebound.pendingSales, 1);
  assert.equal(rebound.networkFeesXor, '0.2');
  assert.equal(rebound.feesXor, joint.feesXor);
  assert.equal(reboundRetry.postFailureHours, 4);
  assert.equal(reboundRetry.completedCycles, 1);
  assert.equal(reboundRetry.feesXor, '0.32');
  assert.equal(
    row.comparisons.find((p) => p.baseline === 'screen' && p.candidate === 'reboundRetry')?.cashDeltaXor,
    '1.3'
  );
});

it('rejects waits with no qualifying failure, a paid receipt, a different lot, or the wrong mode', () => {
  const t = ledger('rebound').traces[0];
  t.arm = 'reboundEntry';
  assert.throws(() => deferredSales(t), /Invalid wait/);
  t.arm = 'rebound';
  t.events[2].input = toCodec('9', 18);
  assert.throws(() => deferredSales(t), /Invalid deferred lot/);
  t.events[2].input = toCodec('10', 18);
  t.failed[0].quotedAt = t.events[2].at;
  assert.throws(() => deferredSales(t), /Receipt for a wait/);
  t.failed = [];
  assert.throws(() => deferredSales(t), /Missing paid failure/);
});

it('checks the pinned Joint files and fails closed on label mismatches', () => {
  const data = fixture();
  assert.throws(() => attributeRebound({ ...data, rebound: data.joint }), /Unexpected grant arm/);
  assert.throws(
    () => attributeRebound({ ...data, rebound: { ...data.rebound, traces: data.screen.traces } }),
    /Unexpected trace arm/
  );
  assert.throws(() => reboundAttribution('synthetic', () => ''), /Changed Joint grants/);
  assert.deepEqual(
    reboundFiles('synthetic', 'rebound', (path) => path),
    { csv: 'synthetic/rebound/grants.csv', fills: 'synthetic/rebound/fills.json' }
  );
});
