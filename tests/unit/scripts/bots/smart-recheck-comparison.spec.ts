// @vitest-environment node
/** Duplicate the previous Bid policy in each slot to catch accidental relabeling or changed comparisons. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { recheckComparison } from '../../../../scripts/bots/smart-recheck-comparison';
import { MODES, type EntryMode } from '../../../../scripts/bots/smart-recheck-validation';

type Evidence = Parameters<typeof recheckComparison>[1];
const read = (arm: string, file: string) => readFileSync('docs/reports/smart-' + arm + '/' + file, 'utf8');
const evidence = (arm: string): Evidence => ({
  grants: read(arm, 'grants.csv'),
  traces: JSON.parse(read(arm, 'fills.json')),
});
const archive = { wait: evidence('wait'), margin: evidence('margin'), bid: evidence('bid') };
const duplicate = (mode: EntryMode): Evidence => ({
  grants: archive.bid.grants.replaceAll(',bid,', ',' + mode + ','),
  traces: archive.bid.traces.map((t) => ({ ...t, arm: mode })).reverse(),
});

describe('Smart Recheck fixed comparison slots', () => {
  it.each(MODES)(
    'reproduces archived comparisons for identical %s outcomes',
    (mode) => {
      const data = duplicate(mode);
      const result = recheckComparison(mode, data, archive);
      for (const item of ['comparison', 'openings', 'scorecard'] as const) {
        const prior = JSON.parse(read('bid', item + '.json'));
        assert.deepEqual(result[item].wait, prior.wait);
        assert.deepEqual(result[item].margin, prior.margin);
      }
      for (const row of result.comparison.bid.rows) assert.deepEqual(row.baseline, row.candidate);
      for (const row of result.openings.bid)
        for (const start of row.starts) assert.deepEqual(start.baseline, start.candidate);
      assert(data.traces.every((t) => t.arm === mode));
    },
    30000
  );
  it('rejects mixed traces, mislabeled policy rows, missing pairs and different grant reviews', () => {
    const next = duplicate('hour');
    const other = duplicate('now');
    assert.throws(() => recheckComparison('hour', other, archive), /Unexpected policy/);
    assert.throws(() => recheckComparison('hour', { ...next, traces: other.traces }, archive), /Unexpected trace arm/);
    assert.throws(() => recheckComparison('hour', next, { ...archive, bid: archive.wait }), /Unexpected policy/);
    const change = (grants: string) => recheckComparison('hour', { ...next, grants }, archive);
    assert.throws(() => change(next.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(next.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(() => change(next.grants.replace(',hour,accepted,', ',hour,changed,')), /Mismatched admission/);
  });
});
