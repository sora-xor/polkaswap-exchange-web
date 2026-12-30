/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, deferValidation, type DeferMode } from '../../../../../scripts/bots/smart-defer-validation';
import { previous, syntheticEvidence } from './smart-defer-family';

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<DeferMode, string>;
const report = deferValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'deferEntry', 'deferRisk', 'defer']);
assert.equal(report.columns, 73 * 10 * 4);
assert.equal(report.starts, 14);
assert(report.matchingProfiles.some((g) => g.includes('shock') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.shock);
    assert.equal(block[mode].length, 40);
  }
}
// Only DeferRisk earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.deferRisk.replaceAll('-0.1,-0.1,0.1,100,0,0,false,1,false', '0.1,0.1,0.02,40,2,0,false,0,false');
assert.notEqual(gain, current.deferRisk);
const changedRisk = deferValidation({ ...current, deferRisk: gain }, supplied);
assert(changedRisk.chronology.folds.every((f) => f.selected === 'deferRisk' && f.trainingWorstGainXor === '0.1'));
assert(changedRisk.sensitivity.every((block) => block.deferRisk.length === 40));
assert(!changedRisk.matchingProfiles.some((g) => g.includes('shock') && g.includes('deferRisk')));
assert.throws(
  () => deferValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three defer modes/
);
assert.throws(() => deferValidation(current, {}), /all 70 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => deferValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
