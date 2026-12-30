/** Shadow the frozen Recheck ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, unwindValidation, type UnwindMode } from '../../../../../scripts/bots/smart-unwind-validation';

const root = 'docs/reports/smart-recheck/';
const csv = readFileSync(root + 'recheck/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(
  MODES.map((mode) => [mode, csv.replaceAll(',recheck,', ',' + mode + ',')])
) as Record<UnwindMode, string>;
const report = unwindValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 37 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('recheck') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.recheck, prior.sensitivity[i].recheck);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.recheck);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => unwindValidation({ ...current, unexpected: csv } as typeof current), /all three unwind modes/);
assert.throws(() => unwindValidation(current, {}), /all 34 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => unwindValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
