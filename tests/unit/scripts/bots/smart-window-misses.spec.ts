// @vitest-environment node
/** Reconcile opportunities at signed inventory against the independent post-receipt benchmark. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { missedWindows, windowMisses } from '../../../../scripts/bots/smart-window-misses';
import type { windowForecast } from '../../../../scripts/bots/smart-window-forecast';

it('separates better-than-minimum fills from repeated hours and counts the earlier rule independently', () => {
  const a = {
    at: 1,
    start: 1,
    phase: 0,
    possible: true,
    early: false,
    floorPossible: false,
    signedPositive: true,
    quiet: false,
    passed: false,
    basic: true,
    signal: false,
  };
  const x = missedWindows([
    a,
    { ...a, start: 2, floorPossible: true, early: true, quiet: true, passed: true },
    { ...a, start: 3, at: 2, possible: false, signal: true },
  ]);
  assert.equal(x.feasible.orders, 2);
  assert.equal(x.feasible.starts, 2);
  assert.equal(x.feasible.hours, 1);
  assert.equal(x.feasible.attainableAtFloor, 1);
  assert.equal(x.earlyProfitable.quiet, 1);
  assert.equal(x.feasibleOnlyWithBetterFill.orders, 1);
  assert.equal(x.added.orders, 1);
});
it('reproduces both reserve depths and matches the independent access and early sale counts', () => {
  const dir = 'docs/reports/smart-window';
  const forecasts: ReturnType<typeof windowForecast> = JSON.parse(readFileSync(dir + '/forecast.json', 'utf8'));
  const results = windowMisses(dir);
  assert.equal(JSON.stringify(results, null, 2) + '\n', readFileSync(dir + '/misses.json', 'utf8'));
  for (const r of results) {
    for (const cal of ['daily', 'disjoint'] as const) {
      const s = forecasts.original.find((v) => v.scenario === r.scenario)![cal];
      assert.equal(r[cal].feasible.orders, s.every.attainable);
      assert.equal(r[cal].earlyProfitable.orders, s.every.earlyWins);
      assert.equal(r[cal].feasible.starts, s.eligible.possible ?? 0);
      assert.equal(r[cal].added.starts, s.firstWindow.starts);
      assert.equal(
        r[cal].feasible.attainableAtFloor + r[cal].feasibleOnlyWithBetterFill.orders,
        r[cal].feasible.orders
      );
    }
  }
}, 30000);
