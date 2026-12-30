/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import {
  MODES,
  lastchanceValidation,
  type LastchanceMode,
} from '../../../../../scripts/bots/smart-lastchance-validation';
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
  'replacementScreen',
  'replacementRisk',
  'replacement',
  'remainderScreen',
  'remainderSize',
  'remainder',
  'balanceScreen',
  'balanceFees',
  'balance',
  'resubmitScreen',
  'resubmitWait',
  'resubmit',
] as const;

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<LastchanceMode, string>;
const report = lastchanceValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'lastchanceScreen', 'lastchanceValue', 'lastchance']);
assert.equal(report.columns, 106 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 106);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(report.matchingProfiles.some((g) => g.includes('resubmit') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.resubmit);
    assert.equal(block[mode].length, 40);
  }
}
// Only lastchanceValue earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.lastchanceValue.replaceAll(
  '-0.1,-0.1,0.1,100,0,0,false,1,false',
  '0.1,0.1,0.02,40,2,0,false,0,false'
);
assert.notEqual(gain, current.lastchanceValue);
const changedValue = lastchanceValidation({ ...current, lastchanceValue: gain }, supplied);
assert(
  changedValue.chronology.folds.every((f) => f.selected === 'lastchanceValue' && f.trainingWorstGainXor === '0.1')
);
assert(changedValue.sensitivity.every((block) => block.lastchanceValue.length === 40));
assert(!changedValue.matchingProfiles.some((g) => g.includes('resubmit') && g.includes('lastchanceValue')));
assert.throws(
  () => lastchanceValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three lastchance modes/
);
const missing = { ...supplied };
Reflect.deleteProperty(missing, 'resubmitWait');
assert.throws(() => lastchanceValidation(current, missing), /all 103 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => lastchanceValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
