// @vitest-environment node
/** Synthetic outcomes for first-replacement forecasts. */
import { expect, it } from 'vitest';
import { admissionScores } from '../../../../scripts/bots/smart-admission-scores';

const grant = 336 * 3600000;
const wait = {
  startMs: grant,
  paths: 4,
  signed: 2,
  filled: 1,
  oldPaths: 8,
  oldSigned: 8,
  oldFillBps: 7500,
  signMs: null,
  fillMs: null,
};
const miss = { ...wait, signMs: 1 };
const fill = { ...miss, fillMs: 2 };

it('scores signing and filling separately on all watches, including unchanged waits', () => {
  const result = admissionScores([wait, wait, miss, fill]);
  expect(result).toMatchObject({
    checks: 4,
    starts: 1,
    signed: {
      events: 2,
      rate: 0.5,
      admission: { mean: 0.5, brier: 0.25 },
      requote: { mean: 1, brier: 0.5 },
      none: { mean: 0, brier: 0.5 },
      history: { mean: 0.5, brier: 0.25 },
      byStart: { improved: 1, worse: 0, tied: 0, worstLeaveOneOutGain: null },
    },
    filled: {
      events: 1,
      rate: 0.25,
      admission: { mean: 0.25, brier: 0.1875 },
      requote: { mean: 0.75, brier: 0.4375 },
      none: { mean: 0, brier: 0.25 },
    },
  });
});

it('groups the same start across all schedules when measuring dependence on one date', () => {
  const result = admissionScores([
    { ...wait, schedule: 'a' },
    { ...wait, schedule: 'b' },
    { ...miss, startMs: 2 * grant },
    { ...wait, startMs: 3 * grant, signed: 4 },
  ]);
  // Signing gains by start are +0.75 twice, -0.25 and zero.
  expect(result.signed.byStart).toEqual({ improved: 1, worse: 1, tied: 1, worstLeaveOneOutGain: -0.125 });
});

it('uses only completed starts in the same schedule and panel, weighting each start once', () => {
  const rows = [
    { ...wait, startMs: 2 * grant },
    { ...fill, startMs: 2 * grant - 1 },
    { ...fill, schedule: 'other' },
    { ...fill, panel: 'other' },
    miss,
    miss,
  ];
  // Only the first forecast is informed by an elapsed start. The two misses
  // from that start contribute one signing rate of 1 and one fill rate of 0.
  const result = admissionScores(rows);
  expect(result.signed.history.mean).toBeCloseTo((2 / 3 + 2.5) / 6);
  expect(result.filled.history.mean).toBeCloseTo((1 / 3 + 2.5) / 6);
  expect(result.signed.history.brier).toBeCloseTo((4 / 9 + 1.25) / 6);
  expect(admissionScores(rows.reverse()).filled.history.mean).toBeCloseTo(result.filled.history.mean);
});

it('rejects invalid counts and inconsistent receipt labels', () => {
  expect(() => admissionScores([])).toThrow();
  for (const r of [
    { paths: 0 },
    { filled: 3 },
    { signed: 1.5 },
    { oldSigned: 5 },
    { oldFillBps: -1 },
    { fillMs: 2 },
    { signMs: 2, fillMs: 1 },
    { signMs: grant },
    { signMs: 1, fillMs: grant },
  ])
    expect(() => admissionScores([{ ...wait, ...r }])).toThrow();
});
