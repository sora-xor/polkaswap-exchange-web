// @vitest-environment node
/** Synthetic overlapping starts and vetoes. No actual markets or study outputs. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeJoint } from '../../../../scripts/bots/smart-joint-attribution';
import { jointImpactRows, jointImpact } from '../../../../scripts/bots/smart-joint-impact';

type Data = Parameters<typeof jointImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Two foregone outcomes after a veto (one lost gain and one saved failure fee), a later
 * replacement, an idle conversion, a history-only veto and an unchanged active grant.
 */
function ledger(arm: keyof Parameters<typeof attributeJoint>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  const canVeto = arm === 'joint' || arm === 'jointRisk';
  for (let phase = 0; phase < 6; phase++) {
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
      history: canVeto && phase === 3 ? [{ headAt: hour }] : [],
      decisions: [],
    };
    traces.push(t);
    const buy = { input: toCodec('1', 18), minimum: toCodec('10', 18), fee: toCodec('0.1', 18) };
    const quote = (phase < 3 ? 60 : 170) * hour;
    const veto = (at: number) =>
      t.decisions.push({
        ...buy,
        action: 'opening',
        at,
        admitted: false,
        joint: { mode: arm, add: false, veto: true },
      });
    const refused = canVeto && [0, 1, 3, 4].includes(phase);
    if (refused) veto(quote);
    if (refused && phase === 1) veto(quote + hour);
    let result = flat;
    const add = (arm === 'jointCash' && phase === 2) || (arm === 'joint' && [1, 2].includes(phase));
    if (add || (!refused && [0, 1, 4, 5].includes(phase))) {
      const at = quote + (add && phase === 1 ? 3 * hour : 0);
      t.decisions.push({
        ...buy,
        action: 'opening',
        at,
        admitted: true,
        ...(arm.startsWith('joint') && { joint: { mode: arm, add, veto: false } }),
      });
      t.events.push({ ...buy, at, action: 'submit', side: 'buy' });
      if (!add && [1, 4].includes(phase)) {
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
        const sale = at + 3 * hour;
        t.events.push({
          side: 'sell',
          at: sale,
          input: buy.minimum,
          minimum: toCodec('1.3', 18),
          fee: buy.fee,
          action: 'submit',
        });
        t.fills.push({
          side: 'sell',
          quotedAt: sale,
          timestamp: sale + hour,
          input: '10',
          output: '1.3',
          fee: '0.1',
          swapFeeXor: '0.01',
          roundTripNetXor: '0.1',
        });
        result = '0.1,0.1,0.22,310,2,0,false,0,false';
      }
    }
    rows.push([...id, arm, 'accepted', result].join());
  }
  return { csv: rows.join('\n'), traces };
}
const data: Data = {
  screen: ledger('screen'),
  jointCash: ledger('jointCash'),
  jointRisk: ledger('jointRisk'),
  joint: ledger('joint'),
};
data.jointCash.traces.reverse();
const audit = attributeJoint({ ...data, window: ledger('window'), recheck: ledger('recheck') });
const rows = jointImpactRows(data, audit);
const daily = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'joint')!;

it('retains the Window report layout for added starts, displaced bids, shared hours and omissions', () => {
  assert.equal(rows.length, 18);
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows);
  assert.equal(daily.activated.starts, 1);
  assert.equal(daily.activated.added, 1);
  assert.equal(daily.displaced.starts, 1);
  assert.equal(daily.newlyIdle.starts, 2);
  assert.equal(daily.total.added, 2);
  assert.equal(daily.total.cashDeltaXor, '0.3');
  assert.equal(daily.byHour[0].delta.starts, 3);
  assert.equal(daily.byHour[0].withoutHour.cashDeltaXor, '0.1');
  assert.equal(daily.omitEither.length, 3);
  assert.equal(rows.find((r) => r.arm === 'jointRisk' && r.scenario === 'delay' && r.daily)?.total.added, 0);
  assert.equal(daily.byHour[0].delta.added, 2);
  assert.equal(daily.byHour[0].withoutHour.added, 0);
  assert.equal(daily.omitEither[1].withoutHour.added, 1);
  const early = rows.find((r) => r.arm === 'jointCash' && r.scenario === 'delay' && r.daily)!;
  assert.equal(early.activated.added, 1);
  assert.equal(Date.parse(early.changed[0].firstChangeUtc) - Date.parse(early.changed[0].startUtc), 12 * hour);
  assert.equal(early.changed[0].delta.added, 1);
});

it('counts vetoes once per grant and separates saved fees, missed gains and later signed bids', () => {
  const { vetoed } = daily;
  assert.equal(vetoed.starts, 4);
  assert.equal(vetoed.quotes, 5);
  assert.equal(vetoed.quoteHours, 3);
  assert.equal(vetoed.matched.starts, 3);
  assert.equal(vetoed.foregone.starts, 2);
  assert.equal(vetoed.foregone.screen.completedCycles, 1);
  assert.equal(vetoed.foregone.screen.firstFailed, 1);
  assert.equal(vetoed.foregone.candidate.submitted, 0);
  assert.equal(vetoed.foregone.cashDeltaXor, '0');
  assert.equal(vetoed.foregone.feesDeltaXor, '-0.32');
  assert.equal(vetoed.replaced.starts, 1);
  assert.equal(vetoed.replaced.screen.firstFailed, 1);
  assert.equal(vetoed.replaced.candidate.completedCycles, 1);
  assert.equal(vetoed.replaced.cashDeltaXor, '0.2');
  assert.equal(vetoed.replaced.feesDeltaXor, '0.12');
  assert.equal(vetoed.details.find((d) => d.addedReplacement)?.hoursToReplacement, 3);
  assert.equal(vetoed.unmatched.starts, 1);
  assert.equal(vetoed.unmatched.screen.submitted, 0);
  assert.equal(vetoed.details.filter((d) => d.historyChanged).length, 1);
  const first = rows.find((r) => r.arm === 'jointRisk' && r.scenario === 'delay' && !r.daily)!;
  assert.equal(first.vetoed.foregone.cashDeltaXor, '-0.1');
});

it('rejects conflicting flags, a signed veto or a different veto quote on identical history', () => {
  const copy = structuredClone(data),
    first = copy.joint.traces[0].decisions[0];
  first.joint!.add = true;
  assert.throws(() => jointImpactRows(copy, audit), /Invalid Joint flags/);
  first.joint!.add = false;
  first.admitted = true;
  assert.throws(() => jointImpactRows(copy, audit), /Invalid veto/);
  first.admitted = false;
  first.minimum = toCodec('9.9', 18);
  assert.throws(() => jointImpactRows(copy, audit), /Unmatched veto/);
});

it('fails on mismatched accounting, altered labels or modified archived evidence', () => {
  const mismatch = structuredClone(audit);
  mismatch.find((r) => r.scenario === 'delay' && r.daily)!.summary.joint.feesXor = '0';
  assert.throws(() => jointImpactRows(data, mismatch), /Attribution mismatch/);
  const copy = structuredClone(data);
  copy.joint.traces[0].decisions[0].joint!.mode = 'window';
  assert.throws(() => jointImpactRows(copy, audit), /Wrong Joint decision/);
  assert.throws(() => jointImpact('synthetic', () => ''), /Changed archived grants/);
});
