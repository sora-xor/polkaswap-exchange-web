// @vitest-environment node
/** Synthetic grants exercise the 20-policy diagnostic without reading historical results. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';
import type { patienceValidation } from '../../../../scripts/bots/smart-patience-validation';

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
  'nativeNow',
  'nativeBoth',
  'anchorNow',
  'anchorBoth',
  'costNone',
  'costNow',
  'costBoth',
  'ruleNone',
  'ruleNow',
];
const header =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Make matching primary calendars with one late panel and optional refusal. */
function fixture(gain: (arm: string, clock: string, index: number) => string, refusal?: number) {
  const make = (trial: string) => {
    const lines = [header];
    const arm = trial === 'opening/loss' ? 'opening' : trial;
    for (let i = 0; i < 14; i++) {
      const time = new Date((i * 336 + (i === 13 ? 526 : 0)) * 3600000).toISOString();
      const review = i === refusal ? 'impact-limit' : 'accepted';
      for (const clock of clocks) {
        const key = [time, i === 13 ? 'late' : 'early', '0', clock].join();
        const amount = i === refusal ? '0' : gain(arm, clock, i);
        lines.push([key, 'control', review, '0,0,0,0,0,0,false,0,false'].join());
        lines.push([key, arm, review, amount, amount, '0,0,0,0,false,0,false'].join());
      }
    }
    return lines.join('\n') + '\n';
  };
  return { csv: make('patience'), supplied: Object.fromEntries(previous.map((name) => [name, make(name)])) };
}

/** Run the private patched TypeScript validator using the same loader as the study. */
function validate(input: ReturnType<typeof fixture>): ReturnType<typeof patienceValidation> {
  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-patience-validation.ts'], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  );
}

describe('Smart patience development validation', () => {
  it('keeps the old policy on ties and requires earlier gains at all three clocks after the embargo', () => {
    const data = fixture((arm, clock, i) => {
      if (arm === 'anchorNow' || arm === 'ruleNow') return '1';
      if (arm === 'patience') return i < 5 ? '1' : '2';
      if (arm === 'nativeNow') return clock === 'delayHalf' ? '-1' : '10';
      return '0';
    }, 1);
    // Inject extreme overlapping and intrahour returns that cannot affect the selection or scores.
    for (const [phase, name] of [
      ['1', 'direct'],
      ['0', 'quote15lag45'],
      ['0', 'depth50'],
    ]) {
      const key = ['1970-01-01T00:00:00.000Z', 'early', phase, name].join();
      data.csv += key + ',control,accepted,0,0,0,0,0,0,false,0,false\n';
      data.csv += key + ',patience,accepted,600,600,0,0,0,0,false,0,false\n';
    }
    const result = validate(data);
    assert.equal(result.columns, 800);
    assert.deepEqual(result.trials, [...previous, 'patience']);
    assert.equal(result.starts, 14);
    assert(result.matchingProfiles.some((group) => group.join() === 'anchorNow,ruleNow'));
    const { folds, separationHours, allEligible, lastFour } = result.chronology;
    assert.equal(separationHours, 862);
    assert.equal(folds.length, 11);
    assert.deepEqual([folds[1].train, folds[1].accepted], [2, 1]);
    assert.equal(folds.at(-1)?.gapHours, 24);
    for (const fold of folds) assert.equal(fold.selected, fold.index < 8 ? 'anchorNow' : 'patience');
    assert.equal(allEligible[0].selected.meanCashXor, '1.545454545454545454');
    assert.equal(allEligible[0].patience.meanCashXor, '1.818181818181818181');
    assert.equal(lastFour[0].patience.meanCashXor, '2');
    for (const row of [...allEligible, ...lastFour]) {
      assert.equal(row.anchorNow.meanCashXor, '1');
      assert.equal(row.nativeNow.meanCashXor, row.scenario === 'delayHalf' ? '-1' : '10');
    }
  });
  it('shares all sign flips, including old components and the added rule on both sides of zero', () => {
    const result = validate(
      fixture((arm, clock) => {
        if (arm === 'patience' && clock === 'delayHalf') return '0.000000000000000001';
        if (arm === 'anchorNow' && clock === 'delay') return '4';
        if (arm === 'nativeNow' && clock === 'direct') return '-1';
        return '0';
      })
    );
    assert.deepEqual(
      result.sensitivity.map((block) => block.length),
      [1, 2, 3, 4, 'panel']
    );
    for (const block of result.sensitivity) {
      assert.equal(block.assignments, 2 ** block.blockSizes.length);
      for (const arm of ['timing', 'nativeNow', 'anchorNow', 'patience'] as const) {
        assert.equal(block[arm].length, 40);
        assert(block[arm].every((x) => x.raw <= x.familyMax && x.familyMax <= 1));
      }
      for (const arm of ['patience', 'anchorNow'] as const) {
        const cash = block[arm].find(
          (x) => x.scenario === (arm === 'patience' ? 'delayHalf' : 'delay') && x.metric === 'cash'
        )!;
        assert.equal(cash.raw, 1 / block.assignments);
        assert.equal(cash.familyMax, 2 / block.assignments);
      }
    }
  });
  it('rejects incomplete menus, inconsistent controls and mismatched arm labels', () => {
    const data = fixture(() => '0');
    assert.throws(() => validate({ ...data, supplied: {} }), /all 19 previous comparators/);
    assert.throws(
      () => validate({ ...data, csv: data.csv.replace(',control,accepted,0', ',control,accepted,1') }),
      /Different v22 controls for patience/
    );
    assert.throws(() => validate({ ...data, csv: data.csv.replace(',patience,', ',timing,') }), /AssertionError/);
    data.supplied.nativeNow = data.supplied.nativeNow.replace(',control,accepted,0', ',control,accepted,2');
    assert.throws(() => validate(data), /Different v22 controls for nativeNow/);
  });
});
