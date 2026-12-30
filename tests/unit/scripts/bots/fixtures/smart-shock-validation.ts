/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, shockValidation, type ShockMode } from '../../../../../scripts/bots/smart-shock-validation';
import { previous, syntheticEvidence } from './smart-shock-family';

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<ShockMode, string>;
const report = shockValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'shockEntry', 'shockRisk', 'shock']);
assert.equal(report.columns, 70 * 10 * 4);
assert.equal(report.starts, 14);
assert(report.matchingProfiles.some((g) => g.includes('refresh') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.refresh);
    assert.equal(block[mode].length, 40);
  }
}
// Only ShockRisk earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.shockRisk.replaceAll('-0.1,-0.1,0.1,100,0,0,false,1,false', '0.1,0.1,0.02,40,2,0,false,0,false');
assert.notEqual(gain, current.shockRisk);
const changedRisk = shockValidation({ ...current, shockRisk: gain }, supplied);
assert(changedRisk.chronology.folds.every((f) => f.selected === 'shockRisk' && f.trainingWorstGainXor === '0.1'));
assert(changedRisk.sensitivity.every((block) => block.shockRisk.length === 40));
assert(!changedRisk.matchingProfiles.some((g) => g.includes('refresh') && g.includes('shockRisk')));
assert.throws(
  () => shockValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three shock modes/
);
assert.throws(() => shockValidation(current, {}), /all 67 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => shockValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
