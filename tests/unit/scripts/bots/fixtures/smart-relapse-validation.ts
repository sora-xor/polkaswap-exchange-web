/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, relapseValidation, type RelapseMode } from '../../../../../scripts/bots/smart-relapse-validation';
import { previous, syntheticEvidence } from './smart-relapse-family';

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<RelapseMode, string>;
const report = relapseValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'relapseScreen', 'relapseRisk', 'relapse']);
assert.equal(report.columns, 85 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 85);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(report.matchingProfiles.some((g) => g.includes('calibrate') && MODES.every((mode) => g.includes(mode))));
assert.equal(report.chronology.separationHours, 862);
assert.equal(report.chronology.folds.length, 11);
assert(report.chronology.folds.every((f) => f.selected === 'v22'));
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const block of report.sensitivity) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.calibrate);
    assert.equal(block[mode].length, 40);
  }
}
// Only RelapseRisk earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.relapseRisk.replaceAll('-0.1,-0.1,0.1,100,0,0,false,1,false', '0.1,0.1,0.02,40,2,0,false,0,false');
assert.notEqual(gain, current.relapseRisk);
const changedRisk = relapseValidation({ ...current, relapseRisk: gain }, supplied);
assert(changedRisk.chronology.folds.every((f) => f.selected === 'relapseRisk' && f.trainingWorstGainXor === '0.1'));
assert(changedRisk.sensitivity.every((block) => block.relapseRisk.length === 40));
assert(!changedRisk.matchingProfiles.some((g) => g.includes('calibrate') && g.includes('relapseRisk')));
assert.throws(
  () => relapseValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three relapse modes/
);
assert.throws(() => relapseValidation(current, {}), /all 82 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => relapseValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
