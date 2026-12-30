/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, revisitValidation, type RevisitMode } from '../../../../../scripts/bots/smart-revisit-validation';
import { previous as prior, syntheticEvidence } from './smart-relapse-family';

const previous = [...prior, 'relapseScreen', 'relapseRisk', 'relapse'] as const;

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<RevisitMode, string>;
const report = revisitValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'revisitScreen', 'revisitOdds', 'revisit']);
assert.equal(report.columns, 88 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 88);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(report.matchingProfiles.some((g) => g.includes('relapse') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.relapse);
    assert.equal(block[mode].length, 40);
  }
}
// Only RevisitOdds earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.revisitOdds.replaceAll('-0.1,-0.1,0.1,100,0,0,false,1,false', '0.1,0.1,0.02,40,2,0,false,0,false');
assert.notEqual(gain, current.revisitOdds);
const changedOdds = revisitValidation({ ...current, revisitOdds: gain }, supplied);
assert(changedOdds.chronology.folds.every((f) => f.selected === 'revisitOdds' && f.trainingWorstGainXor === '0.1'));
assert(changedOdds.sensitivity.every((block) => block.revisitOdds.length === 40));
assert(!changedOdds.matchingProfiles.some((g) => g.includes('relapse') && g.includes('revisitOdds')));
assert.throws(
  () => revisitValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three revisit modes/
);
const missing = { ...supplied };
Reflect.deleteProperty(missing, 'relapseRisk');
assert.throws(() => revisitValidation(current, missing), /all 85 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => revisitValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
