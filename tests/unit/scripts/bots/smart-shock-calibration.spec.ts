// @vitest-environment node
/** Synthetic books only. Replace all fixture importers before loading the calibration module. */
import { describe, expect, it, vi } from 'vitest';
import { calibrateShock, equalShockMoves, shockCalibration } from '../../../../scripts/bots/smart-shock-calibration';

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

describe('Smart Shock component calibration', () => {
  it('keeps panel-local disjoint weeks separate from incomplete tails', () => {
    const tokens = Array<bigint>(170).fill(base);
    const report = calibrateShock({ older: panel(tokens), recent: panel() }, costs, new Map());
    expect(report.older.weekly).toMatchObject([
      { week: 0, n: 168, complete: true, matched: { n: 168 }, adverse: { updated: 0 } },
      { week: 1, n: 1, complete: false, matched: { n: 1 } },
    ]);
    expect(report.recent.weekly).toMatchObject([{ week: 0, n: 1, complete: false }]);
    expect(report.intrahour.clocks.every((c) => c.weekly[0].n === 0)).toBe(true);
  });

  it('separates extreme directions from the following hour and counts rapid hours independently', () => {
    const up = 150n * unit,
      down = 50n * unit;
    const older = panel([up, up, up, down, down, down]);
    const recent = panel([base + (51n * unit) / 100n, base + unit * 2n, base + unit * 2n]);
    const report = calibrateShock({ older, recent }, costs, new Map());
    expect(report.older.groups).toMatchObject({
      all: { n: 5 },
      ordinary: { n: 1 },
      extreme: { n: 2 },
      extremeUp: { n: 1 },
      extremeDown: { n: 1 },
      echo: { n: 2 },
      rapid: { n: 2 },
    });
    expect(report.recent.groups.rapid.n).toBe(1);
    expect(report.older.weekly[0].rapid.fill).toEqual(report.older.groups.rapid.fill);
    expect(report.pooled.groups.rapid.n).toBe(3);
  });

  it('keeps the outcome out of all forecasts and conditions adverse errors on changes only', () => {
    const report = calibrateShock(
      { older: panel(), recent: panel([base, base - unit]) },
      costs,
      quarters([base, base, base, base, base - unit])
    );
    const a = report.older.groups.all,
      b = report.recent.groups.all,
      g = report.pooled.groups.all;
    expect(a.unchangedBook).toBe(1);
    expect(a.fill.refresh.forecast).toBe(b.fill.refresh.forecast);
    expect(a.update.refresh.forecast).toBe(b.update.refresh.forecast);
    expect(a.update.shock.forecast).toBe(b.update.shock.forecast);
    expect(a.fill.shock.forecast).toBe(b.fill.shock.forecast);
    expect(g.fill.shock.bias).toBeCloseTo(g.fill.shock.forecast! - 0.5);
    expect(g.fill.shock.brier).toBeCloseTo((g.fill.shock.forecast! - 0.5) ** 2 + 0.25);
    expect(g.fill.constant).toEqual({ n: 2, observed: 0.5, forecast: 1, brier: 0.5, bias: 0.5 });
    expect(g.update.constant).toEqual({ n: 2, observed: 0.5, forecast: 0, brier: 0.5, bias: -0.5 });
    expect(g.adverse).toMatchObject({
      updated: 1,
      constantAbstained: 1,
      refreshAll: { n: 1, observed: 1 },
      shockAll: { n: 1, observed: 1 },
      shock: { n: 0, brier: null },
      refresh: { n: 0, brier: null },
      constant: { n: 0, bias: null },
    });
    expect(g.matched).toMatchObject({ n: 2, surge: { n: 2, brier: 0.4525 }, bidAccess: { n: 2, forecast: 0.9523 } });
    expect(g.update.refresh.forecast).toBe(0.0202);
    expect(g.fill.refresh.forecast).toBe(0.9898);
    expect(g.adverse.refreshAll).toMatchObject({ brier: 0.25, bias: -0.5 });
    expect(g.matchedShockThree.n).toBe(0);
    expect(g.zeroSupport.noUpdates).toBe(2);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it('uses all 502 trailing transitions and scales only the unconditional event rates by lag', () => {
    const high = 120n * unit;
    const recent = panel(
      [high, base],
      base,
      Array.from({ length: 251 }, (_, i) => 2 * i)
    );
    const pools = quarters([high, high, base, high + unit, base]);
    const report = calibrateShock({ older: panel(), recent }, costs, pools);
    const clocks = report.intrahour.clocks;
    expect(clocks.map((c) => c.delayMinutes)).toEqual([15, 30, 45, 60]);
    expect(clocks.map((c) => c.groups.rapidUp.update.constant.forecast)).toEqual([0.25, 0.5, 0.75, 1]);
    expect(clocks.map((c) => c.groups.rapidUp.adverse.constant.forecast)).toEqual([null, 0.5, 0.5, 0.5]);
    expect(clocks.map((c) => c.groups.rapidUp.adverse.constant.observed)).toEqual([null, 1, 0, 1]);
    expect(clocks.map((c) => c.groups.rapidUp.fill.constant.forecast)).toEqual([0.875, 0.75, 0.625, 0.5]);
    expect(clocks.map((c) => c.groups.rapidUp.fill.constant.brier)).toEqual([0.015625, 0.5625, 0.140625, 0.25]);
    expect(clocks.every((c) => c.groups.rapidUp.matchedShockThree.n === 1)).toBe(true);
    expect(clocks[3].groups).toEqual(report.recent.groups);
    expect(clocks[3].weekly).toEqual(report.recent.weekly);
  });

  it('drops the oldest miss before making the next prediction and counts over-cap outcomes', () => {
    const older = panel([base, 110n * unit, 1500n * unit], base, [0]);
    const report = calibrateShock({ older, recent: panel([90n * unit, base]) }, costs, new Map());
    expect(report.older.groups.ordinary.fill.constant.forecast).toBe(0.998);
    expect(report.older.groups.rapidUp).toMatchObject({
      n: 1,
      excess: 1,
      stale: 0,
      fill: { constant: { forecast: 1 } },
      matched: { n: 0 },
      zeroSupport: { refresh: 1, surge: 1, bidAccess: 1 },
    });
    expect(report.recent.groups.rapidDown).toMatchObject({ n: 1, fills: 1, matched: { n: 0 } });
    expect(report.intrahour.incomplete).toBe(1);
  });

  it('preserves the original impact and slippage gates and pairs only complete quarter books', () => {
    const boundary = 19n * (unit - costs.buyRate / 100n);
    const older = panel(undefined, boundary - 1n),
      recent = panel([base, base, base]);
    const pools = quarters(Array<bigint>(9).fill(base));
    pools.delete(502 * 3600000 + 1800000);
    const report = calibrateShock({ older, recent }, costs, pools);
    expect(report.older.skipped.impact).toBe(1);
    expect(calibrateShock({ older: panel(undefined, boundary), recent }, costs, pools).older.groups.all.n).toBe(1);
    expect(report.intrahour).toMatchObject({ eligible: 2, incomplete: 1 });
    expect(report.intrahour.clocks.every((c) => c.groups.all.n === 1)).toBe(true);
    expect(() => calibrateShock({ older, recent }, { ...costs, slip: 0n }, pools)).toThrow();
    pools.set(504 * 3600000, [base, base + 1n]);
    expect(() => calibrateShock({ older, recent }, costs, pools)).toThrow(/disagree/);
  });

  it('requires each fixed panel digest before loading costs and accepts no other study', () => {
    loaders.comparisonPanels.mockReturnValue({ older: panel(), recent: panel() });
    const older = '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9';
    const recent = '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd';
    loaders.panelDigest.mockReturnValueOnce('wrong').mockReturnValueOnce(older).mockReturnValueOnce('wrong');
    expect(shockCalibration).toThrow();
    expect(shockCalibration).toThrow();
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
    expect(shockCalibration).toThrow();
    expect(loaders.smartIntrahour).not.toHaveBeenCalled();
    loaders.smartIntrahour.mockReturnValue({ pools: quarters() });
    const report = shockCalibration();
    expect(report.pooled.groups.all.n).toBe(2);
    expect(report.intrahour.clocks[0].groups.all.n).toBe(1);
    expect(loaders.smartIntrahour).toHaveBeenCalledWith(15, 'mock', 'mock', 'mock', 'nine', 'ten');
    expect(loaders.comparisonPanels.mock.calls).toEqual(Array(4).fill(['smart-ten-forward']));
  });
});

it('matches signed absolute moves without echoes and gives each shared speed equal weight', () => {
  const prob = { fill: 5000, update: 7500, adverse: 6666 };
  const sample = {
    hourBps: 175,
    extreme: false,
    echo: false,
    fill: true,
    update: false,
    refresh: prob,
    shock: { ...prob, fill: 10000 },
  };
  const tail = { ...sample, extreme: true, update: true, fill: false };
  const same = equalShockMoves([
    sample,
    sample,
    tail,
    { ...sample, hourBps: -175, fill: false },
    { ...tail, hourBps: -175, fill: true },
    { ...sample, hourBps: 201 },
    { ...tail, hourBps: 201, echo: true },
    { ...tail, hourBps: -201 },
  ]);
  expect(same.all).toMatchObject({
    moves: 2,
    normal: { hours: 3, fill: 0.5, update: 0, shock: { brier: 0.5 } },
    extreme: { hours: 2, fill: 0.5, update: 1, refresh: { brier: 0.25 } },
  });
  expect(same.up.extreme.fill).toBe(0);
  expect(same.down.normal.fill).toBe(0);
  expect(equalShockMoves([sample]).all.normal.fill).toBeNull();
});
