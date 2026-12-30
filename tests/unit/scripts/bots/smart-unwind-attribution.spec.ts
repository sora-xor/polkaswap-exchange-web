// @vitest-environment node
/** Synthetic receipts exercise partial settlement. File-reader checks use only prior development reports. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeUnwind, unwindAttribution } from '../../../../scripts/bots/smart-unwind-attribution';

type Inputs = Parameters<typeof attributeUnwind>[0];
type Trace = Inputs['wait']['traces'][number];
const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Every settled order spends 0.1 XOR in network fees. Fill amounts already reflect the pool charge. */
function order(
  t: Trace,
  h: number,
  side: 'buy' | 'sell',
  input: string,
  output: string,
  status: 'filled' | 'failed' | 'pending' | 'partial',
  roundTripNetXor?: string
) {
  const at = h * hour;
  t.events.push({
    at,
    action: 'submit',
    side,
    input: toCodec(input, 18),
    minimum: toCodec(output, 18),
    fee: toCodec('0.1', 18),
  });
  const receipt = { side, quotedAt: at, timestamp: at + hour, fee: '0.1' };
  if (status === 'pending') return;
  if (status === 'failed') t.failed.push({ ...receipt, reason: 'slippage' });
  else
    t.fills.push({
      ...receipt,
      input,
      output,
      swapFeeXor: '0.05',
      roundTripNetXor,
      ...(status === 'partial' && { partial: true as const }),
    });
}

/** Two slices followed by a final sale, an unfinished slice, a loss, a paid failure, an idle start and a refusal. */
function ledger(arm: keyof Inputs, active: number[]) {
  const lines = [header],
    traces: Trace[] = [];
  for (let phase = 0; phase < 6; phase++) {
    const t: Trace = {
      arm,
      phase,
      startMs: phase * 24 * hour,
      panel: 'older',
      scenario: 'delay',
      heldDai: '0',
      events: [],
      fills: [],
      failed: [],
    };
    const prefix = [new Date(t.startMs).toISOString(), t.panel, phase, t.scenario];
    const review = phase === 5 ? 'impact-limit' : 'accepted';
    if (phase !== 5) traces.push(t);
    lines.push([...prefix, 'control', review, flat].join());
    let result = flat;
    if (active.includes(phase)) {
      if (phase === 0 || phase === 3) order(t, 100, 'buy', '1', '10', 'failed');
      if (phase <= 2) order(t, 102, 'buy', '1', '10', 'filled');
      if (phase <= 1) {
        order(t, 104, 'sell', '4', '0.7', 'failed');
        order(t, 106, 'sell', '4', '0.7', 'partial');
      }
      if (phase === 0) {
        order(t, 108, 'sell', '2', '0.4', 'partial');
        order(t, 110, 'sell', '4', '0.800000000000000001', 'filled', '0.300000000000000001');
        result = '0.300000000000000001,0.300000000000000001,0.8,400,4,0,false,2,false';
      } else if (phase === 1) {
        order(t, 359, 'sell', '6', '1', 'pending');
        t.heldDai = '6';
        result = '-0.6,-0.15,0.4,500,2,0,true,1,true';
      } else if (phase === 2) {
        order(t, 110, 'sell', '10', '1.1', 'filled', '-0.1');
        result = '-0.1,-0.1,0.3,200,2,1,false,0,false';
      } else result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
    }
    lines.push([...prefix, arm, review, result].join());
  }
  return { csv: lines.join('\n'), traces };
}
const fixture = () => ({
  wait: ledger('wait', []),
  recheck: ledger('recheck', [2]),
  screen: ledger('screen', [3]),
  split: ledger('split', [1]),
  unwind: ledger('unwind', [0, 1, 2, 3]),
});
const daily = (data = fixture()) => attributeUnwind(data).find((r) => r.daily && r.scenario === 'delay')!;

it('counts completed cycles once and debits every failed attempt without charging pool fees twice', () => {
  const data = fixture();
  data.unwind.traces.reverse();
  const [primary, r] = attributeUnwind(data).filter((r) => r.scenario === 'delay');
  assert.equal(primary.scheduled, 1);
  assert.equal(primary.summary.unwind.completedCycles, 1);
  assert.equal(primary.summary.unwind.partialSales, 2);
  assert.equal(primary.summary.unwind.cashXor, '0.300000000000000001');
  assert.equal(r.accepted, 5);
  assert.equal(r.scheduled, 6);
  const s = r.summary.unwind;
  assert.equal(s.completedStarts, 2);
  assert.equal(s.completedCycles, 2);
  assert.equal(s.profitableCycles, 1);
  assert.equal(s.losingCycles, 1);
  assert.equal(s.filledStarts, 3);
  assert.equal(s.fills, 8);
  assert.equal(s.partialStarts, 2);
  assert.equal(s.partialSales, 3);
  assert.equal(s.failedFirst, 2);
  assert.equal(s.failedSales, 2);
  assert.equal(s.failures, 4);
  assert.equal(s.failedSaleFeesXor, '0.2');
  assert.equal(s.failedBuyFeesXor, '0.2');
  assert.equal(s.networkFeesXor, '1.2');
  assert.equal(s.poolFeesXor, '0.4');
  assert.equal(s.feesXor, '1.6');
  assert.equal(s.idle, 1);
  assert.equal(s.feeOnly, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.cashXor, '-0.499999999999999999');
  assert.equal(s.markedXor, '-0.049999999999999999');
  assert.equal(s.worstDrawdownBps, 500);
  assert.equal(s.closed.cashXor, '0.200000000000000001');
  assert.equal(s.closed.residualDai, '0');
  assert.equal(s.open.cashXor, '-0.6');
  assert.equal(s.unattachedFeesXor, '0.1');
});

it('distinguishes terminal residuals from completed staged lots, including pending sales', () => {
  const s = daily().summary.unwind;
  assert.equal(s.unsold, 1);
  assert.equal(s.stagedClosed.cashXor, '0.300000000000000001');
  assert.equal(s.stagedClosed.partialSales, 2);
  assert.equal(s.stagedClosed.partialProceedsXor, '1.1');
  assert.deepEqual(s.open, s.stagedOpen);
  assert.deepEqual(s.stagedOpen, {
    cycles: 1,
    oversold: 0,
    principalXor: '1',
    proceedsXor: '0.7',
    networkFeesXor: '0.3',
    poolFeesXor: '0.1',
    failedSaleFeesXor: '0.1',
    cashXor: '-0.6',
    boughtDai: '10',
    soldDai: '4',
    residualDai: '6',
    partialSales: 1,
    partialProceedsXor: '0.7',
  });
});

it('preserves previous realized results when a later trade leaves inventory open', () => {
  const data = fixture();
  const t = data.unwind.traces[2];
  order(t, 112, 'buy', '1', '10', 'filled');
  order(t, 114, 'sell', '4', '0.6', 'partial');
  t.heldDai = '6';
  data.unwind.csv = data.unwind.csv.replace(
    '-0.1,-0.1,0.3,200,2,1,false,0,false',
    '-0.7,-0.2,0.6,500,4,1,true,0,false'
  );
  const s = daily(data).summary.unwind;
  assert.equal(s.completedCycles, 2);
  assert.equal(s.filledStarts, 3);
  assert.equal(s.open.cycles, 2);
  assert.equal(s.open.cashXor, '-1.2');
  assert.equal(s.closed.cashXor, '0.200000000000000001');
  assert.equal(s.open.residualDai, '12');
});

it('omits the union of events on both sides and reports partial-sale and final-exit concentration separately', () => {
  const { comparisons } = daily();
  assert.equal(comparisons.length, 10);
  const r = comparisons.find((c) => c.baseline === 'split' && c.candidate === 'unwind')!;
  assert.equal(r.cashDeltaXor, '0.100000000000000001');
  assert.equal(r.filledStarts, 2);
  assert.equal(r.completedCycles, 2);
  assert.equal(r.partialSales, 2);
  assert.equal(r.omitSale.hours, 3);
  assert.equal(r.omitExit.hours, 1);
  assert.equal(r.omitExit.minimum?.cashDeltaXor, '-0.1');
  assert.equal(r.omitFirstQuote.hours, 2);
  assert.equal(r.omitFirstQuote.negative, 1);
  assert.equal(r.omitFirstQuote.positive, 1);
  assert.equal(r.omitFailedSale.hours, 1);
  assert.equal(r.omitFailedSale.maximum?.removed, 2);
  assert.equal(r.omitFailedSale.maximum?.cashDeltaXor, '-0.2');
});

it('rejects oversold staged and pending orders down to a single DAI base unit', () => {
  for (const phase of [0, 1]) {
    const data = fixture();
    const order = data.unwind.traces[phase].events.at(-1)!;
    order.input = String(BigInt(order.input) + 1n);
    assert.throws(() => daily(data), /Invalid inventory/);
  }
  const data = fixture();
  data.unwind.traces[1].heldDai = '5.999999999999999999';
  assert.throws(() => daily(data), /Held DAI mismatch/);
});

it('rejects a fictitious partial closure or a mismatched realized result', () => {
  const data = fixture();
  const fills = data.unwind.traces[0].fills;
  fills[1].roundTripNetXor = '0.2';
  assert.throws(() => daily(data), /Invalid partial sale/);
  delete fills[1].roundTripNetXor;
  fills[3].roundTripNetXor = '0.3';
  assert.throws(() => daily(data), /Cycle cash mismatch/);
  delete fills[1].partial;
  assert.throws(() => daily(data), /Partial mismatch/);
});

it('fails closed on unpaired grants, corrupted evidence and unaudited fees', () => {
  const data = fixture();
  const altered = (from: string, to: string) => ({
    ...data,
    unwind: { ...data.unwind, csv: data.unwind.csv.replace(from, to) },
  });
  assert.throws(() => daily(altered('control,accepted,0', 'control,accepted,1')), /Different controls/);
  assert.throws(() => daily(altered('accepted,0.300000000000000001', 'accepted,0.3')), /Grant cash mismatch/);
  assert.throws(() => daily(altered(',0.8,400,4', ',0.7,400,4')), /Grant fees mismatch/);
  assert.throws(() => daily(altered(',0.8,400,4', ',0.8,400,3')), /Grant counts mismatch/);
  assert.throws(() => daily(altered(',-0.15,0.4', ',-0.7,0.4')), /Invalid inventory mark/);
  assert.throws(() => daily(altered(',0.8,400,4', ',0.8,10001,4')), /Invalid drawdown/);
  assert.throws(() => daily({ ...data, split: data.screen }), /Unexpected trace arm/);
  data.unwind.traces.push(data.unwind.traces[0]);
  assert.throws(() => daily(data), /Duplicate trace/);
  data.unwind.traces.splice(-2);
  assert.throws(() => daily(data), /Missing receipt trace/);
});

it('checks both pinned references and six scored inputs with relabeled development controls', () => {
  const requests: string[] = [];
  const rows = unwindAttribution('synthetic', (file, encoding) => {
    requests.push(file);
    if (!file.startsWith('synthetic/')) return readFileSync(file, encoding);
    const [, arm, name] = file.split('/');
    assert(['screen', 'split', 'unwind'].includes(arm) && ['grants.csv', 'fills.json'].includes(name));
    return readFileSync('docs/reports/smart-wait/' + name, encoding)
      .replaceAll(',wait,', ',' + arm + ',')
      .replaceAll('"arm": "wait"', '"arm": "' + arm + '"');
  });
  assert.equal(requests.length, 10);
  assert.equal(new Set(requests).size, 10);
  assert.equal(rows.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const r = rows.find((s) => s.daily && s.scenario === 'delay')!;
  assert.deepEqual(r.summary.wait, r.summary.split);
  assert.equal(r.summary.recheck.completedCycles, 42);
  assert.equal(r.summary.recheck.failures, 21);
  assert.equal(r.summary.recheck.closed.cashXor, '5.2183349958873193');
  assert.equal(r.summary.recheck.open.cashXor, '-17.305499027511805128');
  assert.throws(() => unwindAttribution('synthetic', () => ''), /Changed archived grants/);
});
