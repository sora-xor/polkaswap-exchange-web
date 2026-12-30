/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, balanceValidation, type BalanceMode } from '../../../../../scripts/bots/smart-balance-validation';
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
] as const;

const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<BalanceMode, string>;
const report = balanceValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'balanceScreen', 'balanceFees', 'balance']);
assert.equal(report.columns, 100 * 10 * 4);
assert.equal(report.starts, 14);
assert.equal(new Set(report.trials).size, 100);
assert(report.trials.includes('split') && report.trials.includes('splitBoth'));
assert(report.sensitivity.every((row) => row.split !== row.splitBoth));
assert(report.matchingProfiles.some((g) => g.includes('remainder') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.remainder);
    assert.equal(block[mode].length, 40);
  }
}
// Only BalanceFees earns on the first disjoint start, once that start has cleared the embargo.
const gain = current.balanceFees.replaceAll('-0.1,-0.1,0.1,100,0,0,false,1,false', '0.1,0.1,0.02,40,2,0,false,0,false');
assert.notEqual(gain, current.balanceFees);
const changedFees = balanceValidation({ ...current, balanceFees: gain }, supplied);
assert(changedFees.chronology.folds.every((f) => f.selected === 'balanceFees' && f.trainingWorstGainXor === '0.1'));
assert(changedFees.sensitivity.every((block) => block.balanceFees.length === 40));
assert(!changedFees.matchingProfiles.some((g) => g.includes('remainder') && g.includes('balanceFees')));
assert.throws(
  () => balanceValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three balance modes/
);
const missing = { ...supplied };
Reflect.deleteProperty(missing, 'remainderSize');
assert.throws(() => balanceValidation(current, missing), /all 97 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => balanceValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
