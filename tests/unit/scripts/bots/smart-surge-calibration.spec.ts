// @vitest-environment node
/** Synthetic books only. Replace all fixture importers before loading the calibration module. */
import { describe, expect, it, vi } from 'vitest';
import {
  calibrateSurge,
  calibrateSurgeClocks,
  surgeCalibration,
} from '../../../../scripts/bots/smart-surge-calibration';

const loaders = vi.hoisted(() => ({
  comparisonPanels: vi.fn(),
  smartTenForwardObservation: vi.fn(),
  smartNineForwardObservation: vi.fn(),
  smartIntrahour: vi.fn(),
  panelDigest: vi.fn(),
  readFileSync: vi.fn(),
  digest: vi.fn(),
}));
vi.mock('../../../../scripts/bots/super-smart-compare', () => loaders);
vi.mock('../../../../scripts/bots/smart-intrahour', () => loaders);
vi.mock('../../../../scripts/bots/super-smart-forward', () => ({}));
vi.mock('node:fs', async (load) => ({ ...(await load<object>()), readFileSync: loaders.readFileSync }));
vi.mock('node:crypto', async (load) => ({
  ...(await load<object>()),
  createHash: () => ({ update: () => ({ digest: loaders.digest }) }),
}));
vi.mock('../../../../scripts/bots/smart-validation-replay', async (load) => ({
  ...(await load<object>()),
  panelDigest: loaders.panelDigest,
}));

const unit = 10n ** 18n;
const base = 100n * unit;
const costs = { buyRate: (6n * unit) / 10n, sellRate: 0n, slip: unit / 2n, buyFee: 0n, sellFee: 0n };

/** One independent history with exactly one scorable hour by default. */
function panel(tokens: bigint[] = [base, base], x = base, previous: number[] = []) {
  const tokenReserves = [...Array<bigint>(502).fill(base), ...tokens];
  for (const i of previous) tokenReserves[i] = 120n * unit;
  return {
    timestamps: tokenReserves.map((_, i) => i * 3600000),
    tokenReserves,
    xorReserves: tokenReserves.map(() => x),
    closeUnits: tokenReserves.map((t) => (x * unit * unit) / t),
  };
}

/** Quarter books from a single hourly signing time, with both endpoints included. */
function quarters(tokens: bigint[] = [base, base, base, base, base]) {
  return new Map(tokens.map((t, i) => [502 * 3600000 + i * 900000, [base, t] as const]));
}

describe('Smart Surge trigger-independent access calibration', () => {
  it('keeps the delayed book out of forecasts and compares all methods on the same outcomes', () => {
    const report = calibrateSurge({ older: panel(), recent: panel([base, base - unit / 100n]) }, costs);
    const { older, recent, pooled } = report;
    expect(older.opportunities).toBe(1);
    expect(recent.opportunities).toBe(1);
    expect(older.groups.all).toMatchObject({ unchangedBook: 1, fills: 1, surge: { forecast: 0.95 } });
    expect(recent.groups.all).toMatchObject({ unchangedBook: 0, stale: 1, surge: { forecast: 0.95 } });
    const { matched, matchedSurgeThree } = pooled.groups.ordinary;
    expect(matchedSurgeThree).toEqual(matched);
    expect(matched).toMatchObject({
      n: 2,
      hindsightConstantBrier: 0.25,
      constant: { forecast: 0.5, brier: 0.25 },
      surge: { observed: 0.5, brier: 0.4525, mae: 0.5, bias: 0.45 },
      stress: { forecast: 0, brier: 0.5 },
      bidAccess: { forecast: 0.9523, observed: 0.5 },
    });
    expect(pooled.groups.rapid.surge.brier).toBeNull();
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it('counts both signs and abstentions separately, with exactly 50 integer bp still ordinary', () => {
    const older = panel([base + (51n * unit) / 100n, 102n * unit, 90n * unit, 90n * unit]);
    const recent = panel([base, 1100n * unit]);
    const report = calibrateSurge({ older, recent }, costs);
    expect(report.older.groups.ordinary).toMatchObject({ n: 1, fills: 1 });
    expect(report.older.groups.rapidUp).toMatchObject({ n: 1, stale: 1 });
    expect(report.older.groups.rapidDown).toMatchObject({ n: 1, fills: 1 });
    expect(report.older.groups.rapid).toMatchObject({
      n: 2,
      surge: { n: 0, abstained: 2, forecast: null },
      matched: { n: 0, hindsightConstantBrier: null },
    });
    expect(report.recent.groups.all).toMatchObject({ n: 1, excess: 1, fills: 0 });
    expect(report.pooled.groups.all.n).toBe(4);
  });

  it('distinguishes limited evidence, a forecast of zero, and no matched forecast', () => {
    const tokens = [110n * unit, 110n * unit];
    const report = calibrateSurge(
      { older: panel(tokens, base, [100]), recent: panel(tokens, base, [100, 200, 300]) },
      costs
    );
    expect(report.pooled.groups.rapidUp).toMatchObject({
      support: { surge: { none: 0, oneOrTwo: 1, threeOrMore: 1 } },
      surge: { n: 2, forecast: 0, brier: 1, abstained: 0 },
      matched: { n: 2, hindsightConstantBrier: 0 },
      matchedSurgeThree: { n: 1 },
    });
    const weaker = panel(tokens);
    weaker.tokenReserves[100] = 102n * unit;
    weaker.closeUnits[100] = (base * unit * unit) / weaker.tokenReserves[100];
    const group = calibrateSurge({ older: weaker, recent: panel() }, costs).older.groups.rapidUp;
    expect(group).toMatchObject({ bidAccess: { n: 1 }, surge: { n: 0 }, matched: { n: 0 } });
  });

  it('uses the post-fee 5% signing boundary, integer dust rejection and consecutive hours', () => {
    const boundary = 19n * (unit - costs.buyRate / 100n);
    const older = panel(undefined, boundary);
    const recent = panel(undefined, boundary - 1n);
    const report = calibrateSurge({ older, recent }, costs);
    expect(report.older.groups.all.n).toBe(1);
    expect(report.recent.skipped.impact).toBe(1);
    expect(report.recent.groups.all.n).toBe(0);
    expect(calibrateSurge({ older, recent: panel([2n, base]) }, costs).recent.skipped.dust).toBe(1);
    expect(() => calibrateSurge({ older, recent }, { ...costs, slip: 0n })).toThrow();
    recent.timestamps[503]++;
    expect(() => calibrateSurge({ older, recent }, costs)).toThrow();
  });

  it('retains one signed quote and compares real quarter receipts to the paired hourly outcomes', () => {
    const recent = panel([base, base - unit, base]);
    const pools = quarters([base, base, base - unit, base, base - unit, base - unit, base - 2n * unit, base, base]);
    const result = calibrateSurgeClocks(recent, costs, pools);
    expect(result).toMatchObject({ panel: 'recent', opportunities: 2, incomplete: 0 });
    expect(result.survival).toEqual({
      all: { count: 2, alwaysFilled: 0, alwaysMissed: 0, lostFill: 2, regainedFill: 2, patterns: { FMFM: 1, FMFF: 1 } },
      ordinary: { count: 1, alwaysFilled: 0, alwaysMissed: 0, lostFill: 1, regainedFill: 1, patterns: { FMFM: 1 } },
      rapid: { count: 1, alwaysFilled: 0, alwaysMissed: 0, lostFill: 1, regainedFill: 1, patterns: { FMFF: 1 } },
    });
    const [early, middle, late, hourly] = result.clocks;
    expect(result.clocks.map((item) => item.delayMinutes)).toEqual([15, 30, 45, 60]);
    expect(early.vs60).toEqual({ bothFill: 1, onlyEarlier: 1, onlyHour: 0, bothMiss: 0 });
    expect(middle.vs60).toEqual({ bothFill: 0, onlyEarlier: 0, onlyHour: 1, bothMiss: 1 });
    expect(late.vs60).toEqual(early.vs60);
    expect(hourly.groups).toEqual(calibrateSurge({ older: panel(), recent }, costs).recent.groups);
    expect(result.clocks.map((c) => c.groups.ordinary.surge.forecast)).toEqual([0.9875, 0.975, 0.9625, 0.95]);
    expect(result.clocks.map((c) => c.groups.ordinary.stress.forecast)).toEqual([0.75, 0.5, 0.25, 0]);
    expect(result.clocks.map((c) => c.groups.ordinary.bidAccess.forecast)).toEqual([0.988, 0.9761, 0.9642, 0.9523]);
    expect(result.clocks.every((c) => c.groups.rapidDown.surge.abstained === 1)).toBe(true);
  });

  it('excludes incomplete hours for all four delays and rejects inconsistent anchors', () => {
    const recent = panel([base, base, base]);
    const pools = quarters(Array<bigint>(9).fill(base));
    pools.delete(502 * 3600000 + 1800000);
    const result = calibrateSurgeClocks(recent, costs, pools);
    expect(result.incomplete).toBe(1);
    expect(result.clocks.every((c) => c.groups.all.n === 1)).toBe(true);
    pools.set(504 * 3600000, [base, base + 1n]);
    expect(() => calibrateSurgeClocks(recent, costs, pools)).toThrow(/disagree/);
  });

  it('requires each fixed panel digest before loading costs and accepts no other study', () => {
    loaders.comparisonPanels.mockReturnValue({ older: panel(), recent: panel() });
    const older = '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9';
    const recent = '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd';
    loaders.panelDigest.mockReturnValueOnce('wrong').mockReturnValueOnce(older).mockReturnValueOnce('wrong');
    expect(surgeCalibration).toThrow();
    expect(surgeCalibration).toThrow();
    expect(loaders.smartTenForwardObservation).not.toHaveBeenCalled();
    loaders.panelDigest
      .mockReturnValueOnce(older)
      .mockReturnValueOnce(recent)
      .mockReturnValueOnce(older)
      .mockReturnValueOnce(recent);
    loaders.smartTenForwardObservation.mockReturnValue({
      quarter: 'ten',
      fees: {
        networkFeeXor: '0.1',
        sellNetworkFeeXor: '0.1',
        swapFeePercent: '0.6',
        sellSwapFeePercent: '0.6',
      },
    });
    loaders.smartNineForwardObservation.mockReturnValue({ quarter: 'nine' });
    loaders.readFileSync.mockReturnValue(Buffer.from('{"quarter":"mock"}'));
    loaders.digest
      .mockReturnValueOnce('wrong')
      .mockReturnValueOnce('340df6f801e5778c5ebde574da1c77f94d1f1cd932d979453106f21a0004a0bb')
      .mockReturnValueOnce('4dd1a3cb56bff811dedc3a28c3028a8ccc6599160823f4aa9121877a2a5ed3d3')
      .mockReturnValueOnce('ef32baefc0793fc74c5adc9f57ee4b97edd0abbb7dec6d01be2b4ebc888a6152');
    expect(surgeCalibration).toThrow();
    expect(loaders.smartIntrahour).not.toHaveBeenCalled();
    loaders.smartIntrahour.mockReturnValue({ pools: quarters() });
    const report = surgeCalibration();
    expect(report.pooled.groups.all.n).toBe(2);
    expect(report.intrahour.clocks[0].groups.all.n).toBe(1);
    expect(loaders.smartIntrahour).toHaveBeenCalledWith(15, 'mock', 'mock', 'mock', 'nine', 'ten');
    expect(loaders.comparisonPanels.mock.calls).toEqual(Array(4).fill(['smart-ten-forward']));
  });
});
