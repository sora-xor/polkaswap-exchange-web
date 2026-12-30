// @vitest-environment node
/** Synthetic first-bid labels and timing distributions. */
import { expect, it } from 'vitest';
import { nextTiming } from '../../../../scripts/bots/smart-next-model';
import { gradeSplit, splitWindows, type SplitPoint } from '../../../../scripts/bots/smart-split-grade';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const horizon = 48 * HOUR;

/** Construct an exact distribution before reducing each marginal to basis points. */
function forecast(sign: bigint, conditional: bigint) {
  const rows = [
    { weight: (10000n - sign) * 10000n, sign: null, stale: false, lag: 1 as const },
    { weight: sign * conditional, sign: 1, stale: false, lag: 1 as const },
    { weight: sign * (10000n - conditional), sign: 1, stale: true, lag: 1 as const },
  ];
  return {
    ...nextTiming(
      rows.filter((r) => r.weight),
      horizon
    ).summary,
    conditionalBps: sign ? Number(conditional) : null,
  };
}

const certain = forecast(10000n, 10000n);
const expiry = forecast(0n, 0n);
const miss = forecast(10000n, 0n);
const receipt: SplitPoint = {
  start: 0,
  at: HOUR,
  bidAt: 2 * HOUR,
  fillAt: 3 * HOUR,
  horizon,
  next: forecast(5000n, 2500n),
  split: forecast(7500n, 10000n),
};

it('scores signing, conditional receipt, joint fill, paid miss and cross-model products separately', () => {
  const s = gradeSplit([receipt]);
  expect(s).toMatchObject({
    signed: 1,
    signedHours: 1,
    fills: 1,
    stale: 0,
    coverage: { next: 1, split: 1, shared: 1, sharedHours: 1 },
  });
  expect(s.perHour).toEqual(s.perProposal);
  expect(s.perHour).toMatchObject({
    sign: { observed: 1, next: { mean: 0.5, brier: 0.25 }, split: { mean: 0.75, brier: 0.0625 } },
    conditional: { observed: 1, next: { mean: 0.25, brier: 0.75 ** 2 }, split: { mean: 1, brier: 0 } },
    fill: { observed: 1, next: { mean: 0.125, brier: 0.875 ** 2 }, split: { mean: 0.75, brier: 0.0625 } },
    missed: { observed: 0, next: { mean: 0.375, brier: 0.375 ** 2 }, split: { mean: 0, brier: 0 } },
    hybrids: { splitSignBrier: (1 - 0.75 * 0.25) ** 2, splitConditionalBrier: 0.25 },
  });
});
it('credits a second purchase only for time to receipt after a missed first bid', () => {
  const s = gradeSplit([{ ...receipt, next: certain, split: miss, fillAt: 7 * HOUR }]);
  expect(s).toMatchObject({
    stale: 1,
    recovered: 1,
    fills: 0,
    perHour: {
      conditional: { observed: 0, next: { brier: 1 }, split: { brier: 0 } },
      fill: { observed: 0, next: { brier: 1 }, split: { brier: 0 } },
      missed: { observed: 1, split: { brier: 0 } },
      time: {
        hours: 6,
        expiryOnlyError: 42,
        next: { hours: 2, absoluteHours: 4 },
        split: { hours: 48, absoluteHours: 42 },
      },
    },
  });
});
it('counts unsigned expiry separately from a paid miss even when neither fills', () => {
  const s = gradeSplit([{ ...receipt, next: miss, split: expiry, bidAt: null, fillAt: null }]);
  expect(s).toMatchObject({
    signed: 0,
    unsigned: 1,
    stale: 0,
    perHour: {
      sign: { observed: 0, next: { brier: 1 }, split: { brier: 0 } },
      conditional: null,
      neutral: null,
      fill: { observed: 0, next: { brier: 0 }, split: { brier: 0 } },
      time: { hours: 48, expiryOnlyError: 0 },
    },
  });
  expect(gradeSplit([])).toMatchObject({ proposals: 0, hours: 0, perHour: null, perProposal: null });
});
it('shows missing support and uses an explicit neutral probability only on the extended denominator', () => {
  const s = gradeSplit([
    { ...receipt, next: expiry, split: certain },
    { ...receipt, start: 1, next: certain, split: expiry },
    { ...receipt, at: 2 * HOUR, bidAt: 3 * HOUR, fillAt: null, next: miss, split: certain },
  ]);
  expect(s.coverage).toEqual({ next: 2, split: 2, shared: 1, sharedHours: 1 });
  expect(s.perHour?.conditional).toMatchObject({ observed: 0, next: { brier: 0 }, split: { brier: 1 } });
  expect(s.perProposal?.neutral?.next.brier).toBeCloseTo(0.25 / 3);
  expect(s.perHour?.neutral).toMatchObject({ observed: 0.5, next: { brier: 0.0625 }, split: { brier: 0.5625 } });
  expect(s.calibration.next.conditional.map((v) => v.proposals)).toEqual([1, 0, 0, 0]);
  expect(s.calibration.split.conditional.map((v) => v.proposals)).toEqual([0, 0, 0, 1]);
  expect(gradeSplit([{ ...receipt, next: expiry }]).perHour?.hybrids).toEqual({
    splitSignBrier: (1 - 0.75 * 0.5) ** 2,
    splitConditionalBrier: 1,
  });
});
it('weights overlapping starts by quote hour again within each calibration band', () => {
  const s = gradeSplit([
    receipt,
    { ...receipt, start: 1 },
    { ...receipt, at: 2 * HOUR, bidAt: 3 * HOUR, fillAt: null },
  ]);
  expect(s).toMatchObject({ starts: 2, proposals: 3, hours: 2 });
  expect(s.perHour?.conditional?.observed).toBe(0.5);
  expect(s.perProposal?.conditional?.observed).toBe(2 / 3);
  expect(s.calibration.next.conditional[1]).toEqual({
    lower: 2500,
    proposals: 3,
    hours: 2,
    perHour: { predicted: 0.25, observed: 0.5 },
    perProposal: { predicted: 0.25, observed: 2 / 3 },
  });
  expect(s.calibration.next.sign.map((v) => v.proposals)).toEqual([0, 0, 3, 0]);
  expect(s.calibration.split.fill.map((v) => v.proposals)).toEqual([0, 0, 0, 3]);
  expect(s.calibration.split.conditional[0]).toMatchObject({ proposals: 0, perHour: null, perProposal: null });
});
it('permits truncated marginal probabilities and rejects invalid masses, support and timestamps', () => {
  expect(gradeSplit([{ ...receipt, next: forecast(3333n, 1234n) }]).signed).toBe(1);
  for (const bad of [
    { bidAt: null },
    { bidAt: receipt.at },
    { fillAt: receipt.bidAt },
    { fillAt: receipt.at + horizon },
    { horizon: 0 },
    { at: -1 },
    { start: NaN },
    { next: { ...expiry, conditionalBps: 0 } },
    { next: { ...certain, conditionalBps: null } },
    { next: { ...certain, fillBps: 9990 } },
    { next: { ...certain, conditionalBps: 5000 } },
    { next: { ...miss, conditionalBps: -1 } },
    { next: { ...certain, staleBps: 0.5 } },
    { split: { ...certain, fillOrExpiryMs: horizon + 1 } },
  ])
    expect(() => gradeSplit([{ ...receipt, ...bad }])).toThrow();
});

it('uses the first signed receipt for hourly scores and leaves out whole quote dates', () => {
  const win = { ...receipt, next: expiry, split: certain };
  const later = { ...receipt, at: 26 * HOUR, bidAt: null, fillAt: null, next: expiry, split: certain };
  const result = splitWindows([win, win, later]);
  expect(result.sign).toMatchObject({
    hours: 2,
    days: 2,
    next: 0.5,
    split: 0.5,
    observed: 0.5,
    minGain: -1,
    maxGain: 1,
  });
  expect(result.conditional).toBeNull();
  expect(result.byHour[0].fill?.observed).toBe(0);
  expect(result.byHour[1].fill?.observed).toBe(0.5);
  expect(splitWindows([win]).sign?.minGain).toBeNull();
  expect(splitWindows([{ ...win, fillAt: 5 * HOUR }]).byHour[2].fill?.observed).toBe(0);
  expect(splitWindows([]).sign).toBeNull();
});
