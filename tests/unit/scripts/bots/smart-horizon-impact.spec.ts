// @vitest-environment node
/** Synthetic admissions, overlapping quote hours and receipt histories. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeHorizon } from '../../../../scripts/bots/smart-horizon-attribution';
import { horizonImpact, horizonImpactRows } from '../../../../scripts/bots/smart-horizon-impact';

type Data = Parameters<typeof horizonImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Screen leaves one lot open, later sells another, stays idle once, then pays a failed bid.
 * Both entry treatments add and veto. The combined treatment advances its added lot as well.
 */
function ledger(arm: keyof Parameters<typeof attributeHorizon>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  const entry = arm === 'horizonEntry' || arm === 'horizon',
    exit = arm === 'horizonExit' || arm === 'horizon';
  for (let phase = 0; phase < 4; phase++) {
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
    let result = flat;
    const fee = toCodec('0.1', 18),
      at = (phase === 3 ? 90 : 50) * hour;
    const add = entry && phase === 2,
      veto = entry && phase === 3;
    const admitted = add || (phase !== 2 && !veto);
    const buy = { at, fee, input: toCodec('1', 18), minimum: toCodec('10', 18) };
    t.decisions.push({
      ...buy,
      action: 'opening',
      admitted,
      ...(arm.startsWith('horizon') && { horizon: { mode: arm, add, veto, original: phase !== 2 } }),
    });
    if (admitted) {
      t.events.push({ ...buy, side: 'buy', action: 'submit' });
      if (phase === 3) {
        t.failed.push({ side: 'buy', quotedAt: at, timestamp: at + hour, fee: '0.1', reason: 'slippage' });
        result = '-0.1,-0.1,0.1,100,0,0,false,1,false';
      } else {
        t.fills.push({
          side: 'buy',
          quotedAt: at,
          timestamp: at + hour,
          input: '1',
          output: '10',
          fee: '0.1',
          swapFeeXor: '0.01',
        });
        const offer = { at: 60 * hour, input: buy.minimum, fee, minimum: toCodec('1.3', 18) };
        if (arm.startsWith('horizon'))
          t.decisions.push({
            ...offer,
            action: 'advance',
            admitted: exit,
            horizon: { mode: arm, advance: exit },
            floor: toCodec('1.2', 18),
            target: toCodec('1.4', 18),
          });
        if (exit) t.events.push({ ...offer, side: 'sell', action: 'submit' });
        if (phase === 0 && !exit) {
          result = '-1.1,-0.1,0.11,790,1,0,true,0,false';
          t.heldDai = '10';
        } else {
          const failure = exit && phase === 1;
          if (failure)
            t.failed.push({ side: 'sell', quotedAt: 60 * hour, timestamp: 61 * hour, fee: '0.1', reason: 'slippage' });
          const early = exit && !failure,
            quote = (early ? 60 : 68) * hour,
            output = early ? '1.3' : '1.4',
            net = exit ? '0.1' : '0.2';
          if (!early)
            t.events.push({ ...offer, at: quote, minimum: toCodec(output, 18), side: 'sell', action: 'submit' });
          t.fills.push({
            side: 'sell',
            quotedAt: quote,
            timestamp: quote + hour,
            input: '10',
            output,
            fee: '0.1',
            swapFeeXor: '0.01',
            roundTripNetXor: net,
          });
          result = [net, net, failure ? '0.32' : '0.22', 300, 2, 0, false, Number(failure), false].join();
        }
      }
    }
    rows.push([...id, arm, 'accepted', result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const data: Data = {
  screen: ledger('screen'),
  horizonEntry: ledger('horizonEntry'),
  horizonExit: ledger('horizonExit'),
  horizon: ledger('horizon'),
};
data.horizonEntry.traces.reverse();
const audit = attributeHorizon({ ...data, rebound: ledger('rebound'), recheck: ledger('recheck') });
const rows = horizonImpactRows(data, audit);
const daily = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'horizon')!;

it('retains both additions and vetoes for the two entry treatments and ignores unsigned advance diagnostics', () => {
  assert.equal(rows.length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  const entry = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'horizonEntry')!;
  for (const r of [entry, daily]) {
    assert.equal(r.activated.added, 1);
    assert.equal(r.vetoed.foregone.starts, 1);
    assert.equal(r.vetoed.foregone.cashDeltaXor, '0.1');
    assert.equal(r.total.idle, 0);
  }
  assert.equal(entry.advances.starts, 0);
  assert.equal(entry.activated.cashDeltaXor, '0.2');
  assert.equal(daily.activated.cashDeltaXor, '0.1');
  const exit = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'horizonExit')!;
  assert.equal(exit.activated.starts, 0);
  assert.equal(exit.vetoed.starts, 0);
  assert.equal(exit.advances.starts, 2);
});

it('tracks matched early closes, paid errors and unresolved Screen inventory through expiry', () => {
  const { advances } = daily;
  assert.equal(advances.starts, 3);
  assert.equal(advances.quoteHours, 1);
  assert.equal(advances.filled, 2);
  assert.equal(advances.failed, 1);
  assert.equal(advances.matched.starts, 2);
  assert.equal(advances.matched.noScreenSale, 1);
  assert.equal(advances.matched.earlier, 1);
  assert.equal(advances.matched.screen.exposureHours, 285);
  assert.equal(advances.matched.candidate.exposureHours, 10);
  const [open, retry, added] = advances.details;
  assert.equal(open.screen?.hoursToClose, null);
  assert.equal(open.screen?.remainingDai, '10');
  assert.equal(open.delta?.cashDeltaXor, '1.2');
  assert.equal(retry.screen?.leadHours, 8);
  assert.equal(retry.candidate.failedSaleFeesXor, '0.1');
  assert.equal(retry.candidate.hoursToClose, 9);
  assert.equal(retry.delta?.feesDeltaXor, '0.1');
  assert.equal(added.screen, null);
  assert.equal(daily.byHour.find((r) => r.hourUtc === new Date(60 * hour).toISOString())?.delta.starts, 2);
  assert.equal(daily.total.cashDeltaXor, '1.3');
});

it('rejects altered opening terms and unmatched, duplicate or mispriced advance decisions', () => {
  const d = structuredClone(data),
    t = d.horizon.traces[0];
  t.decisions[0].input = '1';
  assert.throws(() => horizonImpactRows(d, audit), /Opening terms mismatch/);
  t.decisions[0].input = t.events[0].input;
  t.decisions[1].at = 59 * hour;
  assert.throws(() => horizonImpactRows(d, audit), /Unmatched advanced sale/);
  t.decisions[1].at = 60 * hour;
  t.decisions[1].minimum = '1';
  assert.throws(() => horizonImpactRows(d, audit), /Advance terms mismatch/);
  t.decisions[1].minimum = t.events[1].minimum;
  t.decisions.push(t.decisions[1]);
  assert.throws(() => horizonImpactRows(d, audit), /Duplicate advance/);
  assert.throws(() => horizonImpact('synthetic', () => ''), /Changed archived grants/);
});
