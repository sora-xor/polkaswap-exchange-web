// @vitest-environment node
/** Synthetic overlapping starts and vetoes. No actual markets or study outputs. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSurge } from '../../../../scripts/bots/smart-surge-attribution';
import { surgeImpactRows, surgeImpact } from '../../../../scripts/bots/smart-surge-impact';

type Data = Parameters<typeof surgeImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Two foregone outcomes after a veto (one lost gain and one saved failure fee), a later
 * replacement, an idle conversion, a history-only veto and an unchanged active grant.
 */
function ledger(arm: keyof Parameters<typeof attributeSurge>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  const canVeto = arm === 'surge' || arm === 'surgeRisk';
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
      history: canVeto && phase === 3 ? [{ headAt: hour }] : [],
      decisions: [],
    };
    traces.push(t);
    const buy = { input: toCodec('1', 18), minimum: toCodec('10', 18), fee: toCodec('0.1', 18) };
    const quote = (phase < 3 ? 60 : 170) * hour;
    if (phase === 6)
      t.decisions.push({
        ...buy,
        action: 'opening',
        at: quote,
        admitted: false,
        ...(arm.startsWith('surge') && { surge: { mode: arm, original: false, add: false, veto: false } }),
      });
    const veto = (at: number) =>
      t.decisions.push({
        ...buy,
        action: 'opening',
        at,
        admitted: false,
        surge: { mode: arm, original: true, add: false, veto: true },
      });
    const refused = canVeto && [0, 1, 3, 4].includes(phase);
    if (refused) veto(quote);
    if (refused && phase === 1) veto(quote + hour);
    let result = flat;
    const add = (arm === 'surgeEntry' && phase === 2) || (arm === 'surge' && [1, 2].includes(phase));
    if (add || (!refused && [0, 1, 4, 5].includes(phase))) {
      const at = quote + (add && phase === 1 ? 3 * hour : 0);
      t.decisions.push({
        ...buy,
        action: 'opening',
        at,
        admitted: true,
        ...(arm.startsWith('surge') && { surge: { mode: arm, original: !add, add, veto: false } }),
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
  surgeEntry: ledger('surgeEntry'),
  surgeRisk: ledger('surgeRisk'),
  surge: ledger('surge'),
};
data.surgeEntry.traces.reverse();
const audit = attributeSurge({ ...data, horizon: ledger('horizon'), recheck: ledger('recheck') });
const rows = surgeImpactRows(data, audit);
const daily = rows.find((r) => r.scenario === 'delay' && r.daily && r.arm === 'surge')!;

it('partitions idle starts and keeps fee-paying bids active even when nothing fills', () => {
  const { screen, candidate } = daily.activity;
  assert.equal(screen.active, 4);
  assert.equal(screen.firstFailed, 2);
  assert.equal(screen.feeOnly, 2);
  assert.equal(screen.idle, 4);
  assert.equal(screen.noOpening, 3);
  assert.equal(screen.unsignedOnly, 1);
  assert.equal(candidate.active, 3);
  assert.equal(candidate.completedStarts, 3);
  assert.equal(candidate.idle, 5);
  assert.equal(candidate.noOpening, 1);
  assert.equal(candidate.unsignedOnly, 1);
  assert.equal(candidate.vetoedIdle, 3);
  assert.equal(candidate.idle - screen.idle, daily.newlyIdle.starts - daily.activated.starts);
});

it('retains the Horizon report layout for added starts, displaced bids, shared hours and omissions', () => {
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
  assert.equal(rows.find((r) => r.arm === 'surgeRisk' && r.scenario === 'delay' && r.daily)?.total.added, 0);
  assert.equal(daily.byHour[0].delta.added, 2);
  assert.equal(daily.byHour[0].withoutHour.added, 0);
  assert.equal(daily.omitEither[1].withoutHour.added, 1);
  const early = rows.find((r) => r.arm === 'surgeEntry' && r.scenario === 'delay' && r.daily)!;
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
  const first = rows.find((r) => r.arm === 'surgeRisk' && r.scenario === 'delay' && !r.daily)!;
  assert.equal(first.vetoed.foregone.cashDeltaXor, '-0.1');
});

it('rejects conflicting flags, a signed veto or a different veto quote on identical history', () => {
  const copy = structuredClone(data),
    first = copy.surge.traces[0].decisions[0];
  first.surge!.add = true;
  assert.throws(() => surgeImpactRows(copy, audit), /Invalid Surge addition/);
  first.surge!.add = false;
  first.admitted = true;
  assert.throws(() => surgeImpactRows(copy, audit), /Admission disagrees/);
  first.admitted = false;
  first.minimum = toCodec('9.9', 18);
  assert.throws(() => surgeImpactRows(copy, audit), /Unmatched veto/);
});

it('fails on mismatched accounting, altered labels or modified archived evidence', () => {
  const mismatch = structuredClone(audit);
  mismatch.find((r) => r.scenario === 'delay' && r.daily)!.summary.surge.feesXor = '0';
  assert.throws(() => surgeImpactRows(data, mismatch), /Attribution mismatch/);
  const copy = structuredClone(data);
  copy.surge.traces[0].decisions[0].surge!.mode = 'horizon';
  assert.throws(() => surgeImpactRows(copy, audit), /Wrong Surge decision/);
  assert.throws(() => surgeImpact('synthetic', () => ''), /Changed archived grants/);
});

it('rejects vetoes in the entry arm and additions in the risk arm', () => {
  const copy = structuredClone(data);
  const cash = copy.surgeEntry.traces.find((t) => t.phase === 2)!.decisions[0];
  cash.surge = { mode: 'surgeEntry', original: true, add: false, veto: true };
  assert.throws(() => surgeImpactRows(copy, audit), /Invalid Surge veto/);
  copy.surgeEntry = data.surgeEntry;
  copy.surgeRisk.traces[0].decisions[0].surge = { mode: 'surgeRisk', original: false, veto: false, add: true };
  assert.throws(() => surgeImpactRows(copy, audit), /Invalid Surge addition/);
});
