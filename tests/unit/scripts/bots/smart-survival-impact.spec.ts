// @vitest-environment node
/** Synthetic overlapping starts. No prices or scored study files. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSurvival } from '../../../../scripts/bots/smart-survival-attribution';
import { impactRows, survivalImpact } from '../../../../scripts/bots/smart-survival-impact';

type Data = Parameters<typeof impactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** The first two grants share one failed Screen sale. The next three give up a good sale,
 * followed respectively by no order, a paid failure, and a pending sale. Only the sixth
 * changes its opening hour after different inherited history. The final start is idle.
 */
function ledger(arm: keyof Parameters<typeof attributeSurvival>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  const changed = arm === 'survival' || arm === 'survivalCost';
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
      history: changed && (phase === 5 || phase === 6) ? [{ headAt: hour }] : [],
    };
    traces.push(t);
    let result = flat;
    if (phase !== 7) {
      const fee = toCodec('0.1', 18);
      const buy = startMs + (phase === 5 && changed ? hour : 0);
      t.events.push({
        at: buy,
        action: 'submit',
        side: 'buy',
        input: toCodec('1', 18),
        minimum: toCodec('10', 18),
        fee,
      });
      t.fills.push({
        timestamp: buy + hour,
        quotedAt: buy,
        side: 'buy',
        input: '1',
        output: '10',
        fee: '0.1',
        swapFeeXor: '0.01',
      });
      const sale = {
        side: 'sell' as const,
        fee,
        input: toCodec('10', 18),
        minimum: toCodec('1.25', 18),
        originalTarget: toCodec('1.2', 18),
      };
      const at = phase < 2 ? 72 * hour : startMs + 8 * hour;
      const wait = changed && phase < 5;
      const event = (at: number, wait: boolean) =>
        t.events.push({
          ...sale,
          at,
          action: wait ? 'wait' : 'submit',
          ...(arm.startsWith('survival') && { survival: { mode: arm, wait } }),
        });
      event(at, wait);
      if (wait && phase < 2) event(at + 2 * hour, true);
      const next = !wait
        ? at
        : phase < 2
          ? at + 5 * hour
          : phase === 3
            ? at + 4 * hour
            : phase === 4
              ? startMs + 335 * hour
              : null;
      if (wait && next) event(next, false);
      if (!next || next === startMs + 335 * hour) {
        t.heldDai = '10';
        result = ['-1.1', '-0.1', '0.11', 720, 1, 0, true, 0, !!next].join();
      } else if ((!wait && phase < 2) || (wait && phase === 3)) {
        t.failed.push({ side: 'sell', timestamp: next + hour, quotedAt: next, fee: '0.1', reason: 'slippage' });
        t.heldDai = '10';
        result = ['-1.2', '-0.1', '0.21', wait ? 720 : 810, 1, 0, true, 1, false].join();
      } else {
        t.fills.push({
          side: 'sell',
          timestamp: next + hour,
          quotedAt: next,
          input: '10',
          output: '1.25',
          fee: '0.1',
          swapFeeXor: '0.01',
          roundTripNetXor: '0.05',
        });
        result = '0.05,0.05,0.22,330,2,0,false,0,false';
      }
    }
    rows.push([...id, arm, 'accepted', result].join());
  }
  return { csv: rows.join('\n'), traces };
}
function fixture() {
  const data: Data = {
    screen: ledger('screen'),
    survivalRate: ledger('survivalRate'),
    survivalCost: ledger('survivalCost'),
    survival: ledger('survival'),
  };
  data.survivalCost.traces.reverse();
  const audit = attributeSurvival({ ...data, qualified: ledger('qualified'), recheck: ledger('recheck') });
  return { data, audit };
}
const { data, audit } = fixture();
const rows = impactRows(data, audit);
const daily = rows.find((r) => r.arm === 'survival' && r.scenario === 'delay' && r.daily)!;

it('separates inherited divergences, matched sell waits, unchanged orders and disjoint cohorts', () => {
  assert.equal(rows.length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  assert.equal(daily.accepted, 8);
  assert.equal(daily.historyChanged, 2);
  assert.equal(daily.unchanged, 2);
  assert.equal(daily.earlierHistory.starts, 1);
  assert.equal(daily.changed.find((r) => r.phase === 5)?.kind, 'earlierHistory');
  assert.equal(daily.withheld.delta.starts, 5);
  const disjoint = rows.find((r) => r.arm === 'survivalCost' && r.scenario === 'delay' && !r.daily)!;
  assert.equal(disjoint.accepted, 1);
  assert.equal(disjoint.withheld.delta.cashDeltaXor, '1.25');
  assert.equal(rows.find((r) => r.arm === 'survivalRate' && r.scenario === 'delay' && r.daily)?.unchanged, 8);
});

it('skips repeated waits and distinguishes successful, failed, pending and absent next orders', () => {
  assert.deepEqual(daily.withheld.screen, { filled: 3, failed: 2, pending: 0, none: 0 });
  assert.deepEqual(daily.withheld.next, { filled: 2, failed: 1, pending: 1, none: 1 });
  assert.deepEqual(daily.withheld.hoursToNext, { count: 4, min: 4, max: 327, sum: 341 });
  assert.equal(daily.withheld.byScreen.failed.cashDeltaXor, '2.5');
  assert.equal(daily.withheld.byScreen.filled.cashDeltaXor, '-3.55');
  const [first] = daily.changed;
  assert.equal(first.screen?.reason, 'slippage');
  assert.equal(first.screen?.paidFeeXor, '0.1');
  assert.equal(first.candidate?.paidFeeXor, '0');
  assert.equal(first.next?.hours, 5);
  assert.equal(first.next?.fate, 'filled');
  assert.equal(first.delta.markedDeltaXor, '0.15');
  assert.equal(first.delta.feesDeltaXor, '0.01');
  assert.equal(first.delta.completedCycles, 1);
  assert.equal(first.delta.failedSales, -1);
  assert.equal(first.delta.drawdownDeltaBps, -480);
  assert.equal(daily.changed.find((r) => r.phase === 4)?.next?.paidFeeXor, '0');
});

it('drops all grants sharing the first altered sale hour and recomputes both peaks', () => {
  const shared = daily.byHour.find((r) => r.hourUtc === new Date(72 * hour).toISOString())!;
  assert.equal(daily.byHour.length, 4);
  assert.equal(shared.delta.starts, 2);
  assert.equal(shared.delta.cashDeltaXor, '2.5');
  assert.equal(daily.total.drawdownDeltaBps, -90);
  assert.equal(shared.withoutHour.drawdownDeltaBps, 390);
  assert.equal(shared.withoutHour.starts, 6);
  assert.equal(shared.withoutHour.completedCycles, -3);
  assert.equal(shared.withoutHour.failures, 1);
  assert.equal(shared.withoutHour.cashDeltaXor, '-3.55');
  assert.equal(daily.total.cashDeltaXor, '-1.05');
});

it('rejects mismatched first buy or sale terms, false wait flags and duplicate event times', () => {
  const d = structuredClone(data);
  const events = d.survival.traces[0].events;
  events[0].preferred = '1';
  assert.throws(() => impactRows(d, audit), /Divergent quote terms/);
  delete events[0].preferred;
  events[1].minimum = toCodec('1.24', 18);
  assert.throws(() => impactRows(d, audit), /Divergent quote terms/);
  events[1].survival!.wait = false;
  assert.throws(() => impactRows(d, audit), /Inconsistent wait/);
  events[1].survival!.wait = true;
  events[2].at = events[1].at;
  assert.throws(() => impactRows(d, audit), /Invalid order hour/);
});

it('requires matched attribution totals and a pinned Screen reference', () => {
  const mismatch = structuredClone(audit);
  const r = mismatch.find((r) => r.scenario === 'delay' && r.daily)!;
  r.summary.survival.feesXor = '0';
  assert.throws(() => impactRows(data, mismatch), /Attribution mismatch/);
  const paths: string[] = [];
  assert.throws(
    () =>
      survivalImpact('synthetic', (path) => {
        paths.push(path);
        return 'changed';
      }),
    /Changed Screen grants/
  );
  assert.deepEqual(paths, [
    'docs/reports/smart-unwind/screen/grants.csv',
    'docs/reports/smart-unwind/screen/fills.json',
  ]);
});
