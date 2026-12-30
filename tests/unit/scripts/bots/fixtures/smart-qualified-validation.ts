/** Shadow the frozen Sized ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, qualifiedValidation, type QualifiedMode } from '../../../../../scripts/bots/smart-qualified-validation';

const root = 'docs/reports/smart-sizing/';
const csv = readFileSync(root + 'sized/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv.replaceAll(',sized,', ',' + mode + ',')])) as Record<
  QualifiedMode,
  string
>;
const report = qualifiedValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 43 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('sized') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.sized, prior.sensitivity[i].sized);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.sized);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(
  () => qualifiedValidation({ ...current, unexpected: csv } as typeof current),
  /all three qualified modes/
);
assert.throws(() => qualifiedValidation(current, {}), /all 40 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => qualifiedValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
