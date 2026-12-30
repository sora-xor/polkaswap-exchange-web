// @vitest-environment node
/** Known-policy identity test. Duplicate Regime only here to check the new comparison slots. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { bidComparison, openingBid } from '../../../../scripts/bots/smart-bid-comparison';
import { tempoScorecard } from '../../../../scripts/bots/smart-tempo-scorecard';

const read = (arm: string, file: string) => readFileSync('docs/reports/smart-' + arm + '/' + file, 'utf8');
const regime = read('regime', 'grants.csv');
const duplicate = regime.replaceAll(',regime,', ',bid,');
type Trace = Parameters<typeof openingBid>[0][number];
const traces = (arm: string): Trace[] => JSON.parse(read(arm, 'fills.json'));

describe('Smart Bid comparison slots', () => {
  it('reproduces the archived paired bootstrap exactly when given the same outcomes', () => {
    const results = bidComparison(duplicate);
    const prior = JSON.parse(read('regime', 'comparison.json'));
    const openings = JSON.parse(read('regime', 'openings.json'));
    const scorecard = JSON.parse(read('regime', 'scorecard.json'));
    const copy = traces('regime')
      .map((t) => ({ ...t, arm: 'bid' }))
      .reverse();
    for (const name of ['wait', 'margin'] as const) {
      assert.deepEqual(results[name], prior[name]);
      const paired = openingBid(traces(name), copy);
      assert.deepEqual(paired, openings[name]);
      assert.deepEqual(tempoScorecard(results[name], paired), scorecard[name]);
    }
    assert.deepEqual(results.v22, prior.v22);
    for (const row of results.regime.rows) assert.deepEqual(row.baseline, row.candidate);
    const identical = openingBid(traces('regime'), copy);
    assert(
      identical.every((row) => row.starts.every((s) => JSON.stringify(s.baseline) === JSON.stringify(s.candidate)))
    );
    assert(copy.every((t) => t.arm === 'bid'));
  }, 30000);

  it('rejects changed controls, wrong arms, mismatched admissions and missing grants', () => {
    assert.throws(() => bidComparison(regime), /Unexpected arm/);
    assert.throws(
      () => bidComparison(duplicate.replace(',control,accepted,', ',control,changed,')),
      /Mismatched admission/
    );
    assert.throws(
      () => bidComparison(duplicate.replace(',control,accepted,', ',control,accepted,0')),
      /Different paired controls/
    );
    assert.throws(
      () => bidComparison(duplicate.trimEnd().split('\n').slice(0, -2).join('\n')),
      /Different paired controls/
    );
  });
  it('rejects mixed, reversed or incomplete traces', () => {
    const old = traces('regime');
    const copy = old.map((t) => ({ ...t, arm: 'bid' }));
    assert.throws(() => openingBid(copy, old), /Expected wait, margin or regime/);
    assert.throws(() => openingBid([copy[0], ...old.slice(1)], copy), /Expected wait, margin or regime/);
    assert.throws(() => openingBid(old, [old[0], ...copy.slice(1)]), /Unexpected trace arm/);
    assert.throws(
      () =>
        openingBid(
          old,
          copy.filter((t) => t.scenario !== 'delay')
        ),
      /Missing approved starts/
    );
  });
});
