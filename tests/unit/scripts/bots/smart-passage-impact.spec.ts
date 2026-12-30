// @vitest-environment node
/** Synthetic receipt paths for the first shared sale quote. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributePassage } from '../../../../scripts/bots/smart-passage-attribution';
import { passageExit, passageImpact, passageImpactRows } from '../../../../scripts/bots/smart-passage-impact';

type Data = Parameters<typeof passageImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Screen closes immediately after inclusion. Passage cost retries, partially sells, closes,
 * then opens another position. Passage waits and leaves a pending sale at the exclusive cutoff.
 */
function ledger(arm: keyof Parameters<typeof attributePassage>[0]) {
  const t: Trace = {
    arm,
    history: [],
    phase: 0,
    scenario: 'delay',
    panel: 'older',
    startMs: 0,
    events: [],
    fills: [],
    failed: [],
    heldDai: '0',
  };
  const order = (h: number, side: 'buy' | 'sell', input: string, minimum: string, wait = false) => {
    const at = h * hour;
    t.events.push({
      at,
      side,
      action: wait ? 'wait' : 'submit',
      input: toCodec(input, 18),
      minimum: toCodec(minimum, 18),
      fee: toCodec('0.1', 18),
      ...(side === 'sell' &&
        h === 2 && {
          originalTarget: toCodec('1.2', 18),
          ...(arm.startsWith('passage') && { passage: { mode: arm, wait } }),
        }),
    });
    return { timestamp: at + hour, quotedAt: at, side, fee: '0.1', input, output: minimum, swapFeeXor: '0.01' };
  };
  t.fills.push(order(0, 'buy', '1', '10'));
  const first = order(2, 'sell', '10', '1.3', arm === 'passage' || arm === 'passageCost');
  let result = '0.1,0.1,0.22,310,2,0,false,0,false';
  if (arm === 'passageCost') {
    order(4, 'sell', '10', '1.3');
    t.failed.push({ side: 'sell', quotedAt: 4 * hour, timestamp: 5 * hour, reason: 'slippage', fee: '0.1' });
    t.fills.push({ ...order(8, 'sell', '4', '0.58'), partial: true });
    t.fills.push({ ...order(12, 'sell', '6', '0.92'), roundTripNetXor: '0.1' });
    t.fills.push(order(15, 'buy', '1', '10'));
    t.heldDai = '10';
    result = '-1,0,0.54,610,4,0,true,1,false';
  } else if (arm === 'passage') {
    order(335, 'sell', '10', '1.3');
    t.heldDai = '10';
    result = '-1.1,-0.1,0.11,720,1,0,true,0,true';
  } else t.fills.push({ ...first, roundTripNetXor: '0.1' });
  const id = ['1970-01-01T00:00:00.000Z', 'older', 0, 'delay'];
  const csv = [title, [...id, 'control', 'accepted', flat].join(), [...id, arm, 'accepted', result].join()].join('\n');
  return { csv, traces: [t] };
}
const data: Data = {
  screen: ledger('screen'),
  passageTime: ledger('passageTime'),
  passageCost: ledger('passageCost'),
  passage: ledger('passage'),
};
const audit = attributePassage({ ...data, survivalCost: ledger('survivalCost'), recheck: ledger('recheck') });

it('reuses the paired quote and hour audit without changing raw decisions or counting later positions', () => {
  const before = structuredClone(data);
  const rows = passageImpactRows(data, audit);
  assert.deepEqual(data, before);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  assert.equal(rows.length, 18);
  const row = rows.find((r) => r.arm === 'passageCost' && r.scenario === 'delay' && r.daily)!;
  assert.equal(row.withheld.screen.filled, 1);
  assert.equal(row.withheld.next.failed, 1);
  assert.equal(row.changed[0].next?.hours, 2);
  assert.equal(row.byHour[0].withoutHour.cashDeltaXor, '0');
  assert.equal(row.total.feesDeltaXor, '0.32');
  assert.equal(row.withheld.exits.bothClosed, 1);
  const { screen, candidate } = row.changed[0].exit!;
  assert.equal(screen.hoursToClose, 1);
  assert.equal(screen.feesXor, '0.11');
  assert.equal(candidate.hoursToClose, 11);
  assert.equal(candidate.exposureHours, 11);
  assert.equal(candidate.failedSales, 1);
  assert.equal(candidate.partialSales, 1);
  assert.equal(candidate.networkFeesXor, '0.3');
  assert.equal(candidate.poolFeesXor, '0.02');
  assert.equal(candidate.failedSaleFeesXor, '0.1');
  assert.equal(candidate.feesXor, '0.32');
  assert.equal(candidate.remainingDai, '0');
  assert.equal(row.withheld.exits.candidate.hoursToClose.sum, 11);
  assert.equal(rows.find((r) => r.arm === 'passageTime' && r.scenario === 'delay' && !r.daily)?.unchanged, 1);
});

it('keeps pending sales fee-free and censors exposure at expiry without recording a fictitious close', () => {
  const row = passageImpactRows(data, audit).find((r) => r.arm === 'passage' && r.scenario === 'delay' && !r.daily)!;
  const exit = row.changed[0].exit!.candidate;
  assert.equal(row.withheld.exits.screenOnly, 1);
  assert.equal(row.withheld.exits.candidate.hoursToClose.min, null);
  assert.equal(row.withheld.exits.candidate.unresolvedHours, 334);
  assert.equal(row.changed[0].next?.fate, 'pending');
  assert.equal(exit.exposureHours, 334);
  assert.equal(exit.hoursToClose, null);
  assert.equal(exit.receiptUtc, null);
  assert.equal(exit.remainingDai, '10');
  assert.equal(exit.feesXor, '0');
});

it('keeps zero-hour direct receipts distinct from open exposure and verifies the original lot', () => {
  const t = ledger('screen').traces[0];
  t.fills[1].timestamp = 2 * hour;
  assert.equal(passageExit(t, 2 * hour).hoursToClose, 0);
  t.events[1].input = toCodec('9', 18);
  assert.throws(() => passageExit(t, 2 * hour), /Mismatched whole lot/);
});

it('rejects incorrect Passage modes, mismatched quotes, missing waits and changed attribution', () => {
  const d = structuredClone(data),
    sale = d.passage.traces[0].events[1];
  sale.passage!.mode = 'passageCost';
  assert.throws(() => passageImpactRows(d, audit), /Wrong Passage mode/);
  sale.passage!.mode = 'passage';
  sale.minimum = toCodec('1.29', 18);
  assert.throws(() => passageImpactRows(d, audit), /Divergent quote terms/);
  delete sale.passage;
  assert.throws(() => passageImpactRows(d, audit), /Inconsistent wait/);
  const bad = structuredClone(audit);
  bad.find((r) => r.scenario === 'delay' && r.daily)!.summary.passageCost.feesXor = '0.9';
  assert.throws(() => passageImpactRows(data, bad), /Attribution mismatch/);
  assert.throws(() => passageImpact('synthetic', () => ''), /Changed archived grants/);
});
