/** Shadow the frozen Screen ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, sizingValidation, type SizingMode } from '../../../../../scripts/bots/smart-sizing-validation';

const root = 'docs/reports/smart-unwind/';
const csv = readFileSync(root + 'screen/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv.replaceAll(',screen,', ',' + mode + ',')])) as Record<
  SizingMode,
  string
>;
const report = sizingValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 40 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('screen') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.screen, prior.sensitivity[i].screen);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.screen);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => sizingValidation({ ...current, unexpected: csv } as typeof current), /all three sizing modes/);
assert.throws(() => sizingValidation(current, {}), /all 37 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => sizingValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
