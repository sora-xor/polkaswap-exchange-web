/** The upper bound cannot use a receipt as a new signal, count a pending bid or skip an unobserved hour. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { firstFillBound } from '../../../../scripts/bots/smart-patience-openings';
const h = 3_600_000;
it('skips only bids seen in the preceding replay and stops at the first possible purchase', () => {
  const paths: number[][] = [];
  const bound = firstFillBound(0, (skipped) => {
    paths.push([...skipped]);
    const t = [h, 2 * h, 4 * h][skipped.length];
    return { at: t, outcome: t < 4 * h ? 'failed' : 'filled' };
  });
  assert.deepEqual(paths, [[], [h], [h, 2 * h]]);
  assert.deepEqual(bound, { laterFailures: 1, possible: true, pending: false });
});
it('never treats a missing receipt or final-hour bid as an improvement and rejects repeated timestamps', () => {
  assert.deepEqual(
    firstFillBound(0, () => undefined),
    { laterFailures: 0, possible: false, pending: false }
  );
  assert.deepEqual(
    firstFillBound(0, () => ({ at: 335 * h, outcome: 'pending' })),
    { laterFailures: 0, possible: false, pending: true }
  );
  assert.throws(() => firstFillBound(0, () => ({ at: 20 * h, outcome: 'pending' })));
  assert.throws(() => firstFillBound(0, () => ({ at: h, outcome: 'failed' })));
  assert.throws(() => firstFillBound(0, () => ({ at: 1, outcome: 'failed' })));
});
it('reproduces all and only the archived starts with fees and zero fills', () => {
  const dir = 'docs/reports/smart-patience/';
  const data = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-patience-openings.ts'], {
    encoding: 'utf8',
  });
  assert.equal(data, readFileSync(dir + 'openings.json', 'utf8'));
  const cash = readFileSync(dir + 'grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .map((r) => r.split(','))
    .filter((r) => r[4] === 'patience' && r[3] === 'delay' && r[10] === '0' && Number(r[13]) > 0);
  const observed: { startUtc: string; phase: number }[] = JSON.parse(data);
  assert.deepEqual(
    observed.map((t) => [t.startUtc, t.phase]),
    cash.map((r) => [r[0], Number(r[2])])
  );
}, 60000);
