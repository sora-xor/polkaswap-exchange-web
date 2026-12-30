/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, calibrateValidation, type CalibrateMode } from '../../../../../scripts/bots/smart-calibrate-validation';
import { previous, syntheticEvidence } from './smart-calibrate-family';

/** Check the emitted groups directly to avoid expanding every earlier policy's mapped profile type. */
function profiles(report: unknown): readonly (readonly string[])[] {
  assert(report && typeof report === 'object' && 'matchingProfiles' in report);
  const { matchingProfiles } = report;
  assert(Array.isArray(matchingProfiles));
  for (const group of matchingProfiles) assert(Array.isArray(group) && group.every((name) => typeof name === 'string'));
  return matchingProfiles;
}

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<CalibrateMode, string>;
const report = calibrateValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'calibrateEntry', 'calibrateSale', 'calibrate']);
assert.equal(report.columns, 82 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 82);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(profiles(report).some((g) => g.includes('splitBoth') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.splitBoth);
    assert.equal(block[mode].length, 40);
  }
}
// Only CalibrateSale earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.calibrateSale.replaceAll(
  '-0.1,-0.1,0.1,100,0,0,false,1,false',
  '0.1,0.1,0.02,40,2,0,false,0,false'
);
assert.notEqual(gain, current.calibrateSale);
const changedSale = calibrateValidation({ ...current, calibrateSale: gain }, supplied);
assert(changedSale.chronology.folds.every((f) => f.selected === 'calibrateSale' && f.trainingWorstGainXor === '0.1'));
assert(changedSale.sensitivity.every((block) => block.calibrateSale.length === 40));
assert(!profiles(changedSale).some((g) => g.includes('splitBoth') && g.includes('calibrateSale')));
assert.throws(
  () => calibrateValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three calibrate modes/
);
assert.throws(() => calibrateValidation(current, {}), /all 79 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => calibrateValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
