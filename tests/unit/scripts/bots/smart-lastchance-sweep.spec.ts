// @vitest-environment node
/** Cross-check the additional disjoint calendars against the primary replay. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { lastchanceSchedules, lastchanceSweep } from '../../../../scripts/bots/smart-lastchance-sweep';
import type { lastchanceDepth } from '../../../../scripts/bots/smart-lastchance-depth';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('rejects invalid ranges before reading market inputs and enumerates both clock directions', () => {
  for (const [a, b] of [
    [0, 141],
    [-1, 20],
    [0.5, 10],
    [33, 31],
    [NaN, 4],
  ])
    expect(() => lastchanceSweep(a, b)).toThrow('Invalid schedule range');
  const schedules = lastchanceSchedules();
  expect(new Set(schedules.map((r) => JSON.stringify(r))).size).toBe(141);
  expect(schedules.filter((r) => r.invert)).toHaveLength(25);
  expect(schedules.filter((r) => r.period === null).map((r) => r.depth)).toEqual(
    Array.from({ length: 91 }, (_, i) => 10 + i)
  );
});
it('reconciles all changes to grant totals with idle and refusal counts preserved', () => {
  const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-lastchance/' + name + '.json', 'utf8'));
  const all: ReturnType<typeof lastchanceSweep> = read('sweep'),
    depths: ReturnType<typeof lastchanceDepth> = read('depth');
  expect(all.map(({ depth, period, invert }) => ({ depth, period, invert }))).toEqual(lastchanceSchedules());
  for (const { depth, period, baseline, model, value } of all) {
    const checkpoint = period === null && depths.find((v) => v.depth === depth);
    if (checkpoint) {
      expect(checkpoint.primary.replacement).toMatchObject(baseline);
      expect(checkpoint.primary.lastchance).toMatchObject(model.summary);
      expect(checkpoint.primary.lastchanceValue).toMatchObject(value.summary);
    }
    for (const { summary, changed } of [model, value]) {
      expect(summary.grants).toBe(14);
      expect(summary.accepted).toBe(10);
      expect(summary.idle).toBe(baseline.idle);
      expect(summary.failed - baseline.failed).toBe(changed.reduce((n, r) => n + r.failures, 0));
      expect(summary.open - baseline.open).toBe(changed.reduce((n, r) => n + r.open, 0));
      expect(summary.fills - baseline.fills).toBe(changed.reduce((n, r) => n + r.fills, 0));
      const error =
        changed.reduce((n, r) => n + units(r.cashXor), 0n) -
        14n * (units(summary.meanCashXor) - units(baseline.meanCashXor));
      expect(error < 0n ? -error : error).toBeLessThan(28n);
    }
  }
});
