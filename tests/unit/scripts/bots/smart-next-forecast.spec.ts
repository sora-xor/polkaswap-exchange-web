// @vitest-environment node
/** Clock scoring uses paired independent alternatives, including no bid and no fill. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { deferTiming, gradeNext, type nextAudit, nextLimits } from '../../../../scripts/bots/smart-next-forecast';
import { nextTiming } from '../../../../scripts/bots/smart-next-model';
import { HOUR } from '../../../../scripts/bots/smart-validation-replay';
import { gradeDefer } from '../../../../scripts/bots/smart-defer-forecast';

const horizon = 48 * HOUR;
const immediate = nextTiming([{ weight: 1n, sign: 1, lag: 1, stale: false }], horizon).summary;
const expiry = nextTiming([{ weight: 1n, sign: null, lag: 1, stale: false }], horizon).summary;
const receipt = { start: 0, at: HOUR, horizon, bidAt: 2 * HOUR, fillAt: 3 * HOUR, defer: immediate, next: expiry };

it('scores each quote hour once even when every overlapping start repeats a win', () => {
  const idle = { ...receipt, start: 2, at: 2 * HOUR, bidAt: null, fillAt: null };
  const r = gradeNext([receipt, { ...receipt, start: 1 }, idle]);
  expect(r).toMatchObject({
    starts: 3,
    hours: 2,
    unsigned: 1,
    stale: 0,
    proposals: 3,
    sign: { actual: 2, shared: 0 },
    fill: { actual: 2, shared: 0 },
  });
  expect(r.perProposal?.firstFill).toBe(2 / 3);
  expect(r.perHour).toMatchObject({
    firstFill: 0.5,
    hours: 25,
    expiryOnlyError: 23,
    defer: { unsignedBrier: 0.5, firstFillBrier: 0.5, absoluteHours: 23 },
    next: { unsignedBrier: 0.5, firstFillBrier: 0.5, absoluteHours: 23 },
  });
  expect(r.perHour?.next.windows[0]).toMatchObject({ hours: 1, signBrier: 0.5, fillBrier: 0 });
  expect(r.perHour?.next.windows[1]).toMatchObject({ hours: 2, signBrier: 0.5, fillBrier: 0.5 });
  expect(gradeNext([])).toMatchObject({ perProposal: null, perHour: null, sign: { sharedMedianHours: null } });
});
it('charges time until the first actual receipt even after a stale first submission', () => {
  const r = gradeNext([{ ...receipt, next: immediate, fillAt: 7 * HOUR }]);
  expect(r).toMatchObject({
    stale: 1,
    recovered: 1,
    fill: { actual: 1, medianHours: 6, shared: 1, next: { absoluteHours: 4 } },
    perHour: { firstFill: 0, fill: 1, hours: 6, next: { eventualFillBrier: 0, firstFillBrier: 1 } },
  });
  for (const bad of [
    { bidAt: null },
    { bidAt: receipt.at },
    { fillAt: receipt.bidAt },
    { fillAt: receipt.at + horizon },
    { next: { ...immediate, fillBps: 9990 } },
  ])
    expect(() => gradeNext([{ ...receipt, ...bad }])).toThrow();
});
it('reconstructs the prior conditional delay and reports no projected sales on a flat book', () => {
  const terms = {
    x: 100000n,
    t: 100000n,
    opening: true,
    maximum: 3000n,
    ceiling: 1500n,
    lotCap: 2000n,
    available: 2000n,
    limitBps: 400n,
    gain: 0n,
    remainingMs: horizon,
    costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
  };
  const q = { input: 1000n, minimum: 985n, floor: 980n, elapsedMs: HOUR, estimateMs: HOUR, watching: false };
  const flat = Array<bigint>(503).fill(terms.x);
  expect(deferTiming(q, flat, flat, terms)).toEqual(immediate);
  expect(nextLimits(q, flat, flat, terms)).toMatchObject({ signable: 0, nowExcess: 0, laterExcess: 0, overImpact: 0 });
});
it('reconciles timing, waiting cash and first-order receipt labels across both delayed depths', () => {
  const evidence: ReturnType<typeof nextAudit> = JSON.parse(
    readFileSync('docs/reports/smart-next/forecast.json', 'utf8')
  );
  assert.equal(evidence.rows.length, 2872);
  assert.equal(evidence.matched, evidence.rows.filter((r) => r.matched).length);
  assert(evidence.matched > 0);
  assert.equal(evidence.summary.length, 4);
  for (const s of evidence.summary) {
    const rows = evidence.rows.filter((r) => r.scenario === s.scenario && (s.daily || !r.phase));
    assert.equal(rows.length, s.daily ? 1436 : 98);
    assert.equal(new Set(rows.map((r) => [r.start, r.at].join())).size, rows.length);
    assert.deepEqual(gradeNext(rows).perHour, s.all.perHour);
    assert.deepEqual(gradeNext(rows).perProposal, s.all.perProposal);
    assert.deepEqual(gradeDefer(rows), s.all.cash);
    assert.equal(s.idle.proposals, s.idle.unsigned);
    const first = rows.filter((r) => !rows.some((o) => o.start === r.start && o.at < r.at));
    assert.equal(first.length, s.all.starts);
    assert.deepEqual(gradeNext(first).perProposal, s.first.perProposal);
    assert.equal(
      s.calibration.reduce((n, c) => n + c.proposals, 0),
      rows.length
    );
    assert.equal(s.all.proposals, s.earlier.proposals + s.signed.proposals + s.idle.proposals);
    for (const r of rows) {
      assert.equal(r.bidAt, r.later.at);
      assert.equal(r.horizon, r.start + 336 * HOUR - r.at);
      assert.equal(r.later.outcome === 'stale', r.bidAt !== null && r.fillAt !== r.bidAt + HOUR);
      assert.equal(r.next.unsignedBps, Math.floor((10000 * (r.paths - r.limits.signable)) / r.paths));
      assert(r.limits.overImpact <= r.limits.signable && r.limits.laterExcess <= r.limits.signable);
    }
  }
});
