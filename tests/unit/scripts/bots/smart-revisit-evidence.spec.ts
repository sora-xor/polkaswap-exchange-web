// @vitest-environment node
/** Frozen outcome checks across controls, economic measurements and sensitivity tests. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { revisitVerdict } from '../../../../scripts/bots/smart-revisit-verdict';
import type { revisitValidation } from '../../../../scripts/bots/smart-revisit-validation';
import type { revisitForks } from '../../../../scripts/bots/smart-revisit-forks';
import type { revisitAccess } from '../../../../scripts/bots/smart-revisit-access';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const root = 'docs/reports/smart-revisit';
const read = (path: string) => readFileSync(path, 'utf8');
const file = (name: string) => JSON.parse(read(root + '/' + name + '.json'));

/** Compare every grant field except for the arm identifier, including the unchanged controls. */
function grants(folder: string, arm: string) {
  const csv = read('docs/reports/smart-' + folder + '/' + arm + '/grants.csv')
    .trimEnd()
    .split('\n');
  assert.equal(csv.length, 6129);
  return csv.slice(1).map((line, i) => {
    const fields = line.split(',');
    assert.equal(fields[4], i % 2 ? arm : 'control');
    fields[4] = i % 2 ? 'candidate' : 'control';
    return fields.join(',');
  });
}

it('matches the earlier strategies on all 3,064 outcomes without equating different trade paths', () => {
  const entries = grants('next', 'next'),
    reference = grants('unwind', 'screen'),
    prior = grants('relapse', 'relapse');
  const candidate = grants('revisit', 'revisit');
  assert.deepEqual(grants('revisit', 'revisitOdds'), prior);
  assert.deepEqual(grants('revisit', 'revisitScreen'), reference);
  assert.deepEqual(candidate, entries);
  assert.equal(candidate.filter((r, i) => r !== reference[i]).length, 85);
  assert.equal(candidate.filter((r, i) => r !== prior[i]).length, 17);
});
it('retains the full comparison family and original rejection against all benchmarks', () => {
  const v: ReturnType<typeof revisitValidation> = file('validation');
  assert.deepEqual([v.trials.length, v.columns, v.starts, v.chronology.folds.length], [88, 3520, 14, 11]);
  assert.equal(new Set(v.trials).size, 88);
  assert(v.chronology.folds.every((r) => r.gapHours >= 24));
  const verdict = revisitVerdict(root);
  assert.equal(read(root + '/verdict.json'), JSON.stringify(verdict, null, 2) + '\n');
  assert.equal(verdict.candidate, 'revisit');
  assert.equal(verdict.benchmarks.length, 3);
  assert(verdict.benchmarks.every((b) => !b.passed));
});
it('ties the raised targets in the previous strategy to lost profitable exits in the forced forks', () => {
  const evidence: ReturnType<typeof revisitAccess> = file('access');
  const forced: ReturnType<typeof revisitForks> = file('forks');
  const full = forced.find((f) => f.scenario === 'delay')!;
  const blocked = evidence
    .find((d) => d.scenario === 'delay')!
    .rows.filter((r) => r.filled && r.declinedTargetXor !== null);
  assert.equal(blocked.length, 2);
  for (const r of blocked) {
    const fork = full.rows.find((x) => x.startMs === Date.parse(r.startUtc) && x.at === Date.parse(r.quoteUtc))!;
    assert(fork.proposal && !fork.allow && fork.odds && fork.filled);
    assert.equal(fork.laterBps, 10000);
    assert.equal(fork.skip.cashXor, r.actual.cashXor);
    assert.equal(fork.sign.cashXor, r.netIfFilledXor);
    assert(units(fork.deltaXor) < 0n && units(fork.sign.cashXor) > 0n);
  }
  const thin = forced.find((f) => f.scenario === 'delayHalf')!.daily.all;
  assert(units(thin.skipMinusSignXor) > 0n && thin.byHour.some((b) => units(b.withoutHourXor) < 0n));
});
