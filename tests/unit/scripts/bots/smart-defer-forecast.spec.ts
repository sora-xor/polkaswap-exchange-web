// @vitest-environment node
/** Alternative first orders are independent and must not accumulate one another's capital. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { auditDefer, flipDeferSource, gradeDefer } from '../../../../scripts/bots/smart-defer-forecast';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('only flips the first unsigned decision at the unique audited watch', () => {
  const anchor = 'watch = opening.admitted ? undefined : choice.watch;';
  const source = flipDeferSource('before ' + anchor + ' after');
  expect(source).toContain('admitted: !decision.admitted');
  expect(source).toContain('scenario?.flipOpening === decision.at');
  expect(source).toContain('history || fees !== 0n || trades');
  expect(source).toContain(anchor + ' after');
  expect(() => flipDeferSource('')).toThrow();
  expect(() => flipDeferSource(anchor + anchor)).toThrow();
});
it('weights repeated quotes once per hour and isolates the sign effect of failed fees', () => {
  const win = {
    start: 0,
    at: 4,
    predicted: '0.6',
    beforeFees: '0.6',
    proxyNow: '1',
    proxyLater: '0.5',
    fee: String(units('0.1')),
    now: { at: 4, outcome: 'won' as const, actualXor: '0.8', failedSales: 0 },
    later: { at: 6, outcome: 'won' as const, actualXor: '0.2', failedSales: 0 },
  };
  const loss = {
    ...win,
    start: 2,
    at: 5,
    predicted: '-0.1',
    beforeFees: '0.1',
    now: { at: 5, outcome: 'lost' as const, actualXor: '-0.3', failedSales: 4 },
    later: { at: null, outcome: 'idle' as const, actualXor: '0', failedSales: 0 },
  };
  expect(gradeDefer([win, { ...win, start: 1 }, loss])).toMatchObject({
    bids: 3,
    starts: 3,
    hours: 2,
    nowBetter: 2,
    waitBetter: 1,
    predictedRight: 3,
    predictedSignChanges: 1,
    actualSignChanges: 1,
    now: { failedSales: 4 },
    later: { idle: 1 },
    perBid: { actualXor: '0.3', actualNowBetter: 2 / 3 },
    perHour: { actualXor: '0.15', actualNowBetter: 0.5, beforeFailedFeesXor: '0.35' },
  });
  expect(gradeDefer([])).toMatchObject({ bids: 0, perBid: null, perHour: null });
  expect(() => gradeDefer([{ ...win, later: { ...win.later, at: 4 } }])).toThrow();
  expect(() => gradeDefer([{ ...loss, now: { ...loss.now, outcome: 'stale' } }])).toThrow();
  expect(() => gradeDefer([{ ...loss, later: { ...loss.later, failedSales: 1 } }])).toThrow();
});
it('reconciles the frozen delayed alternatives, including every idle and signed Screen bid', () => {
  const audit: ReturnType<typeof auditDefer> = JSON.parse(
    readFileSync('docs/reports/smart-defer/forecast.json', 'utf8')
  );
  assert(audit.matched > 0);
  assert.equal(audit.summary.length, 4);
  for (const s of audit.summary) {
    const sample = audit.rows.filter((r) => r.scenario === s.scenario && (s.daily || !r.phase));
    assert.deepEqual(gradeDefer(sample), s.all);
    assert.equal(s.idle.bids, s.daily ? 1283 : 88);
    assert.equal(s.signed.bids, s.daily ? 41 : 4);
    assert.equal(s.idle.bids, s.idle.later.idle);
    assert.equal(s.all.bids, s.idle.bids + s.earlier.bids + s.signed.bids);
    assert.equal(new Set(sample.map((r) => [r.start, r.at].join())).size, sample.length);
    assert.equal(s.prior.bids, s.daily ? 3 : 0);
    for (const r of sample) {
      assert(r.paths >= 1 && r.paths <= 21);
      assert(!r.add || (r.active && r.supported && r.fullEnter && r.halfEnter && r.kind !== 'signed'));
      assert(!r.veto || (r.active && r.fullWait && r.halfWait && r.kind === 'signed'));
      if (r.later.at !== null) assert(r.later.at > r.at);
    }
  }
});

it.each(['delay', 'delayHalf'])('separates confirmation from actual next signatures under %s', (scenario) => {
  const audit: ReturnType<typeof auditDefer> = JSON.parse(
    readFileSync('docs/reports/smart-defer/forecast.json', 'utf8')
  );
  const rows = audit.rows.filter((r) => r.scenario === scenario);
  const earlier = rows.filter((r) => r.kind === 'earlier');
  const estimated = earlier
    .map((r) => {
      assert(r.estimatedWaitMs !== null);
      return r.estimatedWaitMs;
    })
    .sort((a, b) => a - b);
  const observed = earlier
    .map((r) => {
      assert(r.later.at !== null);
      return r.later.at - r.at;
    })
    .sort((a, b) => a - b);
  assert.equal(earlier.length, 112);
  assert.equal((estimated[55] + estimated[56]) / 2, 260 * 60000);
  assert.equal((observed[55] + observed[56]) / 2, 164.5 * HOUR);
  assert.equal(earlier.filter((r) => r.proxySign !== null).length, 109);
  assert.equal(earlier.filter((r) => r.proxySign !== null && r.at + HOUR * r.proxySign === r.later.at).length, 12);
  assert.equal(rows.filter((r) => r.kind === 'idle' && r.proxySign !== null).length, 1217);

  // Selecting by the actual next signature is valid only after scoring.
  const hour = gradeDefer(rows.filter((r) => r.later.at === r.at + HOUR));
  const thin = scenario === 'delayHalf';
  expect(hour).toMatchObject({
    bids: 44,
    starts: 38,
    hours: 13,
    nowBetter: thin ? 12 : 18,
    waitBetter: thin ? 11 : 5,
    now: { stale: 0, failedSales: thin ? 50 : 9 },
    later: { stale: 16, failedSales: thin ? 24 : 8 },
    perHour: {
      actualXor: thin ? '-0.034174933620415651' : '0.001874332357564075',
      beforeFailedFeesXor: thin ? '-0.002000470829320987' : '0.009568225633695408',
    },
  });
});
