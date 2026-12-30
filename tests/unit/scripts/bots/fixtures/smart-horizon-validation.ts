/** Exercise the full family and all patch overlays on generated primary ledgers. */
import assert from 'node:assert/strict';
import { MODES, horizonValidation, type HorizonMode } from '../../../../../scripts/bots/smart-horizon-validation';
import { syntheticEvidence } from './smart-horizon-family';

const previous = [
  'cadence',
  'opportunity',
  'continuation',
  'speed',
  'opening',
  'opening/loss',
  'trapped',
  'recovery',
  'anchor',
  'timing',
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
  'patience',
  'resilience',
  'arrival',
  'tempo',
  'latency',
  'margin',
  'confirm',
  'wait',
  'retry',
  'expiry',
  'regime',
  'bid',
  'now',
  'hour',
  'recheck',
  'screen',
  'split',
  'unwind',
  'depthCap',
  'reliable',
  'sized',
  'qualifiedDepth',
  'qualifiedReliability',
  'qualified',
  'survivalRate',
  'survivalCost',
  'survival',
  'passageTime',
  'passageCost',
  'passage',
  'windowEntry',
  'windowExit',
  'window',
  'jointCash',
  'jointRisk',
  'joint',
  'reboundEntry',
  'reboundRetry',
  'rebound',
];
const csv = (arm: string) => syntheticEvidence(arm === 'opening/loss' ? 'opening' : arm, 1, true).grants;
const supplied = Object.fromEntries(previous.map((arm) => [arm, csv(arm)]));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv(mode)])) as Record<HorizonMode, string>;
const report = horizonValidation(current, supplied);
assert.deepEqual(report.trials, [...previous, 'horizonEntry', 'horizonExit', 'horizon']);
assert.equal(report.columns, 61 * 10 * 4);
assert.equal(report.starts, 14);
assert(report.matchingProfiles.some((g) => g.includes('rebound') && MODES.every((mode) => g.includes(mode))));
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
    assert.deepEqual(block[mode], block.rebound);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(
  () => horizonValidation({ ...current, unexpected: '' } as typeof current, supplied),
  /all three horizon modes/
);
assert.throws(() => horizonValidation(current, {}), /all 58 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => horizonValidation({ ...current, [mode]: changed }, supplied),
    new RegExp('Different v22 controls for ' + mode)
  );
}
