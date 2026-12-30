// @vitest-environment node
/** Matched prediction errors and accounting for unsupported shocks. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { gradeRefresh, refreshForecast } from '../../../../scripts/bots/smart-refresh-forecast';

it('scores failed submissions as misses and weights duplicated quote hours once', () => {
  const bid = {
    at: 3,
    start: 0,
    outcome: 'won' as const,
    actualXor: '1',
    examples: 3,
    days: 3,
    updated: false,
    updateBps: 0,
    adverseBps: 10000,
    surgeBps: 5000,
    windowExamples: 1,
    windowBps: 5000,
    fillBps: 10000,
    stressBps: 0,
  };
  const stale = { ...bid, updated: true, at: 4, outcome: 'stale' as const, actualXor: '-0.1' };
  const novel = { ...stale, at: 5, examples: 0, days: 0, fillBps: null, stressBps: null };
  expect(gradeRefresh([bid, { ...bid, start: 1 }, stale, novel])).toMatchObject({
    bids: 4,
    hours: 3,
    stale: 2,
    filled: 2,
    supported: { bids: 3, hours: 2 },
    eligible: { bids: 3 },
    update: { n: 4, perBid: { observed: 0.5, brier: 0.5 } },
    adverse: { n: 2, perHour: { observed: 1, brier: 0 } },
    perBid: { observed: 2 / 3, refresh: { brier: 1 / 3 }, stress: { brier: 2 / 3 } },
    perHour: { observed: 0.5, refresh: { brier: 0.5 }, stress: { brier: 0.5 }, window: { brier: 0.25 } },
  });
  expect(gradeRefresh([novel])).toMatchObject({ bids: 1, perBid: null, perHour: null });
  expect(() => gradeRefresh([{ ...novel, examples: 3 }])).toThrow();
  expect(() => gradeRefresh([{ ...bid, windowBps: 10001 }])).toThrow();
});
it('reconciles every delayed forecast including the prior additions and unsigned alternatives', () => {
  const root = 'docs/reports/smart-refresh';
  const result = refreshForecast(root);
  assert.equal(JSON.stringify(result, null, 2) + '\n', readFileSync(root + '/forecast.json', 'utf8'));
  assert.equal(result.summary.length, 4);
  for (const r of result.summary) {
    assert.equal(r.signed.all.bids, r.daily ? 41 : 4);
    assert.equal(r.idle.all.bids, r.daily ? 1283 : 88);
    assert.equal(
      Object.values(r.idleByGate).reduce((s, g) => s + g.bids, 0),
      r.idle.all.bids
    );
    assert.equal(
      r.priorByHour.reduce((s, g) => s + g.bids, 0),
      r.priorAdds.all.bids
    );
    if (r.daily) {
      assert.equal(r.priorAdds.all.bids, 2);
      assert.equal(r.priorAdds.all.stale, 0);
    }
    assert.equal(
      r.addedByHour.reduce((n, g) => n + g.bids, 0),
      r.refreshAdds.all.bids
    );
    for (const g of [r.signed, r.idle, r.priorAdds, r.refreshAdds, r.refresh]) {
      assert.equal(g.all.bids, g.all.stale + g.all.filled);
      assert.equal(g.all.bids, g.rapid.bids + g.quiet.bids);
      assert.equal(g.all.eligible.bids, g.sufficient.bids);
      assert(g.all.stale <= g.all.adverse.n && g.all.adverse.n <= g.all.bids);
      assert.equal(g.all.bids, g.all.update.n);
    }
  }
  for (const c of result.checked) {
    assert(c.tested > 0);
    if (c.arm === 'refreshRisk') assert.equal(c.adds, 0);
    if (c.arm === 'refreshEntry') assert.equal(c.vetoes, 0);
  }
}, 180000);
