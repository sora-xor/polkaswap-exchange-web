// @vitest-environment node
/** Verify remapping with complete archived ledgers, including all paired bootstrap intervals. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { survivalComparison } from '../../../../scripts/bots/smart-survival-comparison';
import { MODES, type SurvivalMode } from '../../../../scripts/bots/smart-survival-validation';

type Evidence = Parameters<typeof survivalComparison>[1];
const read = (folder: string, file: string) => readFileSync('docs/reports/smart-' + folder + '/' + file, 'utf8');
const evidence = (folder: string): Evidence => ({
  grants: read(folder, 'grants.csv'),
  traces: JSON.parse(read(folder, 'fills.json')),
});
const archive = { wait: evidence('wait'), screen: evidence('unwind/screen'), recheck: evidence('recheck/recheck') };
const qualified = evidence('qualified/qualified');
const duplicate = (mode: SurvivalMode): Evidence => ({
  grants: qualified.grants.replaceAll(',qualified,', ',' + mode + ','),
  traces: qualified.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Survival fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces every archived Qualified comparison for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = survivalComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const)
        assert.equal(JSON.stringify(result[item], null, 2) + '\n', read('qualified/qualified', item + '.json'), item);
      assert(data.traces.every((t) => t.arm === mode));
      assert(data.grants.includes(',' + mode + ','));
    },
    30000
  );
  it('rejects crossed arms, incomplete pairs, changed controls and mismatched admission reviews', () => {
    const mode = 'survival';
    const data = duplicate(mode);
    const other = duplicate('survivalRate');
    const change = (grants: string) => survivalComparison(mode, { ...data, grants }, archive);
    assert.throws(() => change(other.grants), /Unexpected policy/);
    assert.throws(() => survivalComparison(mode, { ...data, traces: other.traces }, archive), /Unexpected trace arm/);
    assert.throws(() => change(data.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(data.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(
      () => change(data.grants.replace(',survival,accepted,', ',survival,changed,')),
      /Mismatched admission/
    );
  });
});
