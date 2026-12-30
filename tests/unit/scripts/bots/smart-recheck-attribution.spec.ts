// @vitest-environment node
/** Synthetic signed orders plus a read-only regression with archived development data. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeRecheck, recheckAttribution } from '../../../../scripts/bots/smart-recheck-attribution';

const hour = 3_600_000;
const flat = '0,0,0,0,0,0,false,0,false';
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
type Inputs = Parameters<typeof attributeRecheck>[0];
type Trace = Inputs['wait']['traces'][number];

/** Shared exit hour across three profitable accounts. One account keeps half a lot, one pays a fee after closing. */
function ledger(arm: keyof Inputs, active: number[]) {
  const traces: Trace[] = [];
  const lines = [header];
  for (let phase = 0; phase <= 6; phase++) {
    const t: Trace = {
      arm,
      phase,
      startMs: phase * 24 * hour,
      panel: 'older',
      scenario: 'delay',
      heldDai: '0',
      events: [],
      failed: [],
      fills: [],
    };
    const prefix = [new Date(t.startMs).toISOString(), t.panel, phase, t.scenario];
    const review = phase === 6 ? 'impact-limit' : 'accepted';
    lines.push([...prefix, 'control', review, flat].join());
    if (phase !== 6) traces.push(t);
    const order = (h: number, kind: 'buy' | 'sell' | 'partial' | 'miss' | 'pending') => {
      const side = kind === 'sell' || kind === 'partial' ? 'sell' : 'buy';
      const at = h * hour,
        input = side === 'buy' ? '1' : kind === 'partial' ? '5' : '10',
        output = side === 'buy' ? '10' : kind === 'partial' ? '0.7' : '1.5';
      t.events.push({
        at,
        side,
        action: 'submit',
        input: toCodec(input, 18),
        minimum: toCodec(output, 18),
        fee: toCodec('0.1', 18),
      });
      const receipt = { quotedAt: at, timestamp: at + hour, side, fee: '0.1' } as const;
      if (kind === 'pending') return;
      if (kind === 'miss') t.failed.push({ ...receipt, reason: 'slippage' });
      else {
        t.fills.push({
          ...receipt,
          input,
          output,
          swapFeeXor: '0.05',
          ...(kind === 'partial' && { partial: true as const }),
        });
        t.heldDai = side === 'buy' ? '10' : kind === 'partial' ? '5' : '0';
      }
    };
    let metrics = flat;
    if (active.includes(phase)) {
      if (phase === 1 || phase === 2) order(140, 'miss');
      if (phase === 4) order(24 * phase + 335, 'pending');
      if (phase !== 2 && phase !== 4) {
        order(phase === 0 ? 120 : 144, 'buy');
        order(153, phase === 3 ? 'partial' : 'sell');
      }
      if (phase === 5) order(170, 'miss');
      metrics = [
        '0.3,0.3,0.3,200,2,0,false,0,false',
        '0.2,0.2,0.4,300,2,0,false,1,false',
        '-0.1,-0.1,0.1,100,0,0,false,1,false',
        '-0.5,-0.3,0.3,700,2,0,true,0,false',
        '0,0,0,0,0,0,false,0,true',
        '0.2,0.2,0.4,400,2,0,false,1,false',
      ][phase];
    }
    lines.push([...prefix, arm, review, metrics].join());
  }
  return { csv: lines.join('\n'), traces };
}

const fixture = () => ({
  wait: ledger('wait', []),
  now: ledger('now', [0, 1, 2, 3, 4, 5]),
  hour: ledger('hour', [2, 3]),
  recheck: ledger('recheck', [0, 1]),
});

it('reports six matched comparisons without changing the input arm labels or relying on trace order', () => {
  const data = fixture();
  data.hour.traces.reverse();
  const original = structuredClone(data);
  const [first, daily] = attributeRecheck(data).filter((r) => r.scenario === 'delay');
  assert.deepEqual(data, original);
  assert.equal(first.scheduled, 1);
  assert.equal(first.summary.now.cashXor, '0.3');
  assert.equal(daily.scheduled, 7);
  assert.equal(daily.refused, 1);
  assert.equal(daily.summary.wait.idle, 6);
  assert.deepEqual(daily.summary.now, {
    cashXor: '0.1',
    closedXor: '0.8',
    openXor: '-0.5',
    feeOnlyXor: '-0.1',
    trailingFeesXor: '-0.1',
    fills: 8,
    failures: 3,
    idle: 0,
    firstFailures: 2,
    firstQuoteHours: 4,
    feeOnly: 1,
    unsold: 1,
    profitable: 3,
    worstDrawdownBps: 700,
  });
  assert.deepEqual(
    daily.comparisons.map((c) => [c.baseline, c.candidate, c.delta.cashDeltaXor]),
    [
      ['wait', 'now', '0.1'],
      ['wait', 'hour', '-0.6'],
      ['now', 'hour', '-0.7'],
      ['wait', 'recheck', '0.5'],
      ['now', 'recheck', '0.4'],
      ['hour', 'recheck', '1.1'],
    ]
  );
});

it('separates idle conversions, later profitable retries, failures, pending bids and shared hours', () => {
  const daily = attributeRecheck(fixture()).find((r) => r.daily && r.scenario === 'delay')!;
  const first = daily.comparisons[0];
  assert.deepEqual(first.gained, {
    accounts: 6,
    profitable: 3,
    feeOnly: 1,
    unsold: 1,
    pendingOnly: 1,
    flat: 0,
    loss: 0,
    cashXor: '0.1',
    quoteHours: 4,
    profitableQuoteHours: 3,
    profitableExitHours: 1,
  });
  assert.equal(first.omitFirstQuote.minimum?.cashDeltaXor, '-0.2');
  assert.equal(first.omitFirstQuote.maximum?.cashDeltaXor, '0.4');
  assert.equal(first.omitFirstQuote.maximum?.removed, 2);
  assert.equal(first.omitFirstQuote.maximum?.scheduled, 5);
  assert.equal(first.omitFirstQuote.tied, 1);
  assert.equal(first.omitSale.hours, 1);
  assert.equal(first.omitSale.minimum?.removed, 4);
  assert.equal(first.omitFailedReceipt.hours, 2);
  const last = daily.comparisons[5];
  assert.equal(last.lost.feeOnly, 1);
  assert.equal(last.lost.unsold, 1);
  assert.equal(last.lost.cashXor, '-0.6');
  assert.equal(last.gained.profitable, 2);
  assert.equal(last.paidBuys.introduced.count, 1);
  assert.equal(last.paidBuys.removed.count, 1);
  assert.equal(last.paidBuys.common, 0);
  assert.equal(last.omitFirstQuote.minimum?.cashDeltaXor, '0.6');
});

it('rejects cross-arm evidence, control changes and misreported fees', () => {
  const data = fixture();
  assert.throws(() => attributeRecheck({ ...data, now: data.hour }), /Unexpected grant arm/);
  assert.throws(
    () => attributeRecheck({ ...data, hour: { ...data.hour, traces: data.now.traces } }),
    /Unexpected receipt arm/
  );
  const altered = (from: string, to: string) => ({
    ...data,
    recheck: { ...data.recheck, csv: data.recheck.csv.replace(from, to) },
  });
  assert.throws(() => attributeRecheck(altered('control,accepted,0', 'control,accepted,1')), /Different controls/);
  assert.throws(() => attributeRecheck(altered('0.3,0.3,0.3', '0.3,0.3,0.4')), /Fee mismatch/);
});

it('reads only scored pairs and the pinned Wait files and matches a completed Regime comparison', () => {
  const requested: string[] = [];
  const rows = recheckAttribution('synthetic', (file, encoding) => {
    requested.push(file);
    if (file.startsWith('docs/reports/smart-wait/')) return readFileSync(file, encoding);
    const [, arm, name] = file.split('/');
    assert(['now', 'hour', 'recheck'].includes(arm) && ['grants.csv', 'fills.json'].includes(name));
    const source = arm === 'now' ? 'regime' : 'wait';
    return readFileSync('docs/reports/smart-' + source + '/' + name, encoding)
      .replaceAll(',' + source + ',', ',' + arm + ',')
      .replaceAll('"arm": "' + source + '"', '"arm": "' + arm + '"');
  });
  assert.equal(new Set(requested).size, 8);
  assert.equal(requested.length, 8);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const r = rows.find((row) => row.daily && row.scenario === 'delay')!;
  assert.equal(r.comparisons[0].delta.cashDeltaXor, '-5.265022188530799861');
  assert.deepEqual(r.summary.wait, r.summary.hour);
  assert.deepEqual(r.summary.wait, r.summary.recheck);
  assert.throws(() => recheckAttribution('synthetic', () => ''), /Changed Wait grants/);
});
