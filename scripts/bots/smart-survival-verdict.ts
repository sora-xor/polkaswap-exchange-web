/**
 * Retain the Qualified promotion gate and extend its separate Screen diagnostic.
 * node --import tsx scripts/bots/smart-survival-verdict.ts STUDY > STUDY/verdict.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { qualifiedVerdict } from './smart-qualified-verdict';
import type { attributeSurvival } from './smart-survival-attribution';

type Audit = ReturnType<typeof attributeSurvival>[number];

/** A paid sale failure is a settled unsuccessful sale. A pending sale is neither a fill nor a failure. */
function sales(s: Audit['summary']['survival']) {
  const { failedBuys, failedSales, settledSaleAttempts, saleSubmissions, pendingSales } = s;
  assert(
    [failedBuys, failedSales, settledSaleAttempts, saleSubmissions, pendingSales].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    ),
    'Invalid sale counts'
  );
  assert(s.failedFirst <= failedBuys && pendingSales <= s.pending, 'Invalid purchase failures or pending sales');
  assert.equal(failedBuys + failedSales, s.failures, 'Inconsistent paid failures');
  assert.equal(settledSaleAttempts, s.completedCycles + s.partialSales + failedSales, 'Inconsistent settled sales');
  assert.equal(saleSubmissions, settledSaleAttempts + pendingSales, 'Inconsistent sale submissions');
  return { failedBuys, failedSales, settledSaleAttempts, saleSubmissions, pendingSales };
}

/** Pass only Survival into the frozen candidate slot. The previous Qualified treatment remains
 * a separate arm in attribution. No improvement measured by the diagnostic changes full.passed.
 */
export function survivalVerdict(root: string, read: (file: string, encoding: 'utf8') => string = readFileSync) {
  const audit: Audit[] = JSON.parse(read(join(root, 'attribution.json'), 'utf8'));
  const mapped = audit.map(({ scenario, daily, scheduled, accepted, summary }) => {
    const { survival, screen, recheck } = summary;
    assert(survival && screen && recheck, 'Expected Survival, Screen and Recheck attribution');
    return { scenario, daily, scheduled, accepted, summary: { qualified: survival, screen, recheck } };
  });
  const full = qualifiedVerdict(root, (path) => {
    if (path === join(root, 'attribution.json')) return JSON.stringify(mapped);
    if (path === join(root, 'qualified/scorecard.json')) return read(join(root, 'survival/scorecard.json'), 'utf8');
    assert.equal(path, join(root, 'qualified/comparison.json'), 'Unexpected verdict input');
    return read(join(root, 'survival/comparison.json'), 'utf8');
  });
  const rows = full.riskOnly.rows.map((row) => {
    const cohort = audit.find((r) => r.scenario === row.scenario && r.daily === row.daily);
    assert(cohort, 'Missing sale cohort');
    const baseline = { ...row.baseline, ...sales(cohort.summary.screen) };
    const candidate = { ...row.candidate, ...sales(cohort.summary.survival) };
    const delayed = row.scenario !== 'direct';
    const failed: (keyof typeof candidate)[] = [...row.failed];
    if (delayed && candidate.failedSales > baseline.failedSales) failed.push('failedSales');
    return {
      ...row,
      baseline,
      candidate,
      failed,
      passed: !failed.length,
      ...(delayed && { fewerFailedSales: candidate.failedSales < baseline.failedSales }),
    };
  });
  // Cash and sale counts may improve at different depths. Each gain must occur on a delayed disjoint row.
  const disjointSaleFailureReduction = rows.some((r) => !r.daily && r.fewerFailedSales);
  const riskOnly = {
    ...full.riskOnly,
    disjointSaleFailureReduction,
    rows,
    passed: full.riskOnly.passed && disjointSaleFailureReduction && rows.every((r) => r.passed),
  };
  return { ...full, candidate: 'survival', riskOnly };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected scored study directory');
  process.stdout.write(JSON.stringify(survivalVerdict(process.argv[2]), null, 2) + '\n');
}
