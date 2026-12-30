// @vitest-environment node
/** Synthetic first bids, fee debits and overlapping starts. The only archived check runs after scoring. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { compareTiming, timingAudit } from '../../../../scripts/bots/smart-confirm-audit';

const hour = 3_600_000;
const first = 200 * hour;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const flat = '0,0,0,0,0,0,false,0,false';
const outcomes = {
  idle: flat,
  failed: '-0.1,-0.1,0.1,0,0,0,false,1,false',
  filled: '0.3,0.3,0.2,0,2,0,false,0,false',
  retry: '0.2,0.2,0.3,0,2,0,false,1,false',
  pending: '0,0,0,0,0,0,false,0,true',
};
type Cohort = Parameters<typeof compareTiming>[0];
type Side = Cohort['starts'][number]['baseline'];
type Case = [keyof typeof outcomes, number, keyof typeof outcomes, number];

/** Each accepted pair uses a distinct launch day. Multiple overlapping grants may quote at the same hour. */
function sample(cases: Case[], refusal = true) {
  const baseline = [header],
    candidate = [header];
  const cohort: Cohort = { scenario: 'delay', daily: true, starts: [] };
  const observation = (status: keyof typeof outcomes, offset: number): Side => {
    const at = first + offset * hour;
    const outcome = status === 'retry' ? 'failed' : status;
    return {
      outcome,
      bid: status === 'idle' ? null : { at, xor: '1', minimumDai: '4' },
      purchase:
        status === 'filled' || status === 'retry'
          ? { at: at + (status === 'retry' ? 3 : 1) * hour, xor: '1', receivedDai: '4.1' }
          : null,
    };
  };
  for (const [phase, [b, x, c, y]] of cases.entries()) {
    const startUtc = new Date(phase * 24 * hour).toISOString();
    const id = [startUtc, 'older', phase, cohort.scenario].join();
    cohort.starts.push({ startUtc, phase, baseline: observation(b, x), candidate: observation(c, y) });
    const control = [id, 'control', 'accepted', flat].join();
    baseline.push(control, [id, 'margin', 'accepted', outcomes[b]].join());
    candidate.push(control, [id, 'confirm', 'accepted', outcomes[c]].join());
  }
  if (refusal) {
    const id = [new Date(300 * hour).toISOString(), 'older', 0, cohort.scenario].join();
    baseline.push([id, 'control', 'impact-limit', flat].join(), [id, 'margin', 'impact-limit', flat].join());
    candidate.push([id, 'control', 'impact-limit', flat].join(), [id, 'confirm', 'impact-limit', flat].join());
  }
  return { cohort, margin: baseline.join('\n') + '\n', confirm: candidate.join('\n') + '\n' };
}

it('pairs by launch, separates failed-to-idle from failed-to-filled, and counts retry successes outside fee-only', () => {
  const { cohort, margin, confirm } = sample([
    ['failed', 0, 'idle', 0],
    ['failed', 0, 'filled', 3],
    ['filled', 6, 'failed', 4],
    ['retry', 9, 'retry', 9],
    ['idle', 0, 'filled', 4],
    ['filled', 0, 'filled', 0],
  ]);
  cohort.starts.reverse();
  const row = compareTiming(cohort, margin, confirm);
  assert.equal(row.accepted, 6);
  assert.equal(row.scheduled, 7);
  assert.equal(row.refused, 1);
  assert.deepEqual(row.transitions.failed, { idle: 1, failed: 1, filled: 1, pending: 0 });
  assert.equal(row.transitions.filled.failed, 1);
  assert.equal(row.transitions.idle.filled, 1);
  assert.deepEqual(row.timing, { earlier: 1, later: 1, same: 2, gained: 1, lost: 1, neither: 0 });
  assert.deepEqual(row.baseline, {
    submitted: 5,
    quoteHours: 3,
    failedFirst: 3,
    failedHours: 2,
    feeOnly: 2,
    feeOnlyHours: 1,
  });
  assert.deepEqual(row.candidate, {
    submitted: 5,
    quoteHours: 4,
    failedFirst: 2,
    failedHours: 2,
    feeOnly: 1,
    feeOnlyHours: 1,
  });
  assert.equal(row.feeOnlyGained, 1);
  assert.equal(row.feeOnlyAvoided, 2);
  assert.equal(row.changedStarts, 4);
  assert.equal(row.changedHours, 2);
  assert.equal(row.totalCashDeltaXor, '0.4');
  assert.equal(row.meanCashDeltaXor, '0.057142857142857142');
  const [early, late] = row.groups;
  assert.equal(early.quoteUtc, new Date(first).toISOString());
  assert.equal(late.quoteUtc, new Date(first + 4 * hour).toISOString());
  assert.deepEqual(early.omit, { removed: 2, removedCashDeltaXor: '0.5', kept: 5, meanCashDeltaXor: '-0.02' });
  assert.deepEqual(early.omitEither, { removed: 3, removedCashDeltaXor: '0.5', kept: 4, meanCashDeltaXor: '-0.025' });
  assert.deepEqual(late.omit, { removed: 2, removedCashDeltaXor: '-0.1', kept: 5, meanCashDeltaXor: '0.1' });
  assert.deepEqual(late.omitEither, late.omit);
});

it('retains refusals on the disjoint alignment and returns null when deletion removes the whole sample', () => {
  const { cohort, margin, confirm } = sample([
    ['failed', 0, 'idle', 0],
    ['idle', 0, 'filled', 0],
  ]);
  const primary = compareTiming({ ...cohort, daily: false, starts: cohort.starts.slice(0, 1) }, margin, confirm);
  assert.equal(primary.scheduled, 2);
  assert.equal(primary.accepted, 1);
  assert.equal(primary.meanCashDeltaXor, '0.05');
  assert.equal(primary.groups[0].omit.meanCashDeltaXor, '0');
  const only = sample([['idle', 0, 'pending', 135]], false);
  const unmatched = compareTiming(only.cohort, only.margin, only.confirm);
  assert.equal(unmatched.transitions.idle.pending, 1);
  assert.equal(unmatched.candidate.feeOnly, 0);
  assert.equal(unmatched.groups[0].omit.meanCashDeltaXor, null);
});

it('detects a one-base-unit change even when the first quote time is the same', () => {
  const { cohort, margin, confirm } = sample([['filled', 0, 'filled', 0]], false);
  const same = compareTiming(cohort, margin, confirm);
  assert.deepEqual(same.groups, []);
  const changed = confirm.replace('0.3,0.3', '0.300000000000000001,0.300000000000000001');
  const row = compareTiming(cohort, margin, changed);
  assert.equal(row.groups[0].starts[0].timing, 'same');
  assert.equal(row.meanCashDeltaXor, '0.000000000000000001');
});

it('rejects duplicate starts, drifting controls, missing evidence and failed bids with unexplained cash', () => {
  const { cohort, margin, confirm } = sample([['failed', 0, 'idle', 0]]);
  const [start] = cohort.starts;
  assert.throws(() => compareTiming({ ...cohort, starts: [start, start] }, margin, confirm), /Duplicate opening/);
  assert.throws(() => compareTiming({ ...cohort, starts: [] }, margin, confirm), /Missing or misaligned/);
  assert.throws(
    () => compareTiming(cohort, margin, confirm.replace('control,accepted,0', 'control,accepted,1')),
    /Different paired/
  );
  assert.throws(() => compareTiming(cohort, margin.replace('-0.1', '-0.2'), confirm), /Unexplained cash/);
  assert.throws(() =>
    compareTiming(cohort, margin, confirm.replace('confirm,impact-limit,0', 'confirm,impact-limit,1'))
  );
});

it('reconciles the archived timing audit on six paired calendars', () => {
  const report = timingAudit();
  assert.deepEqual(report, JSON.parse(readFileSync('docs/reports/smart-confirm/timing-audit.json', 'utf8')));
  assert.equal(report.length, 6);
  for (const row of report) {
    assert.equal(
      row.groups.reduce((n, g) => n + g.omit.removed, 0),
      row.changedStarts
    );
    assert(row.groups.every((g) => g.omitEither.removed >= g.omit.removed && g.omitEither.kept >= row.refused));
    assert.equal(row.candidate.feeOnly - row.baseline.feeOnly, row.feeOnlyGained - row.feeOnlyAvoided);
  }
});
