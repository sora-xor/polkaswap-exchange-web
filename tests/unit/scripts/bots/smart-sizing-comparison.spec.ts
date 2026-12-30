// @vitest-environment node
/** Duplicate the previous Screen policy in each slot to catch accidental relabeling or changed comparisons. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { sizingComparison } from '../../../../scripts/bots/smart-sizing-comparison';
import { MODES, type SizingMode } from '../../../../scripts/bots/smart-sizing-validation';

type Evidence = Parameters<typeof sizingComparison>[1];
const read = (arm: string, file: string) =>
  readFileSync(
    'docs/reports/smart-' +
      (arm === 'screen' ? 'unwind/screen' : arm === 'recheck' ? 'recheck/recheck' : arm) +
      '/' +
      file,
    'utf8'
  );
const evidence = (arm: string): Evidence => ({
  grants: read(arm, 'grants.csv'),
  traces: JSON.parse(read(arm, 'fills.json')),
});
const archive = { wait: evidence('wait'), recheck: evidence('recheck'), screen: evidence('screen') };
const duplicate = (mode: SizingMode): Evidence => ({
  grants: archive.screen.grants.replaceAll(',screen,', ',' + mode + ','),
  traces: archive.screen.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Sizing fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces archived comparisons for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = sizingComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const) {
        const prior = JSON.parse(read('screen', item + '.json'));
        assert.deepEqual(result[item].wait, prior.wait);
        assert.deepEqual(result[item].recheck, prior.recheck);
      }
      for (const row of result.comparison.screen.rows) assert.deepEqual(row.baseline, row.candidate);
      const resampled = result.comparison.screen.rows.filter((r) => r.bootstrap);
      assert.deepEqual(
        resampled.map((r) => r.scenario),
        ['direct', 'delay', 'delayHalf']
      );
      for (const row of resampled) {
        assert(!row.daily);
        assert.deepEqual(
          row.bootstrap!.map((b) => b.blockLength),
          [1, 2, 3, 4]
        );
        for (const b of row.bootstrap!) {
          assert.equal(b.draws, 10000);
          assert.deepEqual([b.meanCashReturn.p025, b.meanCashReturn.p50, b.meanCashReturn.p975], [0, 0, 0]);
        }
      }
      for (const row of result.openings.screen)
        for (const start of row.starts) assert.deepEqual(start.baseline, start.candidate);
      assert(data.traces.every((t) => t.arm === mode));
    },
    30000
  );
  it('rejects mixed traces, mislabeled policy rows, missing pairs and different grant reviews', () => {
    const next = duplicate('reliable');
    const other = duplicate('depthCap');
    assert.throws(() => sizingComparison('reliable', other, archive), /Unexpected policy/);
    assert.throws(
      () => sizingComparison('reliable', { ...next, traces: other.traces }, archive),
      /Unexpected trace arm/
    );
    assert.throws(() => sizingComparison('reliable', next, { ...archive, screen: archive.wait }), /Unexpected policy/);
    const change = (grants: string) => sizingComparison('reliable', { ...next, grants }, archive);
    assert.throws(() => change(next.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(next.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(
      () => change(next.grants.replace(',reliable,accepted,', ',reliable,changed,')),
      /Mismatched admission/
    );
  });
});
