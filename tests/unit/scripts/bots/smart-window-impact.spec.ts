// @vitest-environment node
/** Overlapping starts and realistic failed/replacement purchase accounting, all synthetic. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeWindow } from '../../../../scripts/bots/smart-window-attribution';
import { windowImpactRows, windowImpact } from '../../../../scripts/bots/smart-window-impact';

type Data = Parameters<typeof windowImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Four activations, one displaced later bid, one newly idle, one unchanged active, one idle.
 * The second activated bid pays only fees. The third succeeds on a replacement purchase.
 */
function ledger(arm: keyof Parameters<typeof attributeWindow>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  const changed = arm === 'window' || arm === 'windowEntry';
  for (let phase = 0; phase < 8; phase++) {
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
      history: changed && phase === 5 ? [{ headAt: hour }] : [],
      decisions: [],
    };
    traces.push(t);
    let result = flat;
    const added = changed && phase <= 4;
    if (added || phase === 4 || (!changed && phase === 5) || phase === 6) {
      const first = (phase === 6 ? 225 : added && phase !== 3 ? 200 : 220) * hour;
      const fee = toCodec('0.1', 18);
      const buy = {
        side: 'buy' as const,
        action: 'submit' as const,
        input: toCodec('1', 18),
        minimum: toCodec('10', 18),
        fee,
      };
      t.events.push({ ...buy, at: first });
      t.decisions.push({
        ...buy,
        at: first,
        action: 'opening',
        admitted: true,
        ...(added && { window: { mode: arm, add: true } }),
      });
      const failed = [1, 2, 5].includes(phase);
      if (failed) {
        t.failed.push({ side: 'buy', quotedAt: first, timestamp: first + hour, fee: '0.1', reason: 'slippage' });
        result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
      }
      if (!failed || phase === 2) {
        const at = first + (failed ? 2 * hour : 0);
        if (failed) t.events.push({ ...buy, at });
        t.fills.push({
          side: 'buy',
          quotedAt: at,
          timestamp: at + hour,
          input: '1',
          output: '10',
          fee: '0.1',
          swapFeeXor: '0.01',
        });
        if (phase === 3) {
          result = '-1.1,-0.1,0.11,790,1,0,true,0,false';
          t.heldDai = '10';
        } else {
          const sell = at + 4 * hour;
          const output = failed ? '1.4' : '1.3';
          t.events.push({
            side: 'sell',
            at: sell,
            input: buy.minimum,
            minimum: toCodec(output, 18),
            fee,
            action: 'submit',
          });
          t.fills.push({
            side: 'sell',
            quotedAt: sell,
            timestamp: sell + hour,
            input: '10',
            output,
            fee: '0.1',
            swapFeeXor: '0.01',
            roundTripNetXor: '0.1',
          });
          result = ['0.1', '0.1', failed ? '0.32' : '0.22', 310, 2, 0, false, Number(failed), false].join();
        }
      }
    }
    rows.push([...id, arm, 'accepted', result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const data: Data = {
  screen: ledger('screen'),
  windowEntry: ledger('windowEntry'),
  windowExit: ledger('windowExit'),
  window: ledger('window'),
};
data.windowEntry.traces.reverse();
const audit = attributeWindow({ ...data, passage: ledger('passage'), recheck: ledger('recheck') });
const rows = windowImpactRows(data, audit);
const daily = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'window')!;

it('separates failed first bids, paid failures, replacement fills, closed starts and residual inventory', () => {
  assert.equal(rows.length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const a = daily.activated;
  assert.equal(a.starts, 4);
  assert.equal(a.added, 4);
  assert.equal(a.firstFilled, 2);
  assert.equal(a.failedFirst, 2);
  assert.equal(a.feeOnly, 1);
  assert.equal(a.failedThenFilled, 1);
  assert.equal(a.filledStarts, 3);
  assert.equal(a.completedStarts, 2);
  assert.equal(a.closedFlat, 2);
  assert.equal(a.profitableFlat, 2);
  assert.equal(a.unsold, 1);
  assert.equal(a.cashDeltaXor, '-1');
  assert.equal(a.feesDeltaXor, '0.75');
  assert.equal(a.closedDeltaXor, '0.2');
  assert.equal(a.openDeltaXor, '-1.1');
  assert.equal(a.unattachedFeesDeltaXor, '0.1');
  const first = rows.find((r) => r.scenario === 'delay' && !r.daily && r.arm === 'windowEntry')!;
  assert.equal(first.activated.starts, 1);
  assert.equal(first.total.cashDeltaXor, '0.1');
});

it('separates displaced active starts and inherited history from genuine activations', () => {
  assert.equal(daily.total.added, 5);
  assert.equal(daily.total.idle, -3);
  assert.equal(daily.newlyIdle.starts, 1);
  assert.equal(daily.newlyIdle.historyChanged, 1);
  assert.equal(daily.newlyIdle.cashDeltaXor, '0.1');
  assert.equal(daily.displaced.starts, 1);
  assert.equal(daily.displaced.added, 1);
  assert.equal(daily.displaced.cashDeltaXor, '0');
  assert.equal(daily.sameOpening.starts, 1);
  assert.equal(daily.bothIdle, 1);
  assert.equal(daily.total.cashDeltaXor, '-0.9');
  assert.equal(daily.changed.length, 6);
  assert.equal(rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'windowExit')!.changed.length, 0);
});

it('groups the first changed hour once, then checks both sides of displaced bids and recomputes peaks', () => {
  const [early, late] = daily.byHour;
  assert.equal(daily.byHour.length, 2);
  assert.equal(early.activated, 3);
  assert.equal(early.displaced, 1);
  assert.equal(early.delta.cashDeltaXor, '0.1');
  assert.equal(early.withoutHour.cashDeltaXor, '-1');
  assert.equal(late.delta.starts, 2);
  assert.equal(late.withoutHour.drawdownDeltaBps, 0);
  assert.equal(daily.total.drawdownDeltaBps, 480);
  assert.equal(daily.omitEither[1].removed, 3);
  assert.equal(daily.omitEither[1].withoutHour.starts, 5);
  assert.equal(daily.omitEither[1].withoutHour.cashDeltaXor, '0.1');
});

it('fails on invalid extra admission, incorrect order terms, a voluntary skip, or altered prior accounting', () => {
  const copy = structuredClone(data);
  const t = copy.window.traces[0];
  t.decisions[0].window!.mode = 'windowEntry';
  assert.throws(() => windowImpactRows(copy, audit), /Invalid Window label/);
  t.decisions[0].window!.mode = 'window';
  t.decisions[0].minimum = '1';
  assert.throws(() => windowImpactRows(copy, audit), /Opening terms mismatch/);
  t.events[1].action = 'wait';
  assert.throws(() => windowImpactRows(copy, audit), /voluntary wait/);
  const changed = structuredClone(audit);
  changed.find((r) => r.scenario === 'delay' && r.daily)!.summary.window.networkFeesXor = '0';
  assert.throws(() => windowImpactRows(data, changed), /Attribution mismatch/);
  assert.throws(() => windowImpact('synthetic', () => ''), /Changed archived grants/);
});
