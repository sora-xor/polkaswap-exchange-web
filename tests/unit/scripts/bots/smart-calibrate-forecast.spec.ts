// @vitest-environment node
/** Reconstruct the scored first decisions independently of the account totals. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { firstAudit, firstScores } from '../../../../scripts/bots/smart-calibrate-forecast';

const example = { at: 1, observed: true, calibrated: 10000, split: 5000, next: 0 };

it('weights quote hours separately and includes exact upper and lower probability bounds', () => {
  const other = { ...example, at: 2, calibrated: 0, observed: false };
  const scores = firstScores([example, example, other]);
  expect(scores.perStart?.observed).toBeCloseTo(2 / 3);
  expect(scores.perHour).toMatchObject({
    observed: 0.5,
    calibrated: { mean: 0.5, brier: 0 },
    split: { mean: 0.5, brier: 0.25 },
    next: { brier: 0.5 },
    history: null,
  });
  expect(scores.bands.map((b) => b.starts)).toEqual([1, 0, 0, 2]);
  expect(
    firstScores([2500, 5000, 7500].map((calibrated) => ({ ...example, calibrated }))).bands.map((b) => b.starts)
  ).toEqual([0, 1, 1, 1]);
  expect(firstScores([]).perHour).toBeNull();
  expect(() => firstScores([{ ...example, calibrated: 10001 }])).toThrow();
  expect(() => firstScores([example, { ...other, next: undefined }])).toThrow();
});
it('matches the delayed forecasts to all three replays and to exactly one pair of first-decision forks per start', () => {
  const folder = 'docs/reports/smart-calibrate';
  const audit = firstAudit(folder);
  expect(JSON.stringify(audit, null, 2) + '\n').toBe(readFileSync(folder + '/forecast.json', 'utf8'));
  for (const entry of audit.summary) {
    const { all, cold, supported } = entry;
    expect(all.nowFill.starts).toBe(cold.nowFill.starts + supported.nowFill.starts);
    if (entry.daily) expect(all.nowFill.starts).toBe(116);
    for (const metric of ['nowFill', 'nowWin', 'sign', 'laterFill'] as const) {
      expect(cold[metric].perHour?.calibrated).toEqual(cold[metric].perHour?.split);
    }
  }
  const changed = audit.rows.filter((r) => r.resized.length);
  expect(changed).toHaveLength(4);
  for (const r of changed) {
    expect(r.resized.map((v) => v.mode).sort()).toEqual(['calibrate', 'calibrateEntry']);
    expect(r.resized.every((v) => v.screenInput !== v.actualInput && !v.add && !v.veto)).toBe(true);
  }
  for (const r of audit.rows) {
    expect(r.estimate.through ?? 0).toBeLessThanOrEqual(r.start - 526 * 3600000);
    expect(r.paidMiss.calibrated + r.laterFill.calibrated).toBe(r.sign.calibrated);
  }
}, 120000);
