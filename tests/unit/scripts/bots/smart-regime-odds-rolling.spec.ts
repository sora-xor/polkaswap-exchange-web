// @vitest-environment node
/** Check overlapping-date weights and training boundaries independently. */
import { expect, it } from 'vitest';
import type { Label } from '../../../../scripts/bots/smart-regime-odds-model';
import { rollingScores } from '../../../../scripts/bots/smart-regime-odds-rolling';

const step = 336 * 3600000;
const watch: Label = {
  wallet: 0,
  startMs: step,
  panel: 'a',
  regime: 'range',
  phase: 1,
  signed: false,
  filled: false,
  positive: false,
};
const hit = { ...watch, signed: true, filled: true, positive: true };

it('counts each non-primary date once and retains fully elapsed primary history', () => {
  const first = { ...hit, phase: 0 };
  const later = { ...watch, startMs: step * 2 };
  const result = rollingScores([[first, later, { ...later, wallet: 1 }, { ...hit, startMs: step * 2 - 1 }]]);
  expect(result).toMatchObject({ starts: 2, watches: 3, signed: { rate: 0.5 } });
  expect(result.signed.history.mean).toBeCloseTo((0.5 + 2 / 3) / 2);
  expect(result.signed.history.brier).toBeCloseTo((0.25 + 4 / 9) / 2);
  expect(result.signed.pooled.mean).toBeCloseTo((0.5 + 15 / 29) / 2);
});

it('keeps schedules independent and rejects empty or duplicate samples', () => {
  expect(rollingScores([[hit], [{ ...watch, startMs: 2 * step }]])).toMatchObject({
    schedules: 2,
    watches: 2,
    filled: { rate: 0.5, model: { mean: 0.5, brier: 0.25 } },
  });
  expect(() => rollingScores([[hit, hit]])).toThrow();
  expect(() => rollingScores([[{ ...hit, phase: 0 }]])).toThrow();
});
