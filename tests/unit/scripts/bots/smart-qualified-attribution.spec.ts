// @vitest-environment node
/** Synthetic grants only. No market histories are required for the paired audit. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeQualified, qualifiedAttribution } from '../../../../scripts/bots/smart-qualified-attribution';

type Data = Parameters<typeof attributeQualified>[0];
type Trace = Data['qualified']['traces'][number];
const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** One completed cycle, one idle or failed opening and a refusal. Only the first is phase zero. */
function ledger(arm: keyof Data, input: string, net: string, stale = false) {
  const rows = [title],
    traces: Trace[] = [];
  for (let phase = 0; phase < 3; phase++) {
    const startMs = phase * 24 * hour;
    const id = [new Date(startMs).toISOString(), 'older', phase, 'delay'];
    const review = phase === 2 ? 'rejected' : 'accepted';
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
    if (phase === 0 || (phase === 1 && stale)) {
      const buy = {
        at: startMs,
        action: 'submit' as const,
        side: 'buy' as const,
        input: toCodec(input, 18),
        minimum: toCodec('10', 18),
        fee: toCodec('0.1', 18),
      };
      t.events.push(buy);
      const receipt = { timestamp: startMs + hour, quotedAt: startMs, side: 'buy' as const, fee: '0.1' };
      if (phase === 1) {
        t.failed.push({ ...receipt, reason: 'slippage' });
        result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
      } else {
        t.fills.push({ ...receipt, input, output: '10', swapFeeXor: '0.01' });
        const at = startMs + 3 * hour;
        t.events.push({ ...buy, at, side: 'sell', input: buy.minimum, minimum: toCodec('1.5', 18) });
        t.fills.push({
          timestamp: at + hour,
          quotedAt: at,
          side: 'sell',
          fee: '0.1',
          input: '10',
          output: '1.5',
          swapFeeXor: '0.01',
          roundTripNetXor: net,
        });
        result = [net, net, '0.22', 321, 2, 0, false, 0, false].join();
      }
    }
    if (phase !== 2) traces.push(t);
    rows.push([...id, arm, review, result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const fixture = (): Data => ({
  sized: ledger('sized', '1.25', '0.05', true),
  screen: ledger('screen', '1.000000000000000001', '0.299999999999999999'),
  qualifiedDepth: ledger('qualifiedDepth', '1.1', '0.2'),
  qualifiedReliability: ledger('qualifiedReliability', '1.2', '0.1'),
  qualified: ledger('qualified', '1', '0.3'),
  recheck: ledger('recheck', '1.2', '0.1', true),
});

it('preserves the five study labels, all ten pairs and the independent Recheck reference', () => {
  const data = fixture();
  data.qualified.traces.reverse();
  const before = structuredClone(data);
  const rows = attributeQualified(data);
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
    assert.equal(row.recheckComparison.candidate, 'qualified');
  }
  const [first, daily] = rows.filter((r) => r.scenario === 'delay');
  assert.equal(first.scheduled, 1);
  assert.equal(daily.scheduled, 3);
  assert.equal(daily.accepted, 2);
  assert.equal(daily.summary.sized.cashXor, '-0.05');
  assert.equal(daily.summary.recheck.cashXor, '0');
  assert.equal(daily.summary.recheck.failedFirst, 1);
  assert.equal(daily.summary.qualified.cashXor, '0.3');
  assert.equal(daily.summary.qualified.holdingHours, 3);
  assert.equal(daily.summary.qualified.worstDrawdownBps, 321);
  assert.equal(daily.summary.qualifiedDepth.closed.cashXor, '0.2');
  assert.equal(daily.summary.qualifiedReliability.closed.cashXor, '0.1');
  assert.equal(daily.recheckComparison.cashDeltaXor, '0.3');
  assert.equal(daily.recheckComparison.sizing.newlyIdle.feeOnly, -1);
});

it('keeps first-fill precision, full cycle cash and omitted receipt hours in the Screen comparison', () => {
  const daily = attributeQualified(fixture()).find((r) => r.scenario === 'delay' && r.daily)!;
  const pair = daily.comparisons.find((p) => p.baseline === 'screen' && p.candidate === 'qualified')!;
  assert.equal(pair.sizing.bothIdle, 1);
  assert.equal(pair.sizing.retimed.starts, 0);
  assert.equal(pair.sizing.smaller.starts, 1);
  assert.equal(pair.sizing.smaller.firstFillDeltaXor, '-0.000000000000000001');
  assert.deepEqual(pair.sizing.smaller, pair.sizing.resizedFilled);
  assert.equal(pair.closedDeltaXor, '0.000000000000000001');
  assert.equal(pair.omitExit.maximum?.cashDeltaXor, '0');
  assert.equal(pair.omitFirstQuote.hours, 1);
  assert.equal(
    daily.comparisons.find((p) => p.baseline === 'sized' && p.candidate === 'qualified')!.cashDeltaXor,
    '0.35'
  );
});

it('rejects mismatched grant and trace labels and independently checks Recheck controls', () => {
  const data = fixture();
  assert.throws(() => attributeQualified({ ...data, qualified: data.sized }), /Unexpected grant arm/);
  data.qualified.traces[0].arm = 'sized';
  assert.throws(() => attributeQualified(data), /Unexpected trace arm/);
  const changed = fixture();
  changed.recheck.csv = changed.recheck.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeQualified(changed), /Different controls/);
});

it('fails on altered archived grants before loading the new ledgers', () => {
  const paths: string[] = [];
  assert.throws(
    () =>
      qualifiedAttribution('synthetic', (path) => {
        paths.push(path);
        return 'changed';
      }),
    /Changed archived grants/
  );
  assert.deepEqual(paths, ['docs/reports/smart-sizing/sized/grants.csv', 'docs/reports/smart-sizing/sized/fills.json']);
});
