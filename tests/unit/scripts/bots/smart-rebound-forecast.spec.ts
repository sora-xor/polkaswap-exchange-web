// @vitest-environment node
/** Test predecision state independently of later recovery labels. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';
import {
  afterFailure,
  gradeRecoveries,
  visibleState,
  reboundForecast,
} from '../../../../scripts/bots/smart-rebound-forecast';
import { units } from '../../../../scripts/bots/smart-validation-replay';
const q = { basis: 90n, held: 100n, available: 10n, fee: 5n, sellRate: 0n, hours: 25 };
const flat = Array.from({ length: 503 }, () => ({ x: 100000n, t: 100000n }));
it('does not assign a zero recovery probability to a missing failed-sale sample', () => {
  const forecast = afterFailure(q, flat);
  assert.equal(forecast.matched, null);
  assert(forecast.ordinary && forecast.ordinary.paths > 0);
  assert.equal(forecast.ordinary.won, forecast.ordinary.paths);
  assert.equal(forecast.ordinary.restrictedHours, 1);
  assert.equal(forecast.ordinary.meanXor, '0.000000000000000003');
  assert(forecast.currentlyProfitable);
  const underwater = afterFailure({ ...q, basis: 93n }, flat);
  assert.equal(underwater.ordinary!.won, 0);
  assert.equal(underwater.ordinary!.restrictedHours, 25);
  assert(!underwater.currentlyProfitable);
  expect(() => afterFailure(q, flat.slice(1))).toThrow();
  expect(() => afterFailure({ ...q, hours: 0 }, flat)).toThrow();
});
it('matches declines without taking future books and clips exposure at the remaining grant time', () => {
  const waves = flat.map((b, i) => (i % 12 === 1 ? { ...b, x: 130000n } : b));
  const full = afterFailure(q, waves);
  assert(full.matched && full.matched.paths > 0);
  const short = afterFailure({ ...q, hours: 1 }, waves);
  assert(short.matched && short.matched.won === 0 && short.matched.restrictedHours === 1);
  assert.equal(afterFailure({ ...q, available: 4n }, waves).matched!.won, 0);
});
const failed = (timestamp: number, side: 'sell' | 'buy'): QuantFailedFill => ({
  timestamp,
  quotedAt: timestamp - 1,
  decisionAt: timestamp - 1,
  side,
  reason: 'slippage',
  fee: '0.1',
});
const buy: QuantFill = {
  side: 'buy',
  timestamp: 3,
  fee: '0.1',
  input: '1',
  output: '5',
  price: '0.2',
  pnlPercent: '0.00',
  impactPercent: '0.05',
};
it('carries failed purchases, paid sales and partial proceeds without using the pending receipt or prior lot', () => {
  const piece = { ...buy, side: 'sell' as const, input: '2', output: '0.5', partial: true as const, timestamp: 6 };
  const fills = [
    buy,
    piece,
    { ...buy, timestamp: 8, side: 'sell' as const, input: '3', output: '0.9' },
    { ...buy, timestamp: 10 },
  ];
  const failedOrders = [failed(1, 'buy'), failed(5, 'sell')];
  const t = { fills, failed: failedOrders };
  assert.deepEqual(visibleState(t, 5), {
    held: units('5'),
    available: units('1.8'),
    basis: units('1.2'),
    misses: 0,
    partial: false,
  });
  assert.deepEqual(visibleState(t, 7), {
    held: units('3'),
    available: units('1.6'),
    basis: units('0.9'),
    misses: 1,
    partial: true,
  });
  assert.deepEqual(visibleState(t, 11), {
    held: units('5'),
    available: units('1.4'),
    basis: units('1.1'),
    misses: 0,
    partial: false,
  });
});
it('weights shared failures once by hour and keeps unsupported cases visible', () => {
  const estimate = { paths: 2, won: 2, again: 0, restrictedHours: 2, meanXor: '0.1', futureFailedFeesXor: '0' };
  const a = {
    scenario: 'delay',
    start: 0,
    phase: 0,
    receipt: 10,
    at: 11,
    miss: 1,
    partial: false,
    hours: 20,
    forecast: { matched: estimate, ordinary: estimate, currentlyProfitable: true },
    close: 15,
    won: true,
    again: false,
    cashXor: '0.1',
    restrictedHours: 4,
  };
  const b = { ...a, won: false, receipt: 20, close: null, cashXor: '-0.3', restrictedHours: 20 };
  const r = gradeRecoveries([a, { ...a, start: 1 }, b, { ...b, forecast: null }]);
  assert.equal(r.supported, 3);
  assert.equal(r.failures, 4);
  assert.equal(r.unclosed, 2);
  assert.equal(r.perSale?.matched.brier, 1 / 3);
  assert.equal(r.perHour?.matched.brier, 0.5);
  assert.equal(r.perHour?.observed.meanXor, '-0.1');
  assert.equal(gradeRecoveries([]).perHour, null);
});
it('recomputes the recorded retry forecasts and includes every Screen failure without conditioning on future sales', () => {
  const root = 'docs/reports/smart-rebound';
  const forecast = reboundForecast(root);
  assert.equal(forecast.labels.length, 53);
  const report = JSON.parse(readFileSync(root + '/outcomes.json', 'utf8'));
  for (const summary of forecast.summary) {
    const episodes = report.episodes.filter(
      (e: { arm: string; scenario: string; phase: number }) =>
        e.arm === 'screen' && e.scenario === summary.scenario && (summary.daily || !e.phase)
    );
    assert.equal(summary.first.failures, episodes.length);
    assert.equal(summary.first.won, episodes.filter((e: { profit: boolean }) => e.profit).length);
    assert.equal(summary.all.failures, summary.first.failures + summary.repeated.failures);
  }
  assert.equal(JSON.stringify(forecast, null, 2) + '\n', readFileSync(root + '/forecast.json', 'utf8'));
}, 120000);
