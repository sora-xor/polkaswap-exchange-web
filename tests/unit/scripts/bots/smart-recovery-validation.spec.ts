// @vitest-environment node
/** Synthetic, paired histories only. No historical scores enter these tests. */
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { recoveryValidation } from '../../../../scripts/bots/smart-recovery-validation';

const hour = 3_600_000;
const clocks = ['direct', 'delay', 'half', 'quarter', 'fees', 'thin', 'delayHalf', 'failure', 'delayHeadroom', 'mixed'];
const history = ['cadence', 'opportunity', 'continuation', 'speed', 'opening', 'opening/loss', 'trapped'] as const;
const heading =
  'startUtc,panel,phase,scenario,arm,review,cashXor,markedXor,feesXor,drawdownBps,fills,losingTrips,unsold,failures,pending';

/** Construct 14 paired primary starts. The test fixture can vary the clock, policy, and review independently. */
function fixture(
  cash: (trial: string, clock: string, index: number) => string,
  refused: number[] = [],
  lastGap = 1000
) {
  const csv = (trial: string) => {
    const lines = [heading];
    for (let i = 0; i < 14; i++) {
      const date = new Date(hour * (336 * i + (i === 13 ? lastGap : 0))).toISOString();
      const panel = i === 13 ? 'recent' : 'older';
      const review = refused.includes(i) ? 'impact-limit' : 'accepted';
      const arm = trial === 'opening/loss' ? 'opening' : trial;
      for (const clock of clocks) {
        const value = review === 'accepted' ? cash(trial, clock, i) : '0';
        const base = [date, panel, '0', clock].join(',');
        lines.push(base + ',control,' + review + ',0,0,0,0,0,0,false,0,false');
        lines.push([base, arm, review, value, value, '0', '0', '0', '0', 'false', '0', 'false'].join(','));
      }
    }
    return lines.join('\n') + '\n';
  };
  const archive = Object.fromEntries(history.map((a) => [a, csv(a)])) as Record<(typeof history)[number], string>;
  return { csv: csv('recovery'), archive };
}

describe('Smart recovery paired, purged selection', () => {
  it('orders policy ties by the original menu and purges the full information interval', () => {
    const { csv, archive } = fixture(
      (trial, clock, i) => {
        if (trial === 'cadence') return clock === 'delayHalf' ? '-1' : '9';
        if (trial === 'opening' || trial === 'opening/loss') return '1';
        if (trial === 'recovery') return i < 5 ? '1' : '2';
        return '0';
      },
      [1]
    );
    const v = recoveryValidation(csv, archive);
    const { folds, allEligible, lastFour } = v.chronology;
    assert.equal(v.starts, 14);
    assert.equal(v.columns, 320);
    assert(v.matchingProfiles.some((group) => group.join(',') === 'opening,opening/loss'));
    assert.equal(folds.length, 11);
    for (const f of folds) {
      const gap = (Date.parse(f.test) - Date.parse(f.lastExclusive)) / hour - 502;
      assert.equal(f.gapHours, gap);
      assert(gap >= 24);
      assert.equal(f.selected, f.index < 8 ? 'opening' : 'recovery');
    }
    assert.deepEqual([folds[0].index, folds[0].train, folds[1].accepted], [3, 1, 1]);
    assert.deepEqual([folds.at(-1)?.train, folds.at(-1)?.accepted], [13, 12]);
    assert.equal(lastFour[0].selected.meanCashXor, '2');
    assert.equal(allEligible[0].selected.meanCashXor, '1.545454545454545454');
    assert.equal(allEligible[0].recovery.meanCashXor, '1.818181818181818181');
    assert.equal(allEligible[0].v22.meanCashXor, '0');
    assert.doesNotThrow(() => JSON.stringify(v));
  });

  it('never uses the tested return, the embargoed returns or future profile equality for its pick', () => {
    const run = (changed: boolean) => {
      const { csv, archive } = fixture((trial, _, i) => (changed && trial === 'recovery' && i >= 8 ? '1' : '0'));
      return recoveryValidation(csv, archive);
    };
    const a = run(false),
      b = run(true);
    assert.equal(a.matchingProfiles.length, 1);
    assert.equal(b.matchingProfiles.length, 2);
    assert.deepEqual(a.chronology.folds.slice(0, 8), b.chronology.folds.slice(0, 8));
    assert(a.chronology.folds.every((f) => f.selected === 'v22'));
    assert.equal(b.chronology.folds.find((f) => f.index === 11)?.selected, 'recovery');
  });

  it('respects the exact 24 hour embargo down to the previous hour', () => {
    const run = (gap: number) => {
      const { csv, archive } = fixture(() => '0', [], gap);
      return recoveryValidation(csv, archive).chronology.folds.at(-1)!;
    };
    assert.equal(run(526).gapHours, 24);
    assert.equal(run(525).train, 12);
  });

  it('matches exact sign counts and corrects for the opposite policy even for one base unit', () => {
    const { csv, archive } = fixture((trial, clock) =>
      trial === 'recovery' && clock === 'direct'
        ? '0.000000000000000001'
        : trial === 'trapped' && clock === 'delay'
          ? '-1'
          : '0'
    );
    const v = recoveryValidation(csv, archive);
    const sizes = [[...Array(14).fill(1)], [2, 2, 2, 2, 2, 2, 1, 1], [3, 3, 3, 3, 1, 1], [4, 4, 4, 1, 1], [13, 1]];
    for (const [i, b] of v.sensitivity.entries()) {
      assert.deepEqual(b.blockSizes, sizes[i]);
      assert.equal(b.distinctVectors, 3);
      assert.equal(b.assignments, 2 ** sizes[i].length);
      const target = b.recovery.find((t) => t.metric === 'cash' && t.scenario === 'direct')!;
      assert.equal(target.nonzeroBlocks, sizes[i].length);
      assert.equal(target.raw, 1 / b.assignments);
      assert.equal(target.familyMax, 2 / b.assignments);
      assert(b.recovery.every((t) => t.raw <= t.familyMax && t.familyMax <= 1));
      assert(b.recovery.filter((t) => !t.nonzeroBlocks).every((t) => t.raw === 1 && t.familyMax === 1));
    }
  });

  it('includes ties and zeros and changes direction for a failure or drawdown improvement', () => {
    const { csv, archive } = fixture((trial, _, i) => (trial === 'recovery' ? (['3', '-1', '2'][i] ?? '0') : '0'));
    const stress = (csv: string) =>
      csv.replace(',control,accepted,0,0,0,0,0,0,false,0,false', ',control,accepted,0,0,0,10,0,0,false,1,false');
    for (const trial of history) archive[trial] = stress(archive[trial]);
    const b = recoveryValidation(stress(csv), archive).sensitivity[0];
    const t = b.recovery.filter((t) => t.scenario === 'direct');
    assert.equal(t[0].nonzeroBlocks, 3);
    assert.equal(t[0].raw, 2 / 8);
    for (const x of t.slice(2)) assert.equal(x.raw, 1 / 2);
  });

  it('rejects divergent controls, overlapping starts, malformed amounts and duplicate or unmatched rows', () => {
    const { csv, archive } = fixture(() => '0', [1]);
    const invalid = [
      csv.replace('control,accepted,0', 'control,accepted,1'),
      csv.replace('recovery,impact-limit,0', 'recovery,impact-limit,1'),
      csv.replace('recovery,accepted,0', 'recovery,accepted,0.0000000000000000001'),
      csv.replace('direct,recovery', 'delay,recovery'),
      csv.replaceAll(new Date(hour * 336).toISOString(), new Date(hour * 335).toISOString()),
      csv.split('\n').slice(0, -3).join('\n'),
      csv.replaceAll(',0,delay,', ',0,direct,'),
    ];
    for (const text of invalid) assert.throws(() => recoveryValidation(text, archive));
  });
});
