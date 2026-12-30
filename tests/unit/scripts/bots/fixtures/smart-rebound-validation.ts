/** Shadow the frozen Joint ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, reboundValidation, type ReboundMode } from '../../../../../scripts/bots/smart-rebound-validation';

const root = 'docs/reports/smart-joint/';
const csv = readFileSync(root + 'joint/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv.replaceAll(',joint,', ',' + mode + ',')])) as Record<
  ReboundMode,
  string
>;
const report = reboundValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 58 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('joint') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.joint, prior.sensitivity[i].joint);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.joint);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => reboundValidation({ ...current, unexpected: csv } as typeof current), /all three rebound modes/);
assert.throws(() => reboundValidation(current, {}), /all 55 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => reboundValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
