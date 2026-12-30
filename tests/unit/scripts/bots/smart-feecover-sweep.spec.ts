// @vitest-environment node
/** Cross-check the additional disjoint calendars against the primary replay. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { feecoverSchedules, feecoverSweep } from '../../../../scripts/bots/smart-feecover-sweep';
import type { feecoverDepth } from '../../../../scripts/bots/smart-feecover-depth';
import type { lastchanceSweep } from '../../../../scripts/bots/smart-lastchance-sweep';
import { units } from '../../../../scripts/bots/smart-validation-replay';

it('rejects invalid ranges before reading market inputs and enumerates both clock directions', () => {
  for (const [a, b] of [
    [0, 141],
    [-1, 20],
    [0.5, 10],
    [33, 31],
    [NaN, 4],
    [0, Infinity],
  ])
    expect(() => feecoverSweep(a, b)).toThrow('Invalid schedule range');
  const schedules = feecoverSchedules();
  expect(new Set(schedules.map((r) => JSON.stringify(r))).size).toBe(141);
  expect(schedules.filter((r) => r.invert)).toHaveLength(25);
  expect(schedules.filter((r) => r.period === null).map((r) => r.depth)).toEqual(
    Array.from({ length: 91 }, (_, i) => 10 + i)
  );
  for (const depth of [25, 33, 50, 75, 100]) {
    expect(schedules.filter((r) => r.period !== null && r.depth === depth)).toEqual(
      [6, 12, 24, 48, 168].flatMap((period) => [false, true].map((invert) => ({ depth, period, invert })))
    );
  }
});
it('reconciles all changes to grant totals with idle and refusal counts preserved', () => {
  const previous: ReturnType<typeof lastchanceSweep> = JSON.parse(
    readFileSync('docs/reports/smart-lastchance/sweep.json', 'utf8')
  );
  const read = (name: string) => JSON.parse(readFileSync('docs/reports/smart-feecover/' + name + '.json', 'utf8'));
  const all: ReturnType<typeof feecoverSweep> = read('sweep'),
    depths: ReturnType<typeof feecoverDepth> = read('depth');
  expect(all.map(({ depth, period, invert }) => ({ depth, period, invert }))).toEqual(feecoverSchedules());
  expect(all.map(({ depth, period, invert, baseline }) => ({ depth, period, invert, baseline }))).toEqual(
    previous.map(({ depth, period, invert, baseline }) => ({ depth, period, invert, baseline }))
  );
  for (const { depth, period, baseline, model, value } of all) {
    const checkpoint = period === null && depths.find((v) => v.depth === depth);
    if (checkpoint) {
      expect(checkpoint.primary.replacement).toMatchObject(baseline);
      expect(checkpoint.primary.feecover).toMatchObject(model.summary);
      expect(checkpoint.primary.feecoverValue).toMatchObject(value.summary);
      for (const [arm, run] of [
        ['feecover', model],
        ['feecoverValue', value],
      ] as const) {
        const decisions = checkpoint.detail
          .filter((r) => !r.phase)
          .flatMap((r) =>
            r[arm].decisions.map((d) => ({
              at: d.at,
              kind: d.kind,
              wait: d.action === 'wait',
              startMs: r.startMs,
            }))
          );
        expect(run.decisions).toEqual(decisions);
      }
    }
    for (const { summary, changed } of [model, value]) {
      expect(summary.grants).toBe(14);
      expect(summary.accepted).toBe(10);
      expect(summary.idle).toBe(baseline.idle);
      expect(summary.failed - baseline.failed).toBe(changed.reduce((n, r) => n + r.failures, 0));
      expect(summary.open - baseline.open).toBe(changed.reduce((n, r) => n + r.open, 0));
      expect(summary.fills - baseline.fills).toBe(changed.reduce((n, r) => n + r.fills, 0));
      expect(new Set(changed.map((r) => r.startMs)).size).toBe(changed.length);
      for (const [key, field] of [
        ['cashXor', 'meanCashXor'],
        ['markedXor', 'meanMarkedXor'],
      ] as const) {
        const error =
          changed.reduce((n, r) => n + units(r[key]), 0n) - 14n * (units(summary[field]) - units(baseline[field]));
        // Each of the two means can truncate by less than one codec unit.
        expect(error < 0n ? -error : error).toBeLessThan(28n);
      }
    }
  }
});
