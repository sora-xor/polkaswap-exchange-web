// @vitest-environment node
/** Duplicate the previous Recheck policy in each slot to catch accidental relabeling or changed comparisons. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { unwindComparison } from '../../../../scripts/bots/smart-unwind-comparison';
import { MODES, type UnwindMode } from '../../../../scripts/bots/smart-unwind-validation';

type Evidence = Parameters<typeof unwindComparison>[1];
const read = (arm: string, file: string) =>
  readFileSync('docs/reports/smart-' + (arm === 'recheck' ? 'recheck/recheck' : arm) + '/' + file, 'utf8');
const evidence = (arm: string): Evidence => ({
  grants: read(arm, 'grants.csv'),
  traces: JSON.parse(read(arm, 'fills.json')),
});
const archive = { wait: evidence('wait'), margin: evidence('margin'), recheck: evidence('recheck') };
const duplicate = (mode: UnwindMode): Evidence => ({
  grants: archive.recheck.grants.replaceAll(',recheck,', ',' + mode + ','),
  traces: archive.recheck.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Unwind fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces archived comparisons for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = unwindComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const) {
        const prior = JSON.parse(read('recheck', item + '.json'));
        assert.deepEqual(result[item].wait, prior.wait);
        assert.deepEqual(result[item].margin, prior.margin);
      }
      for (const row of result.comparison.recheck.rows) assert.deepEqual(row.baseline, row.candidate);
      for (const row of result.openings.recheck)
        for (const start of row.starts) assert.deepEqual(start.baseline, start.candidate);
      assert(data.traces.every((t) => t.arm === mode));
    },
    30000
  );
  it('rejects mixed traces, mislabeled policy rows, missing pairs and different grant reviews', () => {
    const next = duplicate('split');
    const other = duplicate('screen');
    assert.throws(() => unwindComparison('split', other, archive), /Unexpected policy/);
    assert.throws(() => unwindComparison('split', { ...next, traces: other.traces }, archive), /Unexpected trace arm/);
    assert.throws(() => unwindComparison('split', next, { ...archive, recheck: archive.wait }), /Unexpected policy/);
    const change = (grants: string) => unwindComparison('split', { ...next, grants }, archive);
    assert.throws(() => change(next.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(next.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(() => change(next.grants.replace(',split,accepted,', ',split,changed,')), /Mismatched admission/);
  });
});
