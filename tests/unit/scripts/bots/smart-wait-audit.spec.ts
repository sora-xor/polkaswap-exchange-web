// @vitest-environment node
/** Synthetic timing pairs plus a postscore reconstruction of both archived comparisons. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { compareWaitTiming, waitAudit } from '../../../../scripts/bots/smart-wait-audit';

const hour = 3_600_000;
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';
const flat = '0,0,0,0,0,0,false,0,false';
const failed = '-0.100000000000000001,-0.100000000000000001,0.100000000000000001,0,0,0,false,2,false';
const retry = '0.2,0.2,0.3,0,2,0,false,1,false';
type Calendar = Parameters<typeof compareWaitTiming>[0];

/** Two overlapping launches share the first bid hour. A third launch fails its review. */
function sample(reference: 'margin' | 'confirm') {
  const prior = [header],
    wait = [header];
  const calendar: Calendar = { scenario: 'delay', daily: true, starts: [] };
  const bid = { at: 48 * hour, xor: '1', minimumDai: '4' };
  for (const phase of [0, 1, 2]) {
    const startUtc = new Date(phase * 24 * hour).toISOString();
    const id = [startUtc, 'older', phase === 2 ? 0 : phase, 'delay'].join();
    const review = phase === 2 ? 'impact-limit' : 'accepted';
    const control = [id, 'control', review, flat].join();
    prior.push(control, [id, reference, review, phase === 2 ? flat : failed].join());
    wait.push(control, [id, 'wait', review, phase === 1 ? retry : flat].join());
    if (phase !== 2)
      calendar.starts.push({
        startUtc,
        phase,
        baseline: { outcome: 'failed', bid, purchase: null },
        candidate:
          phase === 0
            ? { outcome: 'idle', bid: null, purchase: null }
            : {
                outcome: 'failed',
                bid: { ...bid, at: bid.at + hour },
                purchase: { at: bid.at + 4 * hour, xor: '1', receivedDai: '4.5' },
              },
      });
  }
  return { calendar, prior: prior.join('\n'), wait: wait.join('\n') };
}

it('synthetic comparisons preserve overlapping hours, refusals and exact fee-only debits for both references', () => {
  for (const reference of ['margin', 'confirm'] as const) {
    const { calendar, prior, wait } = sample(reference);
    const row = compareWaitTiming(calendar, reference, prior, wait);
    assert.equal(row.refused, 1);
    assert.equal(row.baseline.feeOnly, 2);
    assert.equal(row.baseline.feeOnlyXor, '0.200000000000000002');
    assert.equal(row.baseline.totalFeesXor, row.baseline.feeOnlyXor);
    assert.equal(row.candidate.failedFirst, 1);
    assert.equal(row.candidate.feeOnlyXor, '0');
    assert.equal(row.candidate.totalFeesXor, '0.3');
    assert.equal(row.timing.lost, 1);
    assert.equal(row.timing.later, 1);
    assert.equal(row.changedHours, 1);
    assert.equal(row.changedStarts, 2);
    assert.equal(row.meanCashDeltaXor, '0.133333333333333334');
    assert.equal(row.groups[0].omitEither.kept, 1);
    assert.equal(row.groups[0].omit.meanCashDeltaXor, '0');
    const primary = compareWaitTiming(
      { ...calendar, daily: false, starts: calendar.starts.slice(0, 1) },
      reference,
      prior,
      wait
    );
    assert.equal(primary.scheduled, 2);
    assert.equal(primary.baseline.feeOnlyXor, '0.100000000000000001');
    assert.equal(primary.candidate.totalFeesXor, '0');
  }
});

it('synthetic comparisons reject switched labels, control changes, nonzero refusals and subunit fees', () => {
  const { calendar, prior, wait } = sample('confirm');
  assert.throws(() => compareWaitTiming(calendar, 'margin', prior, wait), /Unexpected arm/);
  const run = (csv: string) => compareWaitTiming(calendar, 'confirm', prior, csv);
  assert.throws(() => run(wait.replace(',wait,', ',confirm,')), /Unexpected arm/);
  assert.throws(() => run(wait.replace('control,accepted,0', 'control,accepted,1')), /Different paired controls/);
  assert.throws(() => run(wait.replace('wait,impact-limit,0', 'wait,impact-limit,1')));
  assert.throws(() => run(wait.replace(',0.3,', ',0.0000000000000000001,')), /amount/);
});

it('reconstructs both archived timing comparisons over the same six calendars', () => {
  const report = waitAudit();
  assert.deepEqual(report, JSON.parse(readFileSync('docs/reports/smart-wait/timing-audit.json', 'utf8')));
  for (const rows of [report.margin, report.confirm]) {
    assert.equal(rows.length, 6);
    for (const row of rows) {
      assert.equal(
        row.groups.reduce((n, g) => n + g.omit.removed, 0),
        row.changedStarts
      );
      assert(row.groups.every((g) => g.omitEither.removed >= g.omit.removed && g.omitEither.kept >= row.refused));
      assert.equal(row.candidate.feeOnly - row.baseline.feeOnly, row.feeOnlyGained - row.feeOnlyAvoided);
    }
  }
});
