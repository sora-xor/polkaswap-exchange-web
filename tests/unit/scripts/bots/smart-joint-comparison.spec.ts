// @vitest-environment node
/** Verify remapping with complete archived ledgers, including all paired bootstrap intervals. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { jointComparison } from '../../../../scripts/bots/smart-joint-comparison';
import { MODES, type JointMode } from '../../../../scripts/bots/smart-joint-validation';

type Evidence = Parameters<typeof jointComparison>[1];
const read = (folder: string, file: string) => readFileSync('docs/reports/smart-' + folder + '/' + file, 'utf8');
const evidence = (folder: string): Evidence => ({
  grants: read(folder, 'grants.csv'),
  traces: JSON.parse(read(folder, 'fills.json')),
});
const archive = { wait: evidence('wait'), screen: evidence('unwind/screen'), recheck: evidence('recheck/recheck') };
const priorWindow = evidence('window/window');
const duplicate = (mode: JointMode): Evidence => ({
  grants: priorWindow.grants.replaceAll(',window,', ',' + mode + ','),
  traces: priorWindow.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Joint fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces every archived Window comparison for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = jointComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const)
        assert.equal(JSON.stringify(result[item], null, 2) + '\n', read('window/window', item + '.json'), item);
      assert(data.traces.every((t) => t.arm === mode));
      assert(data.grants.includes(',' + mode + ','));
    },
    30000
  );
  it('rejects crossed arms, incomplete pairs, changed controls and mismatched admission reviews', () => {
    const mode = 'joint';
    const data = duplicate(mode);
    const other = duplicate('jointCash');
    const change = (grants: string) => jointComparison(mode, { ...data, grants }, archive);
    assert.throws(() => change(other.grants), /Unexpected policy/);
    assert.throws(() => jointComparison(mode, { ...data, traces: other.traces }, archive), /Unexpected trace arm/);
    assert.throws(() => change(data.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(data.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(() => change(data.grants.replace(',joint,accepted,', ',joint,changed,')), /Mismatched admission/);
  });
});
