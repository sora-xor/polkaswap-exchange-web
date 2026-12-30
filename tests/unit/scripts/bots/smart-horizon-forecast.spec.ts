// @vitest-environment node
/** Tests of the benchmark and the two distinct forecast denominators. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { gradeHorizon, horizonForecast, strictRisk } from '../../../../scripts/bots/smart-horizon-forecast';
import { horizonDepth } from '../../../../scripts/bots/smart-horizon-model';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('uses the same delayed offers and horizons in the profit-only comparator', () => {
  const book = Array.from({ length: 502 }, () => ({ legal: true, out: 110n }));
  const q = { held: 100n, cost: 110n, fee: 10n, available: 30n, sellRate: 0n, remainingMs: 336 * HOUR };
  expect(strictRisk(book, q)).toEqual({ paths: 7, openBps: 10000 });
  expect(horizonDepth(book, q, { fill: 1n, missed: 0n }, 10n)).toMatchObject({
    paths: 7,
    openBps: 0,
    settledBps: 10000,
    cash: '-10',
  });
  book[490].out = book[491].out = 122n;
  expect(strictRisk(book, q).openBps).toBe(8571);
  expect(() => strictRisk(book.slice(1), q)).toThrow();
});
it('excludes rejected purchases from inventory risk but retains their cash cost', () => {
  const a = {
    at: 10,
    start: 0,
    outcome: 'open' as const,
    actualXor: '-1',
    openBps: 0,
    strictBps: 10000,
    debit: String(units('0.1')),
    expected: String(units('-0.1')),
  };
  const bad = { ...a, outcome: 'stale' as const, actualXor: '-0.1' };
  const r = gradeHorizon([a, { ...a, start: 1 }, { ...a, at: 11, outcome: 'lost', actualXor: '-0.2' }, bad]);
  expect(r).toMatchObject({
    bids: 4,
    starts: 2,
    hours: 2,
    filled: 3,
    open: 2,
    lost: 1,
    stale: 1,
    expectedXor: '-0.1',
    actualXor: '-0.575',
    perBid: { brier: 2 / 3, strictBrier: 1 / 3 },
    perHour: { brier: 0.5, strictBrier: 0.5, actualDebitXor: '0.5', debitXor: '0.1' },
  });
  expect(gradeHorizon([bad]).perBid).toBeNull();
  expect(gradeHorizon([]).expectedXor).toBeNull();
});
it('reconstructs opening predictions before joining independent active and idle labels', () => {
  const root = 'docs/reports/smart-horizon';
  const result = horizonForecast(root);
  assert.equal(JSON.stringify(result, null, 2) + '\n', readFileSync(root + '/forecast.json', 'utf8'));
  assert.equal(result.summary.length, 4);
  for (const r of result.summary) {
    assert.equal(r.signed.bids, r.daily ? 41 : 4);
    assert.equal(r.idle.bids, r.daily ? 1283 : 88);
    assert.equal(r.first.starts, r.wouldAdd.starts);
    assert.equal(r.first.bids, r.first.starts);
    assert(r.wouldVeto.bids <= r.signed.bids);
  }
  for (const c of result.checked) {
    assert(c.tested > 0);
    if (c.arm === 'horizonExit') assert.equal(c.adds + c.vetoes, 0);
  }
}, 180000);
