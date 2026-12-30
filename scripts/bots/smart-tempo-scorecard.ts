/**
 * Reconcile Tempo openings with each paired development ledger after the study.
 * node --import tsx scripts/bots/smart-tempo-scorecard.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { timingScorecard } from './smart-arrival-scorecard';
import type { openingTempo, tempoComparison } from './smart-tempo-comparison';

type Paired = ReturnType<typeof tempoComparison>;
type Openings = ReturnType<typeof openingTempo>;
type TimingRow = ReturnType<typeof timingScorecard>['rows'][number];
type Risk = Pick<TimingRow['candidate'], 'allFailures' | 'worstBps'>;
type Cohort = Pick<TimingRow, 'scenario' | 'daily'> & { baseline: Risk; candidate: Risk };

/** Require improvement separately for each delay and calendar. Count every paid failure on immediate execution. */
export function tempoCriteria(rows: readonly Cohort[]) {
  assert.equal(rows.length, 6);
  for (const scenario of ['direct', 'delay', 'delayHalf']) {
    for (const daily of [false, true]) {
      assert.equal(
        rows.filter((r) => r.scenario === scenario && r.daily === daily).length,
        1,
        'Missing or repeated cohort'
      );
    }
  }
  for (const row of rows) {
    for (const { allFailures, worstBps } of [row.baseline, row.candidate]) {
      assert(Number.isSafeInteger(allFailures) && allFailures >= 0);
      assert(Number.isSafeInteger(worstBps) && worstBps >= 0 && worstBps <= 10000);
    }
  }
  return {
    lowerDrawdown: rows.filter((r) => r.scenario !== 'direct').every((r) => r.candidate.worstBps < r.baseline.worstBps),
    directFailures: rows
      .filter((r) => r.scenario === 'direct')
      .every((r) => r.candidate.allFailures <= r.baseline.allFailures),
  };
}

/** Preserve all Arrival requirements, including first-bid failures and idle starts. */
export function tempoScorecard(comparison: Paired['arrival'], openings: Openings) {
  const prior = timingScorecard(comparison, openings);
  const criteria = { ...prior.criteria, ...tempoCriteria(prior.rows) };
  return { criteria, passed: Object.values(criteria).every(Boolean), rows: prior.rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  const root = 'docs/reports/smart-tempo/';
  const comparisons: Paired = JSON.parse(readFileSync(root + 'comparison.json', 'utf8'));
  const openings: Record<'arrival' | 'resilience', Openings> = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
  const results = Object.fromEntries(
    (['arrival', 'resilience'] as const).map((k) => [k, tempoScorecard(comparisons[k], openings[k])])
  );
  process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}
