/**
 * Reconcile opening timing with the paired post-fee outcomes after the study.
 * node --import tsx scripts/bots/smart-arrival-scorecard.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { arrivalComparison, openingArrivals } from './smart-arrival-comparison';

type Paired = ReturnType<typeof arrivalComparison>['resilience'];
type Openings = ReturnType<typeof openingArrivals>;

/** Fewer paid bids and less inactivity have to hold in both delays and both calendars. */
export function timingScorecard(comparison: Paired, openings: Openings) {
  assert.equal(comparison.rows.length, 6);
  assert.equal(openings.length, 6);
  const rows = comparison.rows.map((r) => {
    const paired = openings.filter((o) => o.scenario === r.scenario && o.daily === r.daily);
    assert.equal(paired.length, 1);
    const { starts, accepted } = paired[0];
    assert(accepted === r.accepted && accepted === starts.length);
    const summarize = (key: 'baseline' | 'candidate') => {
      const attempts = starts.map((s) => s[key]);
      const total = r[key];
      const idle = attempts.filter((t) => t.outcome === 'idle').length;
      const stale = attempts.filter((t) => t.outcome === 'failed');
      const filled = attempts.filter((t) => t.outcome === 'filled').length;
      assert.equal(idle, total.idle);
      assert.equal(attempts.filter((t) => t.purchase).length, total.filledStarts);
      const failedHours = new Set(stale.map((t) => t.bid!.at)).size;
      return {
        idle,
        failedFirst: stale.length,
        filledFirst: filled,
        failedHours,
        settledFirst: filled + stale.length,
        allFills: total.fills,
        allFailures: total.failures,
        allSettled: total.attempts,
        worstBps: total.worstBps,
        cashXor: total.meanCashXor,
        markedXor: total.meanMarkedXor,
      };
    };
    return {
      scenario: r.scenario,
      daily: r.daily,
      accepted,
      baseline: summarize('baseline'),
      candidate: summarize('candidate'),
    };
  });
  assert.equal(new Set(rows.map((row) => [row.scenario, row.daily].join())).size, 6);
  const delayed = rows.filter((r) => r.scenario !== 'direct');
  const criteria = {
    ...comparison.criteria,
    fewerIdle: delayed.every((r) => r.candidate.idle < r.baseline.idle),
    fewerFailedFirst: delayed.every((r) => r.candidate.failedFirst < r.baseline.failedFirst),
  };
  return { criteria, passed: Object.values(criteria).every(Boolean), rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  const root = 'docs/reports/smart-arrival/';
  const comparisons: ReturnType<typeof arrivalComparison> = JSON.parse(readFileSync(root + 'comparison.json', 'utf8'));
  const openings: Record<'resilience' | 'patience', Openings> = JSON.parse(
    readFileSync(root + 'openings.json', 'utf8')
  );
  const results = Object.fromEntries(
    (['resilience', 'patience'] as const).map((k) => [k, timingScorecard(comparisons[k], openings[k])])
  );
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}
