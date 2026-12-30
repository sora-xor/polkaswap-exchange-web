// @vitest-environment node
/** Verify remapping with complete archived ledgers, including all paired bootstrap intervals. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { qualifiedComparison } from '../../../../scripts/bots/smart-qualified-comparison';
import { MODES, type QualifiedMode } from '../../../../scripts/bots/smart-qualified-validation';

type Evidence = Parameters<typeof qualifiedComparison>[1];
const read = (folder: string, file: string) => readFileSync('docs/reports/smart-' + folder + '/' + file, 'utf8');
const evidence = (folder: string): Evidence => ({
  grants: read(folder, 'grants.csv'),
  traces: JSON.parse(read(folder, 'fills.json')),
});
const archive = { wait: evidence('wait'), screen: evidence('unwind/screen'), recheck: evidence('recheck/recheck') };
const sized = evidence('sizing/sized');
const duplicate = (mode: QualifiedMode): Evidence => ({
  grants: sized.grants.replaceAll(',sized,', ',' + mode + ','),
  traces: sized.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Qualified fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces every archived Sized comparison for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = qualifiedComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const)
        assert.equal(JSON.stringify(result[item], null, 2) + '\n', read('sizing/sized', item + '.json'), item);
      assert(data.traces.every((t) => t.arm === mode));
      assert(data.grants.includes(',' + mode + ','));
    },
    30000
  );
  it('rejects crossed arms, incomplete pairs, changed controls and mismatched admission reviews', () => {
    const mode = 'qualified';
    const data = duplicate(mode);
    const other = duplicate('qualifiedDepth');
    const change = (grants: string) => qualifiedComparison(mode, { ...data, grants }, archive);
    assert.throws(() => change(other.grants), /Unexpected policy/);
    assert.throws(() => qualifiedComparison(mode, { ...data, traces: other.traces }, archive), /Unexpected trace arm/);
    assert.throws(() => change(data.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(data.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(
      () => change(data.grants.replace(',qualified,accepted,', ',qualified,changed,')),
      /Mismatched admission/
    );
  });
});
