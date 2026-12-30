// @vitest-environment node
/** All openings are synthetic. Two grants share one proposed quote hour. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { attributeCalibrate } from '../../../../scripts/bots/smart-calibrate-attribution';
import { calibrateImpact, calibrateImpactRows } from '../../../../scripts/bots/smart-calibrate-impact';

type Data = Parameters<typeof calibrateImpactRows>[0];
type Trace = Data['screen']['traces'][number];
const hour = 3600000;
const flat = '0,0,0,0,0,0,false,0,false';
const title =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Three grants cover a vetoed stale order, a replacement and a new admission. */
function ledger(arm: keyof Parameters<typeof attributeCalibrate>[0]) {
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
        ...(arm.startsWith('calibrate') &&
          !t.decisions.length && {
            calibrate: {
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
    const veto = arm === 'calibrateEntry' || arm === 'calibrate';
    if (phase < 2) {
      submit(36, true, !veto);
      if (phase === 1 && veto) submit(39, true, true);
    } else submit(62, false, arm === 'calibrateEntry' || arm === 'calibrate');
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
  calibrateEntry: ledger('calibrateEntry'),
  calibrateSale: ledger('calibrateSale'),
  calibrate: ledger('calibrate'),
};
const audit = attributeCalibrate({ ...data, splitBoth: ledger('splitBoth'), recheck: ledger('recheck') });

it('keeps the original activity and concentration accounting, matching later bids after a veto', () => {
  const before = structuredClone(data),
    rows = calibrateImpactRows(data, audit);
  assert.deepEqual(data, before);
  assert.equal(rows.length, 18);
  const r = rows.find((r) => r.arm === 'calibrate' && r.daily && r.scenario === 'delay')!;
  assert.deepEqual(
    [r.activity.candidate.active, r.activity.candidate.feeOnly, r.activity.candidate.vetoedIdle],
    [2, 2, 1]
  );
  assert.deepEqual([r.activated.added, r.newlyIdle.starts, r.displaced.starts], [1, 1, 1]);
  assert.equal(r.vetoed.quoteHours, 1);
  const entry = rows.find((x) => x.arm === 'calibrateEntry' && x.daily && x.scenario === 'delay')!;
  assert.deepEqual(entry.vetoed, r.vetoed);
  assert.equal(entry.activated.added, 1);
  assert.equal(r.vetoed.foregone.feesDeltaXor, '-0.1');
  assert.equal(r.vetoed.replaced.candidate.firstFailed, 1);
  assert.equal(r.vetoed.details.find((d) => d.replacementUtc)?.hoursToReplacement, 3);
  assert.equal(r.byHour[0].delta.starts, 2);
  assert.equal(r.byHour[0].withoutHour.cashDeltaXor, '-0.1');
  assert.equal(rows.find((r) => r.arm === 'calibrateSale' && r.scenario === 'delay' && r.daily)?.total.added, 0);
});

it('rejects wrong modes, forbidden changes, altered admissions and mismatched attribution', () => {
  const copy = structuredClone(data);
  const d = copy.calibrate.traces[0].decisions[0];
  d.calibrate!.mode = 'splitBoth';
  assert.throws(() => calibrateImpactRows(copy, audit), /Wrong Calibrate decision/);
  d.calibrate!.mode = 'calibrate';
  d.admitted = true;
  assert.throws(() => calibrateImpactRows(copy, audit), /Admission disagrees/);
  d.admitted = false;
  copy.calibrateSale.traces[0].decisions[0].calibrate!.veto = true;
  assert.throws(() => calibrateImpactRows(copy, audit), /Opening change in sale control/);
  const bad = structuredClone(audit);
  bad.find((r) => r.scenario === 'delay' && r.daily)!.summary.calibrate.feesXor = '1';
  assert.throws(() => calibrateImpactRows(data, bad), /Attribution mismatch/);
  assert.throws(() => calibrateImpact('study', () => ''), /Changed archived grants/);
});

it('rejects a leaked Split marker even when the Calibrate marker is valid', () => {
  const copy = structuredClone(data);
  const d = copy.calibrate.traces[0].decisions[0];
  Object.assign(d, { split: { ...d.calibrate, mode: 'splitBoth' } });
  assert.throws(() => calibrateImpactRows(copy, audit), /Unexpected Split marker/);
});

it('rejects a second opening intervention and mismatched unsigned-sale counts', () => {
  const copy = structuredClone(data);
  const [first, second] = copy.calibrate.traces[1].decisions;
  second.calibrate = first.calibrate;
  assert.throws(() => calibrateImpactRows(copy, audit), /Wrong Calibrate decision/);
  const bad = structuredClone(audit);
  bad[0].summary.calibrateSale.saleWaits++;
  assert.throws(() => calibrateImpactRows(data, bad), /Wait count mismatch/);
});
