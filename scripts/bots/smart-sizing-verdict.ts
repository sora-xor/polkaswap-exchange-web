/**
 * Evaluate only Sized after comparison and attribution. Leave the published Tempo scorecards intact.
 * node --import tsx scripts/bots/smart-sizing-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { toCodec } from '@/features/bot-trading/amounts';
import type { attributeSizing } from './smart-sizing-attribution';
import type { sizingComparison } from './smart-sizing-comparison';

type Reports = ReturnType<typeof sizingComparison>;
type Score = Reports['scorecard'][string];
type Comparison = Reports['comparison']['wait'];
type Outcome = Comparison['rows'][number]['candidate'];
type First = Score['rows'][number]['candidate'];
type Audit = ReturnType<typeof attributeSizing>[number];
type Cohort = Pick<Audit, 'scenario' | 'daily' | 'accepted'>;
const references = ['wait', 'screen', 'recheck'] as const;
const cohorts = ['direct', 'delay', 'delayHalf'].flatMap((scenario) =>
  [false, true].map((daily) => ({ scenario, daily, accepted: daily ? 117 : 10 }))
);

/** Join each file by calendar and clock, including refused starts in the cash denominator. */
function paired<T extends Cohort>(rows: T[], { scenario, daily, accepted }: Cohort) {
  assert.equal(rows.length, cohorts.length, 'Incomplete cohorts');
  const matches = rows.filter((r) => r.scenario === scenario && r.daily === daily);
  assert.equal(matches.length, 1, 'Missing or repeated cohort');
  const [row] = matches;
  assert.equal(row.accepted, accepted, 'Incorrect approval count');
  if ('scheduled' in row) assert.equal(row.scheduled, daily ? 177 : 14, 'Incorrect schedule');
  return row;
}

/** Reconcile bids, settled orders, exposure and completed positions before testing any improvements. */
function reconcile(total: Outcome, first: First, accepted: number, audit?: Audit['summary'][string]) {
  const { idle, failedFirst, failedHours, filledFirst, settledFirst } = first;
  const { fills, failures, attempts, filledStarts, feeOnly, open, pending, losingTrips, worstBps } = total;
  const valid = (v: number) => Number.isSafeInteger(v) && v >= 0;
  assert(
    [
      idle,
      failedFirst,
      failedHours,
      filledFirst,
      fills,
      failures,
      filledStarts,
      feeOnly,
      open,
      pending,
      losingTrips,
      worstBps,
    ].every(valid),
    'Invalid count'
  );
  assert(settledFirst === failedFirst + filledFirst && failedFirst <= failures && failedHours <= failedFirst);
  assert(filledFirst <= filledStarts && filledStarts <= fills && open <= filledStarts && feeOnly <= failures);
  assert(idle + settledFirst <= accepted && idle + settledFirst + pending >= accepted, 'Unmatched first bids');
  assert(idle + filledStarts + feeOnly <= accepted && attempts === fills + failures && worstBps <= 10000);
  assert.deepEqual(
    [idle, first.allFills, first.allFailures, first.allSettled, first.worstBps, first.cashXor, first.markedXor],
    [total.idle, fills, failures, attempts, worstBps, total.meanCashXor, total.meanMarkedXor],
    'Scorecard disagrees with comparison'
  );
  if (!audit) return;
  const { completedCycles, losingCycles, postFailureHours, holdingHours, partialSales } = audit;
  assert(
    [completedCycles, losingCycles, postFailureHours, holdingHours, partialSales].every(valid),
    'Invalid cycle metric'
  );
  assert(losingCycles <= completedCycles && postFailureHours <= holdingHours && holdingHours <= 336 * accepted);
  assert.equal(fills, 2 * completedCycles + open + partialSales, 'Inconsistent cycle count');
  assert.deepEqual(
    [
      audit.idle,
      audit.filledStarts,
      audit.feeOnly,
      audit.pending,
      audit.fills,
      audit.failures,
      audit.failedFirst,
      audit.unsold,
      audit.losingCycles,
      audit.worstDrawdownBps,
      audit.cashXor,
      audit.markedXor,
      audit.feesXor,
    ],
    [
      idle,
      filledStarts,
      feeOnly,
      pending,
      fills,
      failures,
      failedFirst,
      open,
      losingTrips,
      worstBps,
      total.totalCashXor,
      total.totalMarkedXor,
      total.totalFeesXor,
    ],
    'Attribution disagrees with comparison'
  );
}

/** Preserve the exact aggregate comparisons, even if the displayed means round to a tie. */
function checks({ scenario, baseline: b, candidate: c }: Comparison['rows'][number], first: Score['rows'][number]) {
  const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
  const direct = scenario === 'direct';
  const cash = units(c.totalCashXor) - units(b.totalCashXor);
  return {
    directFills: !direct || c.fills >= b.fills,
    directCash: !direct || cash >= 0n,
    directIdle: !direct || c.idle <= b.idle,
    moreFills: direct || c.fills > b.fills,
    moreCash: direct || cash > 0n,
    moreMarked: direct || units(c.totalMarkedXor) > units(b.totalMarkedXor),
    fewerFailures: direct || c.failures < b.failures,
    feeOnly: direct || c.feeOnly <= b.feeOnly,
    drawdown: direct || c.worstBps <= b.worstBps,
    unsold: direct || c.open <= b.open,
    fewerIdle: direct || c.idle < b.idle,
    fewerFailedFirst: direct || first.candidate.failedFirst < first.baseline.failedFirst,
    lowerDrawdown: direct || c.worstBps < b.worstBps,
    directFailures: !direct || c.failures <= b.failures,
  } satisfies Score['criteria'];
}

/** Reject missing, surplus or stale criteria and inconsistent published verdicts. */
function verify(report: Score | Comparison, expected: Record<string, boolean>) {
  assert.deepEqual(report.criteria, expected, 'Incorrect or incomplete criteria');
  assert.equal(report.passed, Object.values(expected).every(Boolean), 'Inconsistent published verdict');
}

/** A zero benchmark allows only zero failed first bids. No allowance applies to total delayed failures. */
export function sizingVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const scores: Reports['scorecard'] = JSON.parse(read(join(root, 'sized/scorecard.json'), 'utf8'));
  const comparisons: Reports['comparison'] = JSON.parse(read(join(root, 'sized/comparison.json'), 'utf8'));
  const audit: Audit[] = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  assert.deepEqual(Object.keys(scores).sort(), [...references].sort(), 'Unexpected scorecard benchmarks');
  assert.deepEqual(Object.keys(comparisons).sort(), [...references, 'v22'].sort(), 'Unexpected comparison benchmarks');
  const benchmarks = references.map((reference) => {
    const score = scores[reference],
      comparison = comparisons[reference];
    const rows = cohorts.map((cohort) => {
      const { scenario, daily, accepted } = cohort;
      const first = paired(score.rows, cohort);
      const totals = paired(comparison.rows, cohort);
      const { summary } = paired(audit, cohort);
      assert(summary.sized && (reference === 'wait' || summary[reference]), 'Missing attribution');
      reconcile(totals.baseline, first.baseline, accepted, reference === 'wait' ? undefined : summary[reference]);
      reconcile(totals.candidate, first.candidate, accepted, summary.sized);
      assert.deepEqual(first.candidate, paired(scores.wait.rows, cohort).candidate, 'Different Sized bids');
      assert.deepEqual(totals.candidate, paired(comparisons.wait.rows, cohort).candidate, 'Different Sized totals');
      const original = checks(totals, first);
      const baseline = first.baseline.failedFirst,
        candidate = first.candidate.failedFirst;
      const feasible = {
        ...original,
        fewerFailedFirst: original.fewerFailedFirst || (baseline === 0 && candidate === 0),
      };
      const failed = Object.entries(feasible)
        .filter(([, ok]) => !ok)
        .map(([key]) => key);
      return {
        scenario,
        daily,
        original,
        failed,
        ...(scenario !== 'direct' && { failedFirst: { baseline, candidate, maximum: Math.max(0, baseline - 1) } }),
      };
    });
    const keys = Object.keys(rows[0].original) as (keyof Score['criteria'])[];
    const published = Object.fromEntries(keys.map((key) => [key, rows.every((r) => r.original[key])]));
    verify(score, published);
    verify(comparison, Object.fromEntries(keys.slice(0, 10).map((key) => [key, published[key]])));
    const failed = keys.filter((key) => rows.some((row) => row.failed.includes(key)));
    return {
      reference,
      publishedPassed: score.passed,
      publishedFailed: keys.filter((key) => !published[key]),
      criteria: { ...published, fewerFailedFirst: !failed.includes('fewerFailedFirst') },
      failed,
      passed: !failed.length,
      rows: rows.map(({ scenario, daily, failedFirst, failed }) => ({ scenario, daily, failedFirst, failed })),
    };
  });
  const inventory = ['screen', 'recheck'].flatMap((reference) =>
    cohorts.map((cohort) => {
      const { summary } = paired(audit, cohort);
      const select = ({ completedCycles, losingCycles, postFailureHours }: Audit['summary'][string]) => ({
        completedCycles,
        losingCycles,
        postFailureHours,
      });
      const baseline = select(summary[reference]),
        candidate = select(summary.sized);
      const failed: (keyof typeof candidate)[] = [];
      if (candidate.losingCycles > baseline.losingCycles) failed.push('losingCycles');
      if (candidate.postFailureHours > baseline.postFailureHours) failed.push('postFailureHours');
      if (cohort.scenario !== 'direct' && candidate.completedCycles <= baseline.completedCycles)
        failed.push('completedCycles');
      return { reference, ...cohort, baseline, candidate, failed, passed: !failed.length };
    })
  );
  return {
    candidate: 'sized',
    benchmarks,
    inventory,
    passed: benchmarks.every((r) => r.passed) && inventory.every((r) => r.passed),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(sizingVerdict(process.argv[2]), null, 2) + '\n');
}
