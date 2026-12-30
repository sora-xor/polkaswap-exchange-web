// @vitest-environment node
/** Compare generated outcomes in memory, including all 3,064 control pairs and the actual bootstrap scorer. */
import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { compareReplays, replacementComparison } from '../../../../scripts/bots/smart-replacement-comparison';
import { MODES } from '../../../../scripts/bots/smart-replacement-validation';
import { syntheticEvidence } from './fixtures/smart-relapse-family';

const virtual = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs', () => ({
  readFileSync: (path: string) => {
    if (!virtual.has(path)) throw Error('Missing generated fixture ' + path);
    return virtual.get(path);
  },
  writeFileSync: (path: string, content: string, { flag }: { flag: string }) => {
    if (flag !== 'wx' || virtual.has(path)) throw Error('Unexpected overwrite');
    virtual.set(path, content);
  },
}));
vi.mock('../../../../scripts/bots/smart-replacement-ledger', () => ({
  replacementSources: () => ({ source: 'synthetic' }),
}));
vi.mock('../../../../scripts/bots/smart-sizing-ledger', () => ({}));
vi.mock('../../../../scripts/bots/smart-replacement-validation', () => ({
  MODES: ['replacementScreen', 'replacementRisk', 'replacement'],
  replacementValidation: (grants: Record<string, string>) => Object.keys(grants),
}));
vi.mock('../../../../scripts/bots/smart-opportunity-ledger', () => ({
  verifyOpportunityControls: (grants: string) => {
    const controls = (csv: string) =>
      csv
        .trimEnd()
        .split('\n')
        .filter((_, i) => i % 2);
    const actual = controls(grants);
    assert.equal(actual.length, 3064);
    assert.deepEqual(actual, controls(archive.wait.grants), 'Different control');
  },
}));

const archive = {
  wait: syntheticEvidence('wait', 1),
  screen: syntheticEvidence('screen', 2),
  recheck: syntheticEvidence('recheck', 3),
};
const read = (name: string) => JSON.parse(virtual.get(name + '.json')!);
const put = (base: string, data: ReturnType<typeof syntheticEvidence>) => {
  virtual.set(base + '/grants.csv', data.grants);
  virtual.set(base + '/fills.json', JSON.stringify([...data.traces].reverse()));
};

describe('Smart Replacement paired scoring', () => {
  it('waits for a complete shared manifest, then preserves reference slots, failure costs and primary bootstraps', () => {
    put('docs/reports/smart-wait', archive.wait);
    put('docs/reports/smart-unwind/screen', archive.screen);
    put('docs/reports/smart-recheck/recheck', archive.recheck);
    for (const [i, mode] of MODES.entries()) {
      const base = 'study/' + mode;
      put(base, syntheticEvidence(mode, i + 2));
      virtual.set(base + '/summary.json', JSON.stringify({ files: { source: 'synthetic' }, [mode]: true }));
    }
    const summary = 'study/replacement/summary.json';
    const original = virtual.get(summary)!;
    virtual.set(summary, original.replace('synthetic', 'changed'));
    assert.throws(() => compareReplays('study'), /same frozen inputs/);
    assert(!virtual.has('study/replacementScreen/scorecard.json'));
    virtual.set(summary, original);
    compareReplays('study');
    assert.deepEqual(read('study/validation'), MODES);
    for (const [i, mode] of MODES.entries()) {
      const base = 'study/' + mode + '/';
      const comparison: ReturnType<typeof replacementComparison>['comparison'] = read(base + 'comparison');
      const scorecard: ReturnType<typeof replacementComparison>['scorecard'] = read(base + 'scorecard');
      assert.deepEqual(Object.keys(scorecard), Object.keys(archive));
      assert.deepEqual(Object.keys(read(base + 'openings')), Object.keys(archive));
      for (const [ref, failures] of [
        ['wait', 1],
        ['screen', 2],
        ['recheck', 3],
        ['v22', 0],
      ] as const) {
        const { rows } = comparison[ref];
        assert.equal(rows.length, 6);
        for (const row of rows) {
          assert.equal(row.baseline.failures, failures);
          assert.equal(row.candidate.feeOnly, i + 2);
          assert.equal(row.candidate.totalCashXor, '-0.' + (i + 2));
          assert.equal(row.accepted, row.daily ? 117 : 10);
          if (!row.daily && (ref === 'wait' || ref === 'screen')) {
            assert.deepEqual(
              row.bootstrap?.map((b) => b.blockLength),
              [1, 2, 3, 4]
            );
            assert(row.bootstrap?.every((b) => b.draws === 10000));
          } else assert(!row.bootstrap);
        }
        if (ref !== 'v22') {
          assert.equal(scorecard[ref].passed, false);
          assert(
            scorecard[ref].rows.every(
              (r) => r.candidate.failedFirst === i + 2 && r.candidate.idle === r.accepted - i - 2
            )
          );
        }
      }
    }
  }, 60000);
  it('rejects crossed arms, incomplete pairs, changed controls and mismatched admission reviews', () => {
    const data = syntheticEvidence('replacement');
    const other = syntheticEvidence('replacementScreen');
    const change = (grants: string) => replacementComparison('replacement', { ...data, grants }, archive);
    assert.throws(() => change(other.grants), /Unexpected policy/);
    assert.throws(() => change(syntheticEvidence('retarget').grants), /Unexpected policy/);
    assert.throws(() => change(syntheticEvidence('next').grants), /Unexpected policy/);
    assert.throws(
      () => replacementComparison('replacement', { ...data, traces: other.traces }, archive),
      /Unexpected trace arm/
    );
    assert.throws(() => change(data.grants.trimEnd().split('\n').slice(0, -2).join('\n')));
    assert.throws(() => change(data.grants.replace(',control,accepted,', ',control,accepted,0')), /Different control/);
    assert.throws(
      () => change(data.grants.replace(',replacement,accepted,', ',replacement,changed,')),
      /Mismatched admission/
    );
  });
});
