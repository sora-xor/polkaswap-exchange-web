// @vitest-environment node
/** Synthetic starts and previously archived development outputs only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSizing, sizingAttribution } from '../../../../scripts/bots/smart-sizing-attribution';

const hour = 3_600_000;
type Inputs = Parameters<typeof attributeSizing>[0];
type Trace = Inputs['screen']['traces'][number];
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** A one-unit resize and a failed upsized bid followed by a replacement share the same signing hour. */
function ledger(arm: keyof Inputs, changed = false) {
  const csv = [title],
    traces: Trace[] = [];
  for (let phase = 0; phase <= 8; phase++) {
    const t: Trace = {
      arm,
      phase,
      panel: 'older',
      scenario: 'delay',
      startMs: phase * 24 * hour,
      events: [],
      failed: [],
      fills: [],
      heldDai: '0',
    };
    const id = [new Date(t.startMs).toISOString(), t.panel, phase, t.scenario];
    const review = phase === 8 ? 'rejected' : 'accepted';
    csv.push([...id, 'control', review, flat].join());
    if (phase !== 8) traces.push(t);
    const submit = (
      h: number,
      side: 'buy' | 'sell',
      input: string,
      status: 'failed' | 'filled' | 'pending',
      roundTripNetXor?: string
    ) => {
      const at = h * hour,
        output = side === 'buy' ? '10' : '1.5';
      t.events.push({
        action: 'submit',
        at,
        side,
        input: toCodec(input, 18),
        minimum: toCodec(output, 18),
        fee: toCodec('0.1', 18),
      });
      const r = { side, quotedAt: at, timestamp: at + hour, fee: '0.1' };
      if (status === 'failed') t.failed.push({ ...r, reason: 'slippage' });
      if (status === 'filled') t.fills.push({ ...r, input, output, swapFeeXor: '0.01', roundTripNetXor });
    };
    let result = flat;
    if ([0, 1, 4, 5].includes(phase)) {
      const retry = phase === 1 && changed;
      if (retry) submit(220, 'buy', '1.25', 'failed');
      const q = phase === 0 && !changed ? '1.000000000000000001' : phase === 4 && !changed ? '1.25' : '1';
      const net = retry ? '0.2' : q === '1' ? '0.3' : q === '1.25' ? '0.05' : '0.299999999999999999';
      submit(retry ? 222 : phase === 4 && changed ? 230 : 220, 'buy', q, 'filled');
      submit(240, 'sell', '10', 'filled', net);
      result = [net, net, retry ? '0.32' : '0.22', 300, 2, 0, false, Number(retry), false].join();
    } else if (phase === 2 && changed) {
      submit(220, 'buy', '1', 'filled');
      submit(226, 'sell', '10', 'failed');
      t.heldDai = '10';
      result = '-1.2,-0.6,0.21,600,1,0,true,1,false';
    } else if (phase === 3 && !changed) {
      submit(220, 'buy', '1', 'failed');
      result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
    } else if (phase === 7 && changed) {
      submit(24 * phase + 335, 'buy', '1', 'pending');
      result = '0,0,0,0,0,0,false,0,true';
    }
    csv.push([...id, arm, review, result].join());
  }
  return { csv: csv.join('\n'), traces };
}
const fixture = () => ({
  recheck: ledger('recheck'),
  screen: ledger('screen'),
  depthCap: ledger('depthCap', true),
  reliable: ledger('reliable'),
  sized: ledger('sized', true),
});
const daily = () => attributeSizing(fixture()).find((r) => r.daily && r.scenario === 'delay')!;
const effects = () => daily().comparisons.find((r) => r.baseline === 'screen' && r.candidate === 'sized')!.sizing;

it('restores all five study labels and ten paired comparisons without changing frozen inputs', () => {
  const data = fixture();
  data.sized.traces.reverse();
  const original = structuredClone(data);
  const [first, d] = attributeSizing(data).filter((r) => r.scenario === 'delay');
  assert.deepEqual(data, original);
  assert.deepEqual(Object.keys(d.summary), Object.keys(data));
  assert.equal(d.comparisons.length, 10);
  assert.equal(first.scheduled, 1);
  assert.equal(d.scheduled, 9);
  assert.equal(d.accepted, 8);
  assert.deepEqual(d.summary.sized, d.summary.depthCap);
  assert.equal(d.summary.sized.closed.cycles, 4);
  assert.equal(d.summary.sized.open.residualDai, '10');
  assert.equal(d.summary.sized.worstDrawdownBps, 600);
  assert.equal(d.summary.sized.failedFirst, 1);
  assert.equal(d.summary.sized.holdingHours, 231);
  assert.equal(d.summary.sized.postFailureHours, 157);
  assert.equal(d.summary.screen.holdingHours, 80);
  const pair = d.comparisons.find((p) => p.baseline === 'recheck' && p.candidate === 'sized')!;
  assert.equal(pair.cashDeltaXor, '-0.949999999999999999');
  assert.equal(pair.omitFailedSale.hours, 1);
  assert.equal(pair.omitFailedSale.maximum?.cashDeltaXor, '0.250000000000000001');
});

it('distinguishes changed signed amounts from filled purchases down to one base unit', () => {
  const s = effects();
  assert.equal(s.resized.starts, 2);
  assert.equal(s.resized.quoteHours, 1);
  assert.equal(s.resized.baselineQuotedXor, '2.000000000000000001');
  assert.equal(s.resized.candidateQuotedXor, '2.25');
  assert.equal(s.resized.quotedDeltaXor, '0.249999999999999999');
  assert.equal(s.resized.firstFillDeltaXor, '-1.000000000000000001');
  assert.equal(s.resized.cashDeltaXor, '-0.099999999999999999');
  assert.equal(s.resized.better, 1);
  assert.equal(s.resized.worse, 1);
  assert.deepEqual(s.smaller, s.resizedFilled);
  assert.equal(s.smaller.quotedDeltaXor, '-0.000000000000000001');
  assert.equal(s.smaller.cashDeltaXor, '0.000000000000000001');
  assert.equal(s.larger.candidateFirstFillXor, '0');
  assert.equal(s.larger.completedCycles, 0);
  assert.equal(s.larger.firstFailures, 1);
  assert.equal(s.larger.closedDeltaXor, '-0.1');
  assert.equal(s.larger.feesDeltaXor, '0.1');
});

it('partitions newly active, idle and retimed starts without crediting pending bids', () => {
  const s = effects();
  assert.equal(s.activated.starts, 2);
  assert.equal(s.activated.filledStarts, 1);
  assert.equal(s.activated.quotedDeltaXor, '2');
  assert.equal(s.activated.firstFillDeltaXor, '1');
  assert.equal(s.activated.holdingHours, 163);
  assert.equal(s.activated.postFailureHours, 157);
  assert.equal(s.activated.unsold, 1);
  assert.equal(s.activated.cashDeltaXor, '-1.2');
  assert.equal(s.newlyIdle.starts, 1);
  assert.equal(s.newlyIdle.cashDeltaXor, '0.1');
  assert.equal(s.newlyIdle.feeOnly, -1);
  assert.equal(s.retimed.starts, 1);
  assert.equal(s.retimed.quotedDeltaXor, '-0.25');
  assert.equal(s.sameSize.starts, 1);
  assert.equal(s.bothIdle, 1);
});

it('rejects incorrect treatment labels and unmatched controls before sizing', () => {
  const d = fixture();
  assert.throws(() => attributeSizing({ ...d, depthCap: d.screen }), /Unexpected grant arm/);
  assert.throws(
    () => attributeSizing({ ...d, reliable: { ...d.reliable, traces: d.sized.traces } }),
    /Unexpected trace arm/
  );
  d.sized.csv = d.sized.csv.replace('control,accepted,0', 'control,accepted,1');
  assert.throws(() => attributeSizing(d), /Different controls/);
});

it('reads only the two pinned references and the three specified pairs of ledgers', () => {
  const requested: string[] = [];
  const rows = sizingAttribution('synthetic', (path, encoding) => {
    requested.push(path);
    if (!path.startsWith('synthetic/')) return readFileSync(path, encoding);
    const [, arm, file] = path.split('/');
    assert(['depthCap', 'reliable', 'sized'].includes(arm) && ['grants.csv', 'fills.json'].includes(file));
    return readFileSync('docs/reports/smart-unwind/screen/' + file, encoding)
      .replaceAll(',screen,', ',' + arm + ',')
      .replaceAll('"arm": "screen"', '"arm": "' + arm + '"');
  });
  assert.equal(requested.length, 10);
  assert.equal(new Set(requested).size, 10);
  assert.equal(rows.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  for (const r of rows) {
    assert.deepEqual(r.summary.screen, r.summary.sized);
    assert.equal(
      r.comparisons.find((c) => c.baseline === 'screen' && c.candidate === 'sized')!.sizing.resized.starts,
      0
    );
  }
  assert.throws(() => sizingAttribution('synthetic', () => ''), /Changed archived grants/);
});
