/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import {
  MODES,
  replacementValidation,
  type ReplacementMode,
} from '../../../../../scripts/bots/smart-replacement-validation';
import { previous as prior, syntheticEvidence } from './smart-relapse-family';

const previous = [
  ...prior,
  'relapseScreen',
  'relapseRisk',
  'relapse',
  'revisitScreen',
  'revisitOdds',
  'revisit',
  'retargetScreen',
  'retargetOdds',
  'retarget',
] as const;

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<ReplacementMode, string>;
const report = replacementValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'replacementScreen', 'replacementRisk', 'replacement']);
assert.equal(report.columns, 94 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 94);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(report.matchingProfiles.some((g) => g.includes('retarget') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.retarget);
    assert.equal(block[mode].length, 40);
  }
}
// Only ReplacementRisk earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.replacementRisk.replaceAll(
  '-0.1,-0.1,0.1,100,0,0,false,1,false',
  '0.1,0.1,0.02,40,2,0,false,0,false'
);
assert.notEqual(gain, current.replacementRisk);
const changedRisk = replacementValidation({ ...current, replacementRisk: gain }, supplied);
assert(changedRisk.chronology.folds.every((f) => f.selected === 'replacementRisk' && f.trainingWorstGainXor === '0.1'));
assert(changedRisk.sensitivity.every((block) => block.replacementRisk.length === 40));
assert(!changedRisk.matchingProfiles.some((g) => g.includes('retarget') && g.includes('replacementRisk')));
assert.throws(
  () => replacementValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three replacement modes/
);
const missing = { ...supplied };
Reflect.deleteProperty(missing, 'retargetOdds');
assert.throws(() => replacementValidation(current, missing), /all 91 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => replacementValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
