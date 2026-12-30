/** Shadow the frozen Window ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, jointValidation, type JointMode } from '../../../../../scripts/bots/smart-joint-validation';

const root = 'docs/reports/smart-window/';
const csv = readFileSync(root + 'window/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv.replaceAll(',window,', ',' + mode + ',')])) as Record<
  JointMode,
  string
>;
const report = jointValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 55 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('window') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.window, prior.sensitivity[i].window);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.window);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => jointValidation({ ...current, unexpected: csv } as typeof current), /all three joint modes/);
assert.throws(() => jointValidation(current, {}), /all 52 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => jointValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
