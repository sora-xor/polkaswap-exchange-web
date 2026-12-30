// @vitest-environment node
/** Tie forecast grades to actual replacement receipts and archived controls. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { gradeSignatures, type replacementCoverage } from '../../../../scripts/bots/smart-replacement-coverage';
import type { replacementDepth } from '../../../../scripts/bots/smart-replacement-depth';
import { scoreReplacements, type replacementForks } from '../../../../scripts/bots/smart-replacement-forks';
import type { replacementValidation } from '../../../../scripts/bots/smart-replacement-validation';
import { replacementVerdict } from '../../../../scripts/bots/smart-replacement-verdict';
import type { retargetForks } from '../../../../scripts/bots/smart-retarget-forks';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-replacement';
const read = (name: string) => readFileSync(name, 'utf8');
const file = (key: string) => JSON.parse(read(root + '/' + key + '.json'));

it('reconciles every fork to the prior labels and every first receipt to its own signed quote', () => {
  const old: ReturnType<typeof retargetForks> = JSON.parse(read('docs/reports/smart-retarget/forks.json'));
  const trials: ReturnType<typeof replacementForks> = file('forks');
  assert.deepEqual(
    trials.map((r) => [
      r.rows.length,
      r.daily.replacement.hours,
      r.daily.replacement.day.orders,
      r.daily.replacement.day.filled,
    ]),
    [
      [4, 2, 2, 2],
      [31, 4, 20, 7],
    ]
  );
  for (const trial of trials) {
    const fixed = old.find((v) => v.scenario === trial.scenario)!.rows;
    assert.equal(fixed.length, trial.rows.length);
    for (const [i, r] of trial.rows.entries()) {
      for (const key of ['at', 'startMs', 'forecast', 'obs', 'sign', 'skip', 'deltaXor'] as const)
        assert.deepEqual(r[key], fixed[i][key]);
      assert(!r.allow && r.replacement.orders.length > 1);
      const f = r.first;
      if (!f) {
        assert.equal(r.skip.outcome, 'open');
        continue;
      }
      if (f.pending) {
        assert.equal(f.feeXor, '0');
        continue;
      }
      const late = units(f.inclusionXor!),
        minimum = units(f.minimumXor);
      assert.equal(f.failed, late < minimum);
      assert.equal(f.filled, !f.failed);
      assert.equal(units(f.shortfallXor), late < minimum ? minimum - late : 0n);
      if (f.failed) assert(r.skip.failures > 0 && units(r.skip.failedFeesXor) >= units(f.feeXor));
      if (f.hour === 1) assert.equal(r.obs.fill, f.filled);
    }
    assert.deepEqual(trial.daily.replacement, scoreReplacements(trial.rows));
    assert.deepEqual(trial.primary.replacement, scoreReplacements(trial.rows.filter((r) => !r.phase)));
  }
  const half = trials[1];
  for (const b of half.daily.replacement.byHour) assert(b.without!.conditional!.brier > b.without!.carryCurrent!.brier);
  assert.equal(half.daily.replacement.laterInDay.missed, 7);
  const waits = half.rows.filter((r) => r.risk);
  assert.equal(waits.length, 5);
  assert(waits.every((r) => r.first?.failed && r.filled && units(r.deltaXor) < 0n));
});
it('ties every protected and ordinary retry to a depth and a distinct paid status', () => {
  const coverage: ReturnType<typeof replacementCoverage> = file('coverage');
  const depth: ReturnType<typeof replacementDepth> = file('depth');
  assert.deepEqual(
    coverage.map((d) => d.depth),
    [25, 33, 50, 75, 100]
  );
  for (const layer of coverage) {
    const daily = depth.find((d) => d.depth === layer.depth)!.daily.replacement;
    const failed = layer.rows.filter((r) => r.status === 'failed');
    assert.equal(failed.length, daily.failures.repeated);
    assert.equal(new Set(failed.map((r) => r.at)).size, daily.failures.repeatHours);
    assert.equal(layer.rows.filter((r) => r.reason === 'eligible').length, daily.failures.gates!.eligible.quotes);
    for (const [reason, count] of Object.entries(layer.counts)) {
      const group = layer.rows.filter((r) => r.reason === reason);
      assert.equal(count.orders, group.length);
      assert.deepEqual(count.signature, gradeSignatures(group));
      assert.equal(
        units(count.feesOnFailuresXor),
        group.reduce((s, r) => s + (r.status === 'failed' ? units(r.chargedXor) : 0n), 0n)
      );
    }
  }
  assert.deepEqual(
    coverage.slice(0, 2).map((d) => d.counts.remainder.failures),
    [16, 8]
  );
});
it('retains all comparison arms, temporal separation and independent approval checks', () => {
  const v: ReturnType<typeof replacementValidation> = file('validation');
  assert.deepEqual(
    [v.trials.length, new Set(v.trials).size, v.columns, v.starts, v.chronology.folds.length],
    [94, 94, 3760, 14, 11]
  );
  assert(v.chronology.folds.every((r) => r.gapHours >= 24));
  const verdict = replacementVerdict(root);
  assert.equal(read(root + '/verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
  assert.equal(verdict.candidate, 'replacement');
  assert.equal(verdict.benchmarks.length, 3);
  assert(verdict.benchmarks.every((b) => !b.passed));
});

/** Normalize policy identifiers while retaining all control and candidate fields. */
function grants(folder: string, arm: string) {
  const rows = read('docs/reports/smart-' + folder + '/' + arm + '/grants.csv')
    .trimEnd()
    .split('\n')
    .slice(1);
  assert.equal(rows.length, 6128);
  return rows.map((line, i) => {
    const fields = line.split(',');
    assert.equal(fields[4], i % 2 ? arm : 'control');
    if (i % 2) fields[4] = 'candidate';
    return fields.join(',');
  });
}

it('isolates earlier entry effects and verifies the change in spendable XOR for the three avoided misses', () => {
  const screen = grants('unwind', 'screen'),
    next = grants('next', 'next'),
    retarget = grants('retarget', 'retarget');
  const combined = grants('replacement', 'replacement'),
    risk = grants('replacement', 'replacementRisk');
  assert.deepEqual(grants('replacement', 'replacementScreen'), screen);
  assert.deepEqual(combined, next);
  assert.equal(risk.filter((r, i) => r !== next[i]).length, 10);
  assert.equal(combined.filter((r, i) => r !== screen[i]).length, 85);
  const changes = combined.flatMap((s, i) => (s === retarget[i] ? [] : [i]));
  const trials: ReturnType<typeof replacementForks> = file('forks');
  const thin = trials.find((t) => t.scenario === 'delayHalf')!.rows;
  assert.equal(changes.length, 3);
  let difference = 0n;
  for (const i of changes) {
    assert.equal(i % 2, 1);
    const a = combined[i].split(','),
      b = retarget[i].split(',');
    assert.equal(a[3], 'delayHalf');
    const r = thin.find((v) => v.startMs === Date.parse(a[0]) && v.priorAllow)!;
    assert(r.filled && r.first?.failed && !r.allow);
    assert.equal(Number(b[13]) - Number(a[13]), 1);
    const delta = units(a[6]) - units(b[6]);
    assert.equal(delta, -units(r.deltaXor));
    difference += delta;
  }
  assert.equal(difference, units('0.129299944939659305'));
});
