/** Shadow the frozen Qualified ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, survivalValidation, type SurvivalMode } from '../../../../../scripts/bots/smart-survival-validation';

const root = 'docs/reports/smart-qualified/';
const csv = readFileSync(root + 'qualified/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(
  MODES.map((mode) => [mode, csv.replaceAll(',qualified,', ',' + mode + ',')])
) as Record<SurvivalMode, string>;
const report = survivalValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 46 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('qualified') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.qualified, prior.sensitivity[i].qualified);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.qualified);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => survivalValidation({ ...current, unexpected: csv } as typeof current), /all three survival modes/);
assert.throws(() => survivalValidation(current, {}), /all 43 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => survivalValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
