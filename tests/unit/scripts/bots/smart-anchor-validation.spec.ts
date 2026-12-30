// @vitest-environment node
/** Synthetic, paired panels only. The tsx subprocess receives every comparator via stdin. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';
import type { anchorValidation } from '../../../../scripts/bots/smart-anchor-validation';

const clocks = ['direct', 'delay', 'half', 'quarter', 'fees', 'thin', 'delayHalf', 'failure', 'delayHeadroom', 'mixed'];
const previous = ['cadence', 'opportunity', 'continuation', 'speed', 'opening', 'opening/loss', 'trapped', 'recovery'];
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
  return { csv: make('anchor'), supplied: Object.fromEntries(previous.map((name) => [name, make(name)])) };
}

/** Load the isolated ledger overlay under tsx, independently of Vitest's module loader. */
function validate(input: ReturnType<typeof fixture>): ReturnType<typeof anchorValidation> {
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-anchor-validation.ts'], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(output);
}

describe('Smart anchor development validation', () => {
  it('keeps recovery ahead of an anchor tie until its first strict improvement clears the embargo', () => {
    const report = validate(
      fixture((trial, clock, i) => {
        if (trial === 'cadence') return clock === 'delayHalf' ? '-1' : '9';
        if (trial === 'recovery') return '1';
        if (trial === 'anchor') return i < 5 ? '1' : '2';
        return '0';
      }, 1)
    );
    assert.deepEqual(report.trials, [...previous, 'anchor']);
    assert.equal(report.columns, 360);
    assert.equal(report.starts, 14);
    assert.deepEqual(report.matchingProfiles.at(-2), ['recovery']);
    assert.deepEqual(report.matchingProfiles.at(-1), ['anchor']);
    const { folds, separationHours, allEligible, lastFour } = report.chronology;
    assert.equal(separationHours, 862);
    assert.equal(folds.length, 11);
    assert.deepEqual([folds[1].train, folds[1].accepted], [2, 1]);
    assert.equal(folds.at(-1)?.gapHours, 24);
    for (const row of folds) assert.equal(row.selected, row.index < 8 ? 'recovery' : 'anchor');
    assert.equal(allEligible[0].selected.meanCashXor, '1.545454545454545454');
    assert.equal(allEligible[0].anchor.meanCashXor, '1.818181818181818181');
    assert.equal(lastFour[0].selected.meanCashXor, '2');
  });

  it('counts recovery in each family maximum against a one-base-unit anchor improvement', () => {
    const report = validate(
      fixture((trial, clock) => {
        if (trial === 'anchor' && clock === 'direct') return '0.000000000000000001';
        if (trial === 'recovery' && clock === 'delay') return '-1';
        return '0';
      })
    );
    assert.deepEqual(
      report.sensitivity.map((s) => s.length),
      [1, 2, 3, 4, 'panel']
    );
    for (const row of report.sensitivity) {
      assert.equal(row.anchor.length, 40);
      assert.equal(row.distinctVectors, 3);
      assert.equal(row.assignments, 2 ** row.blockSizes.length);
      const cash = row.anchor.find((s) => s.scenario === 'direct' && s.metric === 'cash')!;
      assert.equal(cash.raw, 1 / row.assignments);
      assert.equal(cash.familyMax, 2 / row.assignments);
      assert(row.anchor.every((s) => s.raw <= s.familyMax && s.familyMax <= 1));
    }
  });

  it('refuses mismatched recovery controls', () => {
    const input = fixture(() => '0');
    input.supplied.recovery = input.supplied.recovery.replace('control,accepted,0', 'control,accepted,1');
    assert.throws(() => validate(input), /Different v22 controls for recovery/);
  });
});
