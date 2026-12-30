// @vitest-environment node
/** Exercise the archived path reconstruction and matched counterfactual labels. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { nextTiming } from '../../../../scripts/bots/smart-next-model';
import { countedForecast, immediateScore, type splitAudit } from '../../../../scripts/bots/smart-split-forecast';
import { gradeSplit } from '../../../../scripts/bots/smart-split-grade';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

it('recovers unrounded path counts including abstentions', () => {
  const f = nextTiming(
    [
      { weight: 2n, sign: 1, lag: 1, stale: false },
      { weight: 1n, sign: 2, lag: 1, stale: true },
      { weight: 4n, sign: null, lag: 1, stale: false },
    ],
    48 * HOUR
  ).summary;
  expect(countedForecast(f, 7).conditionalBps).toBe(6666);
  expect(() => countedForecast(f, 8)).toThrow();
  expect(() => countedForecast(f, 0)).toThrow();
  expect(() => countedForecast({ ...f, fillBps: -10000 }, 7)).toThrow();
  const cold = nextTiming([{ weight: 1n, sign: null, lag: 1, stale: false }], 48 * HOUR).summary;
  expect(countedForecast(cold, 1).conditionalBps).toBeNull();
});
it('gives repeated quotes one vote and treats an open position as a buy fill', () => {
  const a = { at: HOUR, now: { outcome: 'open' }, nextNow: 10000, splitNow: 5000 };
  const b = { ...a, at: 2 * HOUR, now: { outcome: 'stale' } };
  expect(immediateScore([a, a, b], true)).toEqual({
    observed: 0.5,
    next: { mean: 1, brier: 0.5 },
    split: { mean: 0.5, brier: 0.25 },
  });
  expect(immediateScore([a, a, b], false)?.observed).toBe(2 / 3);
  expect(immediateScore([], true)).toBeNull();
  expect(() => immediateScore([{ ...a, now: { outcome: 'idle' } }], true)).toThrow();
  expect(() => immediateScore([{ ...a, splitNow: 10001 }], true)).toThrow();
});
it('reconciles both delayed depths to the same opening forecasts without doubling evidence', () => {
  const audit: ReturnType<typeof splitAudit> = JSON.parse(
    readFileSync('docs/reports/smart-split/forecast.json', 'utf8')
  );
  const { rows, summary, matched } = audit;
  assert.equal(rows.length, 2872);
  assert.equal(matched, rows.filter((r) => r.matched).length);
  const other = new Map(rows.filter((r) => r.scenario === 'delayHalf').map((r) => [[r.start, r.at].join(), r]));
  const full = rows.filter((r) => r.scenario === 'delay');
  assert.equal(other.size, 1436);
  for (const r of full) {
    const z = other.get([r.start, r.at].join());
    assert(z);
    for (const k of [
      'bidAt',
      'fillAt',
      'split',
      'next',
      'history',
      'kind',
      'add',
      'veto',
      'splitNow',
      'nextNow',
    ] as const)
      assert.deepEqual(z[k], r[k]);
    assert.equal(r.bidAt, r.later.at);
    assert.equal(r.split.conditionalBps === null, !r.signedPaths);
    assert(r.unsupported <= r.signedPaths && r.signedPaths <= r.paths);
    assert.equal(r.split.unsignedBps, Math.floor((10000 * (r.paths - r.signedPaths)) / r.paths));
  }
  for (const q of summary) {
    const sample = rows.filter((r) => r.scenario === q.scenario && (q.daily || r.phase === 0));
    assert.equal(sample.length, q.daily ? 1436 : 98);
    assert.partialDeepStrictEqual(q.all, gradeSplit(sample));
    assert.deepEqual(q.all.immediate.perHour, immediateScore(sample, true));
    assert.equal(q.all.proposals, q.signed.proposals + q.rejected.proposals);
    assert.equal(q.rejected.proposals, q.idle.proposals + q.earlier.proposals);
    assert.equal(q.first.proposals, q.all.starts);
    assert.equal(q.all.signed, q.all.stale + q.all.fills);
    assert.equal(q.all.signed, q.all.proposals - q.all.unsigned);
    assert.equal(q.add.proposals, sample.filter((r) => r.add).length);
    if (q.daily) assert.deepEqual([q.all.hours, q.all.signed, q.all.fills, q.all.stale], [183, 152, 132, 20]);
  }
});
