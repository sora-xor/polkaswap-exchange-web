// @vitest-environment node
/** All openings are synthetic. Two grants share one proposed quote hour. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeSplit } from '../../../../scripts/bots/smart-split-attribution';
import { splitImpact, splitImpactRows } from '../../../../scripts/bots/smart-split-impact';

type Data = Parameters<typeof splitImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Three grants cover a vetoed stale order, a replacement and a new admission. */
function ledger(arm: keyof Parameters<typeof attributeSplit>[0]) {
  const rows = [title],
    traces: Trace[] = [];
  for (const phase of [0, 1, 2]) {
    const startMs = phase * 24 * hour;
    const t: Trace = {
      arm,
      phase,
      scenario: 'delay',
      panel: 'older',
      startMs,
      events: [],
      fills: [],
      failed: [],
      heldDai: '0',
      history: [],
      decisions: [],
    };
    traces.push(t);
    const terms = { input: toCodec('1', 18), minimum: toCodec('10', 18), fee: toCodec('0.1', 18) };
    const submit = (h: number, original: boolean, admitted: boolean) => {
      const at = h * hour;
      t.decisions.push({
        ...terms,
        action: 'opening',
        at,
        admitted,
        ...(arm.startsWith('split') && {
          split: {
            mode: arm,
            original,
            add: !original && admitted,
            veto: original && !admitted,
            rapid: false,
            hourBps: -12,
          },
        }),
      });
      if (!admitted) return;
      t.events.push({ ...terms, at, side: 'buy', action: 'submit' });
      t.failed.push({ side: 'buy', timestamp: at + hour, quotedAt: at, fee: '0.1', reason: 'slippage' });
    };
    const veto = arm === 'splitRisk' || arm === 'splitBoth';
    if (phase < 2) {
      submit(36, true, !veto);
      if (phase === 1 && arm === 'splitBoth') submit(39, false, true);
    } else submit(62, false, arm === 'splitEntry' || arm === 'splitBoth');
    const id = [new Date(startMs).toISOString(), 'older', phase, 'delay'];
    rows.push(
      [...id, 'control', 'accepted', flat].join(),
      [...id, arm, 'accepted', t.events.length ? '-0.1,-0.1,0.1,100,0,0,false,1,false' : flat].join()
    );
  }
  return { csv: rows.join('\n'), traces };
}
const data: Data = {
  screen: ledger('screen'),
  splitEntry: ledger('splitEntry'),
  splitRisk: ledger('splitRisk'),
  splitBoth: ledger('splitBoth'),
};
const audit = attributeSplit({ ...data, next: ledger('next'), recheck: ledger('recheck') });

it('keeps the original activity and concentration accounting, matching later bids after a veto', () => {
  const before = structuredClone(data),
    rows = splitImpactRows(data, audit);
  assert.deepEqual(data, before);
  assert.equal(rows.length, 18);
  const r = rows.find((r) => r.arm === 'splitBoth' && r.daily && r.scenario === 'delay')!;
  assert.deepEqual(
    [r.activity.candidate.active, r.activity.candidate.feeOnly, r.activity.candidate.vetoedIdle],
    [2, 2, 1]
  );
  assert.deepEqual([r.activated.added, r.newlyIdle.starts, r.displaced.starts], [1, 1, 1]);
  assert.equal(r.vetoed.quoteHours, 1);
  assert.equal(r.vetoed.foregone.feesDeltaXor, '-0.1');
  assert.equal(r.vetoed.replaced.candidate.firstFailed, 1);
  assert.equal(r.vetoed.details.find((d) => d.addedReplacement)?.hoursToReplacement, 3);
  assert.equal(r.byHour[0].delta.starts, 2);
  assert.equal(r.byHour[0].withoutHour.cashDeltaXor, '-0.1');
  assert.equal(rows.find((r) => r.arm === 'splitRisk' && r.scenario === 'delay' && r.daily)?.total.added, 0);
});

it('rejects wrong modes, forbidden changes, altered admissions and mismatched attribution', () => {
  const copy = structuredClone(data);
  const d = copy.splitBoth.traces[0].decisions[0];
  d.split!.mode = 'next';
  assert.throws(() => splitImpactRows(copy, audit), /Wrong Split decision/);
  d.split!.mode = 'splitBoth';
  d.admitted = true;
  assert.throws(() => splitImpactRows(copy, audit), /Admission disagrees/);
  d.admitted = false;
  copy.splitEntry.traces[0].decisions[0].split!.veto = true;
  assert.throws(() => splitImpactRows(copy, audit), /Invalid Surge veto/);
  const bad = structuredClone(audit);
  bad.find((r) => r.scenario === 'delay' && r.daily)!.summary.splitBoth.feesXor = '1';
  assert.throws(() => splitImpactRows(data, bad), /Attribution mismatch/);
  assert.throws(() => splitImpact('study', () => ''), /Changed archived grants/);
});

it('rejects a leaked Next marker even when the Split marker is valid', () => {
  const copy = structuredClone(data);
  const d = copy.splitBoth.traces[0].decisions[0];
  Object.assign(d, { next: { ...d.split, mode: 'next' } });
  assert.throws(() => splitImpactRows(copy, audit), /Unexpected Next marker/);
});
