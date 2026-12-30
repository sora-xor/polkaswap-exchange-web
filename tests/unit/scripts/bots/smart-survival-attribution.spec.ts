// @vitest-environment node
/** Synthetic signed orders and receipts only. No sizing decisions or price histories. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSurvival, survivalAttribution } from '../../../../scripts/bots/smart-survival-attribution';

type Data = Parameters<typeof attributeSurvival>[0];
type Trace = Data['survival']['traces'][number];
const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** One completed cycle, one unresolved purchase, one idle start and one refusal.
 * Screen pays a failed sale on both purchases. Survival waits through the same quotes.
 */
function ledger(arm: keyof Data) {
  const rows = [title],
    traces: Trace[] = [];
  for (let phase = 0; phase < 4; phase++) {
    const startMs = phase * 24 * hour;
    const id = [new Date(startMs).toISOString(), 'older', phase, 'delay'];
    const review = phase === 3 ? 'rejected' : 'accepted';
    rows.push([...id, 'control', review, flat].join());
    const t: Trace = {
      startMs,
      arm,
      phase,
      scenario: 'delay',
      panel: 'older',
      events: [],
      failed: [],
      fills: [],
      heldDai: '0',
    };
    let result = flat;
    if (phase < 2) {
      const stale = arm === 'screen' || (arm === 'survivalRate' && phase === 0);
      const pending = arm === 'survivalCost' && phase === 1;
      const bigger = arm === 'recheck' && phase === 0;
      const input = bigger ? '1.000000000000000001' : '1';
      const at = startMs + (arm === 'qualified' ? hour : 0);
      const fee = toCodec('0.1', 18);
      t.events.push({ at, action: 'submit', side: 'buy', input: toCodec(input, 18), minimum: toCodec('10', 18), fee });
      t.fills.push({
        timestamp: at + hour,
        quotedAt: at,
        side: 'buy',
        fee: '0.1',
        input,
        output: '10',
        swapFeeXor: '0.01',
      });
      const sale = { side: 'sell' as const, input: toCodec('10', 18), minimum: toCodec('1.25', 18), fee };
      t.events.push({ ...sale, action: stale ? 'submit' : 'wait', at: startMs + 2 * hour });
      if (stale)
        t.failed.push({
          side: 'sell',
          fee: '0.1',
          quotedAt: startMs + 2 * hour,
          timestamp: startMs + 3 * hour,
          reason: 'slippage',
        });
      if (phase === 0) {
        const net = stale ? '-0.05' : bigger ? '0.049999999999999999' : '0.05';
        t.events.push({ ...sale, action: 'submit', at: startMs + 5 * hour });
        t.fills.push({
          side: 'sell',
          quotedAt: startMs + 5 * hour,
          timestamp: startMs + 6 * hour,
          fee: '0.1',
          input: '10',
          output: '1.25',
          swapFeeXor: '0.01',
          roundTripNetXor: net,
        });
        result = [net, net, stale ? '0.32' : '0.22', 310, 2, Number(stale), false, Number(stale), false].join();
      } else {
        t.heldDai = '10';
        if (pending) t.events.push({ ...sale, action: 'submit', at: startMs + 335 * hour });
        result = [
          stale ? '-1.2' : '-1.1',
          '-0.1',
          stale ? '0.21' : '0.11',
          601,
          1,
          0,
          true,
          Number(stale),
          pending,
        ].join();
      }
    }
    if (phase !== 3) traces.push(t);
    rows.push([...id, arm, review, result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const fixture = (): Data => ({
  qualified: ledger('qualified'),
  screen: ledger('screen'),
  survivalRate: ledger('survivalRate'),
  survivalCost: ledger('survivalCost'),
  survival: ledger('survival'),
  recheck: ledger('recheck'),
});
const daily = () => attributeSurvival(fixture()).find((r) => r.scenario === 'delay' && r.daily)!;

it('keeps the five study arms, all ten pairs and a separate matched Recheck comparison', () => {
  const data = fixture();
  data.survival.traces.reverse();
  const before = structuredClone(data);
  const rows = attributeSurvival(data);
  assert.deepEqual(data, before);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  assert.equal(rows.length, 6);
  const arms = Object.keys(data).filter((k) => k !== 'recheck');
  for (const row of rows) {
    assert.deepEqual(Object.keys(row.summary), Object.keys(data));
    assert.deepEqual(
      row.comparisons.map((r) => [r.baseline, r.candidate]),
      arms.flatMap((b, i) => arms.slice(0, i).map((a) => [a, b]))
    );
    assert.equal(row.recheckComparison.baseline, 'recheck');
    assert.equal(row.recheckComparison.candidate, 'survival');
  }
  const [first, all] = rows.filter((r) => r.scenario === 'delay');
  assert.equal(first.scheduled, 1);
  assert.equal(first.summary.screen.losingCycles, 1);
  assert.equal(all.scheduled, 4);
  assert.equal(all.accepted, 3);
  assert.equal(all.summary.survival.idle, 1);
  assert.equal(all.recheckComparison.sizing.smaller.firstFillDeltaXor, '-0.000000000000000001');
  assert.equal(all.recheckComparison.cashDeltaXor, '0.000000000000000001');
  assert.equal(
    all.comparisons.find((p) => p.baseline === 'qualified' && p.candidate === 'survival')!.sizing.retimed.starts,
    2
  );
});

it('counts fewer paid sales at unchanged bid time and size, retaining both open and closed cash effects', () => {
  const { summary, comparisons } = daily();
  const change = comparisons.find((p) => p.baseline === 'screen' && p.candidate === 'survival')!;
  assert.equal(change.sizing.sameSize.starts, 2);
  assert.equal(change.sizing.bothIdle, 1);
  assert.equal(change.sizing.resized.starts, 0);
  assert.equal(change.sizing.retimed.starts, 0);
  assert.equal(change.sizing.sameSize.feesDeltaXor, '-0.2');
  assert.equal(change.sizing.sameSize.failures, -2);
  assert.equal(change.sizing.sameSize.firstFillDeltaXor, '0');
  assert.equal(change.settledSaleAttempts, -2);
  assert.equal(change.saleSubmissions, -2);
  assert.equal(change.failedSales, -2);
  assert.equal(change.closedDeltaXor, '0.1');
  assert.equal(change.openDeltaXor, '0.1');
  assert.equal(change.cashDeltaXor, '0.2');
  assert.equal(change.omitFailedSale.hours, 2);
  assert.equal(change.omitFailedSale.minimum?.cashDeltaXor, '0.1');
  assert.equal(summary.screen.closed.failedSaleFeesXor, '0.1');
  assert.equal(summary.screen.open.failedSaleFeesXor, '0.1');
  assert.equal(summary.screen.feesXor, '0.53');
  assert.equal(summary.survival.feesXor, '0.33');
  assert.equal(summary.survival.losingCycles, 0);
  assert.equal(summary.survival.completedCycles, 1);
  assert.equal(summary.survival.open.residualDai, '10');
  assert.equal(summary.survival.worstDrawdownBps, 601);
  assert.equal(summary.screen.holdingHours, 340);
  assert.equal(summary.survival.holdingHours, 340);
  assert.equal(summary.screen.postFailureHours, 336);
  assert.equal(summary.survival.postFailureHours, 0);
});

it('keeps a pending submission out of paid attempts and distinguishes a failed sale from a wait', () => {
  const { summary, comparisons } = daily();
  const { survivalCost, survivalRate } = summary;
  assert.equal(survivalCost.saleSubmissions, 2);
  assert.equal(survivalCost.pendingSales, 1);
  assert.equal(survivalCost.settledSaleAttempts, 1);
  assert.equal(survivalCost.feesXor, summary.survival.feesXor);
  assert.equal(survivalRate.saleSubmissions, 2);
  assert.equal(survivalRate.settledSaleAttempts, 2);
  assert.equal(survivalRate.failedSales, 1);
  const pair = comparisons.find((p) => p.baseline === 'survivalRate' && p.candidate === 'survivalCost')!;
  assert.equal(pair.pendingSales, 1);
  assert.equal(pair.saleSubmissions, 0);
  assert.equal(pair.settledSaleAttempts, -1);
});

it('rejects mislabeled arms, inconsistent references and unmatched receipts', () => {
  const data = fixture();
  assert.throws(() => attributeSurvival({ ...data, survival: data.qualified }), /Unexpected grant arm/);
  data.survival.traces[0].arm = 'qualified';
  assert.throws(() => attributeSurvival(data), /Unexpected trace arm/);
  const changed = fixture();
  changed.recheck.csv = changed.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeSurvival(changed), /Different controls/);
  const broken = fixture();
  broken.screen.traces[0].events[1].action = 'wait';
  assert.throws(() => attributeSurvival(broken), /Unmatched submission/);
});

it('checks the pinned Qualified archive before reading the new ledgers', () => {
  const paths: string[] = [];
  assert.throws(
    () =>
      survivalAttribution('synthetic', (path) => {
        paths.push(path);
        return 'changed';
      }),
    /Changed archived grants/
  );
  assert.deepEqual(paths, [
    'docs/reports/smart-qualified/qualified/grants.csv',
    'docs/reports/smart-qualified/qualified/fills.json',
  ]);
});
