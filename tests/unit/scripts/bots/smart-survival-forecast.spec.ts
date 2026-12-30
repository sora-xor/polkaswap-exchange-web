// @vitest-environment node
/** Grade the original decision population, including every would-be fill and stale quote. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { calibration, survivalForecast } from '../../../../scripts/bots/smart-survival-forecast';
const hit = { at: 0, predictedBps: 7500, delayedBps: 5000, unconditionalBps: 2500, survived: true, wait: false };
const miss = { ...hit, at: 3600000, survived: false, wait: true };
it('weights shared market hours separately and keeps hypothetical wait labels outside settled outcomes', () => {
  const score = calibration([hit, hit, miss]);
  expect(score).toMatchObject({
    quotes: 3,
    quoteHours: 2,
    stale: 1,
    waits: 1,
    skippedStale: 1,
    skippedFill: 0,
    submittedStale: 0,
    perQuote: { observed: 2 / 3, forecast: 0.75 },
    perHour: { observed: 0.5, brier: 0.3125, oneHourBrier: 0.25, unconditionalBrier: 0.3125 },
  });
  expect(calibration([{ ...hit, wait: true }])).toMatchObject({ skippedFill: 1, skippedStale: 0 });
  expect(calibration([])).toMatchObject({ perQuote: null, perHour: null });
  expect(() => calibration([{ ...hit, delayedBps: 10001 }])).toThrow();
});
it('rebuilds all observable forecast terms and verifies every delayed receipt against the one-hour inclusion book', () => {
  const root = 'docs/reports/smart-survival';
  const scores = survivalForecast(root);
  expect(scores).toHaveLength(8);
  expect(scores.filter((row) => row.arm === 'screen')).toEqual(survivalForecast());
  for (const row of scores) {
    expect(row.daily.quotes).toBeGreaterThan(0);
    expect(row.daily.stale).toBe(row.daily.submittedStale + row.daily.skippedStale);
    expect(row.rows.filter((r) => r.forced && r.wait)).toHaveLength(0);
  }
  expect(JSON.stringify(scores, null, 2) + '\n').toEqual(readFileSync(root + '/forecast.json', 'utf8'));
}, 120000);
