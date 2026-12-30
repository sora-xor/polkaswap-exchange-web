/** Shadow the frozen Survival ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, passageValidation, type PassageMode } from '../../../../../scripts/bots/smart-passage-validation';

const root = 'docs/reports/smart-survival/';
const csv = readFileSync(root + 'survival/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(
  MODES.map((mode) => [mode, csv.replaceAll(',survival,', ',' + mode + ',')])
) as Record<PassageMode, string>;
const report = passageValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 49 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('survival') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.survival, prior.sensitivity[i].survival);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.survival);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => passageValidation({ ...current, unexpected: csv } as typeof current), /all three passage modes/);
assert.throws(() => passageValidation(current, {}), /all 46 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => passageValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
