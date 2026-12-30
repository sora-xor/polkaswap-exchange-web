/** Shadow the frozen Passage ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, windowValidation, type WindowMode } from '../../../../../scripts/bots/smart-window-validation';

const root = 'docs/reports/smart-passage/';
const csv = readFileSync(root + 'passage/grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(
  MODES.map((mode) => [mode, csv.replaceAll(',passage,', ',' + mode + ',')])
) as Record<WindowMode, string>;
const report = windowValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 52 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('passage') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.passage, prior.sensitivity[i].passage);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.passage);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => windowValidation({ ...current, unexpected: csv } as typeof current), /all three window modes/);
assert.throws(() => windowValidation(current, {}), /all 49 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => windowValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
