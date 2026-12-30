/** Shadow the frozen Bid ledger in all three slots to exercise ties, duplicate profiles and shared controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODES, recheckValidation, type EntryMode } from '../../../../../scripts/bots/smart-recheck-validation';

const root = 'docs/reports/smart-bid/';
const csv = readFileSync(root + 'grants.csv', 'utf8');
const prior = JSON.parse(readFileSync(root + 'validation.json', 'utf8'));
const current = Object.fromEntries(MODES.map((mode) => [mode, csv.replaceAll(',bid,', ',' + mode + ',')])) as Record<
  EntryMode,
  string
>;
const report = recheckValidation(current);
assert.deepEqual(report.trials, [...prior.trials, ...MODES]);
assert.equal(report.columns, 34 * 10 * 4);
assert(report.matchingProfiles.some((g) => g.includes('bid') && MODES.every((mode) => g.includes(mode))));
assert.deepEqual(report.chronology.folds, prior.chronology.folds);
assert.equal(report.chronology.separationHours, 862);
assert.deepEqual(
  report.sensitivity.map((s) => s.length),
  [1, 2, 3, 4, 'panel']
);
for (const [i, block] of report.sensitivity.entries()) {
  assert.equal(block.assignments, 2 ** block.blockSizes.length);
  assert.deepEqual(block.bid, prior.sensitivity[i].bid);
  for (const mode of MODES) {
    assert.deepEqual(block[mode], block.bid);
    assert.equal(block[mode].length, 40);
  }
}
assert.throws(() => recheckValidation({ ...current, unexpected: csv } as typeof current), /all three entry modes/);
assert.throws(() => recheckValidation(current, {}), /all 31 previous comparators/);
for (const mode of MODES) {
  const changed = current[mode].replace(',control,accepted,0', ',control,accepted,1');
  assert.notEqual(changed, current[mode]);
  assert.throws(
    () => recheckValidation({ ...current, [mode]: changed }),
    new RegExp('Different v22 controls for ' + mode)
  );
}
