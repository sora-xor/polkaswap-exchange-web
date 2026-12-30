// @vitest-environment node
/** Synthetic overlapping approvals only. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeRebound } from '../../../../scripts/bots/smart-rebound-attribution';
import { reboundImpactRows, reboundImpact } from '../../../../scripts/bots/smart-rebound-impact';

type Data = Parameters<typeof reboundImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Two starts share a Screen retry hour. The third enters two hours after launch only on
 * the addition arms. All three can wait, but the third has no matching Screen inventory.
 */
function ledger(arm: keyof Parameters<typeof attributeRebound>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  for (let phase = 0; phase < 3; phase++) {
    const startMs = phase * 24 * hour;
    const id = [new Date(startMs).toISOString(), 'older', phase, 'delay'];
    rows.push([...id, 'control', 'accepted', flat].join());
    const t: Trace = {
      arm,
      phase,
      startMs,
      panel: 'older',
      scenario: 'delay',
      events: [],
      fills: [],
      failed: [],
      heldDai: '0',
      history: [],
      decisions: [],
    };
    traces.push(t);
    const add = phase === 2 && (arm === 'rebound' || arm === 'reboundEntry');
    const wait = arm === 'rebound' || arm === 'reboundRetry';
    let result = flat;
    if (phase < 2 || add) {
      const fee = toCodec('0.1', 18),
        at = (add ? 50 : 48) * hour;
      const buy = { at, fee, input: toCodec('1', 18), minimum: toCodec('10', 18) };
      t.events.push({ ...buy, side: 'buy', action: 'submit' });
      t.decisions.push({
        ...buy,
        action: 'opening',
        admitted: true,
        ...(add && { rebound: { mode: arm, add: true } }),
      });
      t.fills.push({
        side: 'buy',
        quotedAt: at,
        timestamp: at + hour,
        input: '1',
        output: '10',
        fee: '0.1',
        swapFeeXor: '0.01',
      });
      const sale = { side: 'sell' as const, fee, input: toCodec('10', 18), minimum: toCodec('1.4', 18) };
      t.events.push({ ...sale, action: 'submit', at: 54 * hour });
      t.failed.push({ side: 'sell', quotedAt: 54 * hour, timestamp: 55 * hour, fee: '0.1', reason: 'slippage' });
      if (wait) t.events.push({ ...sale, action: 'wait', at: 60 * hour });
      const retry = wait ? (phase === 2 ? startMs + 335 * hour : 64 * hour) : 60 * hour;
      t.events.push({ ...sale, action: 'submit', at: retry });
      if (wait && phase === 1) {
        t.failed.push({ side: 'sell', quotedAt: retry, timestamp: retry + hour, fee: '0.1', reason: 'slippage' });
        t.heldDai = '10';
        result = '-1.3,-0.2,0.31,700,1,0,true,2,false';
      } else if (wait && phase === 2) {
        t.heldDai = '10';
        result = '-1.2,-0.1,0.21,600,1,0,true,1,true';
      } else {
        t.fills.push({
          side: 'sell',
          quotedAt: retry,
          timestamp: retry + hour,
          input: '10',
          output: '1.4',
          fee: '0.1',
          swapFeeXor: '0.01',
          roundTripNetXor: '0.1',
        });
        result = '0.1,0.1,0.32,300,2,0,false,1,false';
      }
    }
    rows.push([...id, arm, 'accepted', result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const data: Data = {
  screen: ledger('screen'),
  reboundEntry: ledger('reboundEntry'),
  reboundRetry: ledger('reboundRetry'),
  rebound: ledger('rebound'),
};
data.reboundRetry.traces.reverse();
const audit = attributeRebound({ ...data, joint: ledger('joint'), recheck: ledger('recheck') });
const rows = reboundImpactRows(data, audit);
const daily = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'rebound')!;

it('keeps new admissions distinct from delayed retries and omits all starts sharing an altered quote hour', () => {
  assert.equal(rows.length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  assert.equal(daily.total.added, 1);
  assert.equal(daily.activated.added, 1);
  assert.equal(daily.activated.unsold, 1);
  assert.equal(daily.activated.cashDeltaXor, '-1.2');
  assert.equal(daily.displaced.starts, 0);
  assert.equal(daily.sameOpening.starts, 2);
  assert.equal(daily.byHour[1].delta.starts, 2);
  assert.equal(daily.byHour[1].withoutHour.cashDeltaXor, '-1.2');
  assert.equal(daily.omitEither[2].removed, 2);
  const entry = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'reboundEntry')!;
  assert.equal(entry.activated.profitableFlat, 1);
  assert.equal(entry.waits.starts, 0);
});

it('checks the full Screen prefix and separates successful, failed and pending next orders', () => {
  const { waits } = daily;
  assert.equal(waits.starts, 3);
  assert.equal(waits.quotes, 3);
  assert.equal(waits.quoteHours, 1);
  assert.equal(waits.matched, 2);
  assert.equal(waits.screen.filled, 2);
  assert.equal(waits.next.filled, 1);
  assert.equal(waits.next.failed, 1);
  assert.equal(waits.next.pending, 1);
  assert.equal(waits.closed, 1);
  assert.equal(waits.details[0].next?.hours, 4);
  assert.equal(waits.details[0].exit.screen?.hoursToClose, 1);
  assert.equal(waits.details[0].exit.candidate.hoursToClose, 5);
  assert.equal(waits.details[1].exit.candidate.failedSaleFeesXor, '0.1');
  assert.equal(waits.details[2].exit.screen, null);
  assert.equal(waits.details[2].exit.candidate.exposureHours, 324);
  assert.equal(waits.details[2].exit.candidate.feesXor, '0');
  const first = rows.find((r) => r.scenario === 'delay' && !r.daily && r.arm === 'reboundRetry')!;
  assert.equal(first.waits.starts, 1);
  assert.equal(first.activated.starts, 0);
});

it('rejects incorrect admission labels, altered wait counts and malformed reference ledgers', () => {
  const copy = structuredClone(data);
  copy.rebound.traces[2].decisions[0].rebound!.mode = 'joint';
  assert.throws(() => reboundImpactRows(copy, audit), /Wrong Rebound decision/);
  const mismatch = structuredClone(audit);
  mismatch.find((r) => r.scenario === 'delay' && r.daily)!.summary.rebound.saleWaits = 0;
  assert.throws(() => reboundImpactRows(data, mismatch), /Deferred sale count mismatch/);
  assert.throws(() => reboundImpact('synthetic', () => ''), /Changed archived grants/);
});
