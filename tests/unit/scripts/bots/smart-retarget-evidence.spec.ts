// @vitest-environment node
/** Tie every changed grant to the exact forced retry, including the original signed price and fees. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { scoreTargets, type retargetForks } from '../../../../scripts/bots/smart-retarget-forks';
import type { retargetValidation } from '../../../../scripts/bots/smart-retarget-validation';
import { retargetVerdict } from '../../../../scripts/bots/smart-retarget-verdict';
import type { revisitForks } from '../../../../scripts/bots/smart-revisit-forks';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-retarget';
const read = (file: string) => readFileSync(file, 'utf8');
const forks: ReturnType<typeof retargetForks> = JSON.parse(read(root + '/forks.json'));

/** Normalize only policy names. Verify both sides, including all paired controls. */
function grants(folder: string, arm: string) {
  const rows = read('docs/reports/smart-' + folder + '/' + arm + '/grants.csv')
    .trimEnd()
    .split('\n')
    .slice(1);
  assert.equal(rows.length, 6128);
  return rows.map((s, i) => {
    const row = s.split(',');
    assert.equal(row[4], i % 2 ? arm : 'control');
    if (i % 2) row[4] = 'candidate';
    return row.join(',');
  });
}
it('isolates sale timing from the earlier entry choice across every scheduled pair', () => {
  const actual = grants('retarget', 'retarget'),
    prior = grants('revisit', 'revisit'),
    screen = grants('unwind', 'screen');
  const thin = forks.find((f) => f.scenario === 'delayHalf')!.rows.filter((r) => r.allow);
  assert.equal(thin.length, 3);
  assert.equal(new Set(thin.map((r) => r.at)).size, 1);
  assert.deepEqual(grants('retarget', 'retargetOdds'), grants('relapse', 'relapse'));
  assert.deepEqual(prior, grants('next', 'next'));
  assert.equal(actual.filter((s, i) => s !== screen[i]).length, 88);
  for (const [after, before] of [
    [actual, prior],
    [grants('retarget', 'retargetScreen'), screen],
  ]) {
    const changed = after.flatMap((s, i) => (s === before[i] ? [] : [i]));
    assert.equal(changed.length, 3);
    for (const i of changed) {
      const a = after[i].split(','),
        b = before[i].split(',');
      assert.equal(i % 2, 1);
      assert.equal(a[3], 'delayHalf');
      const row = thin.find((r) => r.startMs === Date.parse(a[0]))!;
      assert(row.filled && !row.priorAllow && row.obs.sign && !row.obs.fill);
      assert.equal(Number(a[13]) - Number(b[13]), 1);
      assert.equal(units(a[6]) - units(b[6]), units(row.deltaXor));
      assert(units(row.deltaXor) < 0n);
    }
  }
});
it('matches every archived forced decision and recovers the observed target and settlement scores', () => {
  const prior: ReturnType<typeof revisitForks> = JSON.parse(read('docs/reports/smart-revisit/forks.json'));
  assert.deepEqual(
    forks.map((f) => [f.rows.length, f.daily.targets.hours, f.daily.targets.signed, f.daily.targets.filled]),
    [
      [4, 2, 2, 2],
      [31, 4, 13, 7],
    ]
  );
  for (const f of forks) {
    const old = prior.find((v) => v.scenario === f.scenario)!.rows;
    assert.equal(f.rows.length, old.length);
    for (const [i, r] of f.rows.entries()) {
      for (const key of ['startMs', 'at', 'sign', 'skip', 'deltaXor'] as const) assert.deepEqual(r[key], old[i][key]);
      assert.equal(r.filled, BigInt(r.obs.credit) >= BigInt(r.obs.currentCredit));
      assert.equal(r.obs.fill, r.obs.sign && BigInt(r.obs.receipt) >= BigInt(r.obs.credit));
    }
    assert.deepEqual(scoreTargets(f.rows), f.daily.targets);
    assert.deepEqual(scoreTargets(f.rows.filter((r) => !r.phase)), f.primary.targets);
    assert.equal(f.primary.retained.quotes, 0);
  }
  const full = forks[0].daily.targets;
  const stopped = forks[0].rows.filter((r) => r.obs.clearedOld && !r.obs.sign);
  assert.deepEqual(stopped.map((r) => r.skip.outcome).sort(), ['loss', 'open']);
  assert(stopped.every((r) => r.obs.up && r.laterBps === 10000 && !r.allow && r.odds));
  assert(full.perHour!.sign.brier! < full.perHour!.fixedSign.brier!);
  const other = full.byHour.find((h) => h.orders === 3)!.without!;
  assert.equal(other.fill.brier, other.fixedFill.brier);
});
it('retains the previous comparison family and independently rebuilds the verdict', () => {
  const v: ReturnType<typeof retargetValidation> = JSON.parse(read(root + '/validation.json'));
  assert.deepEqual(
    [v.trials.length, new Set(v.trials).size, v.columns, v.starts, v.chronology.folds.length],
    [91, 91, 3640, 14, 11]
  );
  assert(v.chronology.folds.every((r) => r.gapHours >= 24));
  const verdict = retargetVerdict(root);
  assert.equal(read(root + '/verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
  assert.equal(verdict.candidate, 'retarget');
  assert.equal(verdict.benchmarks.length, 3);
  assert(verdict.benchmarks.every((b) => !b.passed));
});
it('locates the three new waits in capped proceeds and checks the price benchmark after deleting each hour', () => {
  const prior: ReturnType<typeof revisitForks> = JSON.parse(read('docs/reports/smart-revisit/forks.json'));
  const thin = forks[1];
  for (const [i, row] of thin.rows.entries()) {
    if (!row.allow) continue;
    const a = row.forecast,
      b = prior[1].rows[i].forecast;
    assert.deepEqual(a.indices, b.indices);
    for (const side of ['now', 'later'] as const) {
      assert.equal(a[side]!.failedFees, b[side]!.failedFees);
      assert.equal(a[side]!.profitableBps, b[side]!.profitableBps);
    }
    assert(BigInt(a.trimmedGain!) > 0n && BigInt(b.trimmedGain!) < 0n);
  }
  const errors = thin.daily.targets.perHour!.maeXor;
  assert(units(errors.delayedCredit!) < units(errors.unchangedDelayedCredit!));
  assert(
    thin.daily.targets.byHour.some(
      ({ without }) => units(without!.maeXor.delayedCredit!) > units(without!.maeXor.unchangedDelayedCredit!)
    )
  );
  for (const f of forks) {
    const mae = f.daily.targets.perHour!.maeXor;
    assert(units(mae.credit!) > units(mae.unchangedCredit!));
    assert(units(mae.settlementMove!) > units(mae.zeroSettlementMove!));
  }
});
