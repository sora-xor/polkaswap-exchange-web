// @vitest-environment node
/** Matched prediction errors and accounting for unsupported shocks. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { gradeSurge, surgeForecast } from '../../../../scripts/bots/smart-surge-forecast';

it('scores failed submissions as misses and weights duplicated quote hours once', () => {
  const bid = {
    at: 3,
    start: 0,
    outcome: 'won' as const,
    actualXor: '1',
    examples: 3,
    windowBps: 5000,
    fillBps: 10000,
    stressBps: 0,
  };
  const stale = { ...bid, at: 4, outcome: 'stale' as const, actualXor: '-0.1' };
  const novel = { ...stale, at: 5, examples: 0, fillBps: null, stressBps: null };
  expect(gradeSurge([bid, { ...bid, start: 1 }, stale, novel])).toMatchObject({
    bids: 4,
    hours: 3,
    stale: 2,
    filled: 2,
    supported: { bids: 3, hours: 2 },
    eligible: { bids: 3 },
    perBid: { observed: 2 / 3, surge: { brier: 1 / 3 }, stress: { brier: 2 / 3 } },
    perHour: { observed: 0.5, surge: { brier: 0.5 }, stress: { brier: 0.5 }, window: { brier: 0.25 } },
  });
  expect(gradeSurge([novel])).toMatchObject({ bids: 1, perBid: null, perHour: null });
  expect(() => gradeSurge([{ ...novel, examples: 3 }])).toThrow();
  expect(() => gradeSurge([{ ...bid, windowBps: 10001 }])).toThrow();
});
it('reconciles every delayed forecast including the prior additions and unsigned alternatives', () => {
  const root = 'docs/reports/smart-surge';
  const result = surgeForecast(root);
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
      assert.equal(r.priorAdds.all.bids, 40);
      assert.equal(r.priorAdds.all.stale, 36);
    }
    for (const g of [r.signed, r.idle, r.priorAdds, r.surgeAdds, r.surge]) {
      assert.equal(g.all.bids, g.all.stale + g.all.filled);
      assert.equal(g.all.bids, g.rapid.bids + g.quiet.bids);
      assert(g.all.supported.bids >= g.sufficient.bids);
    }
  }
  for (const c of result.checked) {
    assert(c.tested > 0);
    if (c.arm === 'surgeRisk') assert.equal(c.adds, 0);
    if (c.arm === 'surgeEntry') assert.equal(c.vetoes, 0);
  }
}, 180000);
