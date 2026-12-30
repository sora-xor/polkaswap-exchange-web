// @vitest-environment node
/** Synthetic, paired panels only. The tsx subprocess receives every comparator via stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';
import type { timingFamily } from '../../../../scripts/bots/smart-timing-family';

const clocks = ['direct', 'delay', 'half', 'quarter', 'fees', 'thin', 'delayHalf', 'failure', 'delayHeadroom', 'mixed'];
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
];
const extra = [
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
] as const;
const heading =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Make 13 consecutive starts and one separated panel with the same controls for every policy. */
function fixture(gain: (trial: string, scenario: string, start: number) => string, refusal?: number) {
  const make = (trial: string) => {
    const lines = [heading];
    for (let i = 0; i < 14; i++) {
      const date = new Date((i * 336 + (i === 13 ? 526 : 0)) * 3_600_000).toISOString();
      const review = i === refusal ? 'impact-limit' : 'accepted';
      const arm = trial === 'opening/loss' ? 'opening' : trial;
      for (const scenario of clocks) {
        const prefix = [date, i === 13 ? 'late' : 'early', '0', scenario].join(',');
        const amount = i === refusal ? '0' : gain(trial, scenario, i);
        lines.push([prefix, 'control', review, '0,0,0,0,0,0,false,0,false'].join(','));
        lines.push([prefix, arm, review, amount, amount, '0,0,0,0,false,0,false'].join(','));
      }
    }
    return lines.join('\n') + '\n';
  };
  return {
    supplied: Object.fromEntries(extra.map((name) => [name, make(name)])),
    previous: Object.fromEntries(previous.map((name) => [name, make(name)])),
  };
}

/** Load the isolated ledger overlay under tsx, independently of Vitest's module loader. */
function validate(input: ReturnType<typeof fixture>): ReturnType<typeof timingFamily> {
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-timing-family.ts'], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(output);
}

describe('Smart supplementary component comparisons', () => {
  it('keeps timing before component ties and waits for the first strict gain to clear the embargo', () => {
    const result = validate(
      fixture((trial, clock, i) => {
        if (trial === 'timing') return '1';
        if (trial === 'nativeNow' || trial === 'ruleNow') return i < 5 ? '1' : '2';
        if (trial === 'costBoth') return clock === 'delayHalf' ? '-1' : '9';
        return '0';
      }, 1)
    );
    assert.deepEqual(result.trials, [...previous, ...extra]);
    assert.equal(result.columns, 760);
    assert.equal(result.starts, 14);
    assert(result.matchingProfiles.some((names) => names.join(',') === 'nativeNow,ruleNow'));
    const { folds, separationHours, allEligible, lastFour } = result.chronology;
    assert.equal(separationHours, 862);
    assert.equal(folds.length, 11);
    assert.deepEqual([folds[1].train, folds[1].accepted], [2, 1]);
    assert.equal(folds.at(-1)?.gapHours, 24);
    for (const f of folds) assert.equal(f.selected, f.index < 8 ? 'timing' : 'nativeNow');
    assert.equal(allEligible[0].selected.meanCashXor, '1.545454545454545454');
    assert.equal(allEligible[0].timing.meanCashXor, '1');
    assert.equal(allEligible[0].ruleNow.meanCashXor, '1.818181818181818181');
    assert.equal(lastFour[0].nativeNow.meanCashXor, '2');
    for (const row of [...allEligible, ...lastFour]) for (const arm of extra) assert(row[arm]);
  });
  it('shares one maximum over the original and supplementary comparisons at each block length', () => {
    const result = validate(
      fixture((trial, clock) => {
        if (trial === 'timing' && clock === 'direct') return '0.000000000000000001';
        if (trial === 'anchorNow' && clock === 'delayHalf') return '-1';
        if (trial === 'nativeBoth' && clock === 'direct') return '1';
        return '0';
      })
    );
    assert.deepEqual(
      result.sensitivity.map((s) => s.length),
      [1, 2, 3, 4, 'panel']
    );
    for (const block of result.sensitivity) {
      assert.equal(block.assignments, 2 ** block.blockSizes.length);
      for (const arm of ['timing', ...extra] as const) {
        assert.equal(block[arm].length, 40);
        assert(block[arm].every((r) => r.raw <= r.familyMax && r.familyMax <= 1));
      }
      for (const arm of ['timing', 'nativeBoth'] as const) {
        const cash = block[arm].find((s) => s.scenario === 'direct' && s.metric === 'cash')!;
        assert.equal(cash.raw, 1 / block.assignments);
        assert.equal(cash.familyMax, 2 / block.assignments);
      }
    }
  });
  it('rejects extra policies, missing comparator CSVs, nonprimary data and mismatched controls', () => {
    const data = fixture(() => '0');
    assert.throws(
      () => validate({ ...data, supplied: { ...data.supplied, unexpected: '' } }),
      /exactly nine component/
    );
    assert.throws(() => validate({ ...data, previous: {} }), /complete previous menu/);
    const original = data.supplied.costNow;
    data.supplied.costNow += 'unexpected\n';
    assert.throws(() => validate(data), /Expected paired primary starts for costNow/);
    data.supplied.costNow = original.replace('control,accepted,0', 'control,accepted,1');
    assert.throws(() => validate(data), /Different v22 controls for costNow/);
  });
});
