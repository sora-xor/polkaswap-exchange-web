import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { changeVolatility, volatilityWindows } from '@/components/shared/Chart/changeVolatility';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

/** Create chronological hourly samples. An omitted reading leaves its UTC slot empty. */
function series(...levels: (string | null)[]): ClosedSeries {
  const first = Date.UTC(2026, 0, 1);
  const step = 3_600_000;
  return {
    first,
    step,
    slots: levels.length,
    unit: { currency: '€', rate: 2 },
    samples: levels.flatMap((level, i) =>
      level === null ? [] : [{ timestamp: first + step * i, value: FPNumber.fromNatural(level) }]
    ),
  };
}

describe('changeVolatility', () => {
  it('keeps signed changes in the original units and computes their population standard deviation', () => {
    const result = changeVolatility(series('10', '12', '10', '10', '15', '14'), 3, false);
    expect(result.map((p) => p.change?.toString() ?? null)).toEqual([null, '2', '-2', '0', '5', '-1']);
    // Python Decimal reference from deviations about each window’s mean.
    expect(result.map((p) => p.sigma?.value.toFixed(24) ?? null)).toEqual([
      null,
      null,
      null,
      '1.632993161855452065464856',
      '2.943920288775948951588014',
      '2.624669291337270339895011',
    ]);
  });

  it('withdraws both endpoints of a repeated timestamp even when duplicates are separated', () => {
    const data = series('1', '2', '3', '4', '5', '6', '7', '8');
    data.samples[7].timestamp = data.samples[2].timestamp;
    const result = changeVolatility(data, 3, false);
    expect(result.map((p) => Boolean(p.change))).toEqual([false, true, false, false, true, true, true, false]);
    expect(result.map((p) => Boolean(p.sigma))).toEqual([false, false, false, false, false, false, true, false]);
  });

  it('counts a fall to zero as −100% and waits for a new complete window after a zero baseline', () => {
    const result = changeVolatility(series('100', '125', '100', '0', '0', '50', '75', '75', '150'), 3, true);
    expect(result.map((p) => p.change?.toString() ?? null)).toEqual([
      null,
      '25',
      '-20',
      '-100',
      null,
      null,
      '50',
      '0',
      '100',
    ]);
    expect(result[3].sigma?.value.toFixed(24)).toBe('51.693541397569408759991770');
    expect(result.slice(4, 8).every((p) => p.sigma === null)).toBe(true);
    expect(result[8].sigma?.value.toFixed(24)).toBe('40.824829046386301636621401');
  });

  it('distinguishes true zero volatility from unavailable percentage changes', () => {
    const flat = series('0', '0', '0', '0');
    expect(changeVolatility(flat, 3, false)[3].sigma?.isZero()).toBe(true);
    expect(changeVolatility(flat, 3, true).every((p) => p.change === null && p.sigma === null)).toBe(true);
    const growth = changeVolatility(series('27', '36', '48', '64'), 3, true);
    expect(growth[3].change?.value.toFixed(24)).toBe('33.333333333333333333333333');
    expect(growth[3].sigma?.isZero()).toBe(true);
  });

  it('restarts after a missing UTC slot without inserting a synthetic sample or retaining earlier changes', () => {
    const data = series('2', '4', '9', '3', null, '10', '11', '12', '13', '14');
    const result = changeVolatility(data, 3, false);
    expect(result).toHaveLength(data.samples.length);
    expect(result[3].sigma?.isGtZero()).toBe(true);
    expect(result[4]).toEqual({ change: null, sigma: null });
    expect(result[5].change?.toString()).toBe('1');
    expect(result[6].sigma).toBeNull();
    expect(result[7].sigma?.isZero()).toBe(true);
    expect(result[8].sigma?.isZero()).toBe(true);
  });

  it('never uses an invalid amount or timestamp as either endpoint of a change', () => {
    for (const level of ['NaN', 'Infinity', '-1']) {
      const data = series('1', '2', level, '4', '5', '6', '7');
      const result = changeVolatility(data, 3, false);
      expect(result.map((p) => Boolean(p.change))).toEqual([false, true, false, false, true, true, true]);
      expect(result[5].sigma).toBeNull();
      expect(result[6].sigma?.isZero()).toBe(true);
    }
    const data = series('1', '2', '3', '4', '5');
    data.samples[2].timestamp++;
    expect(changeVolatility(data, 3, true).map((p) => Boolean(p.change))).toEqual([false, true, false, false, true]);
    data.samples[2].timestamp = data.samples[1].timestamp;
    expect(changeVolatility(data, 3, true).map((p) => Boolean(p.change))).toEqual([false, false, false, false, true]);
  });

  it('retains the variance of tiny changes after an enormous outlier leaves the window', () => {
    const base = 10n ** 65n;
    const data = series('0', '0', '0', '0', '0');
    [0n, 1n, 4n, 6n].forEach((offset, index) => {
      data.samples[index + 1].value = FPNumber.fromCodecValue(base + offset, 18);
    });
    const result = changeVolatility(data, 3, false);
    expect(result[3].sigma?.isGtZero()).toBe(true);
    expect(result[4].change?.toString()).toBe('0.000000000000000002');
    expect(result[4].sigma?.value.toExponential(24)).toBe('8.164965809277260327324280e-19');
  });

  it('preserves variation between nearly equal percentages on large balances without changing BigNumber settings', () => {
    const settings = BigNumber.config();
    const data = series('0', '0', '0', '0');
    data.samples.forEach((sample, i) => {
      sample.value = FPNumber.fromCodecValue(10n ** 100n + BigInt(i), 18);
    });
    const result = changeVolatility(data, 3, true);
    expect(result[1].change?.value.toExponential()).toBe('1e-98');
    expect(result[3].sigma?.value.toExponential(24)).toBe('8.164965809277260327324280e-199');
    expect(BigNumber.config()).toEqual(settings);
  });

  it('slides a 90-change window over all 366 daily readings', () => {
    const data = series(...Array.from({ length: 366 }, (_, i) => String(BigInt(i) ** 2n)));
    data.step *= 24;
    data.samples.forEach((sample, i) => {
      sample.timestamp = data.first + i * data.step;
    });
    const result = changeVolatility(data, 90, false);
    expect(result.filter((p) => p.sigma !== null)).toHaveLength(276);
    for (const index of [90, 181, 365])
      expect(result[index].sigma?.value.toFixed(24)).toBe('51.958316626567749752316084');
  });

  it('preserves available per-step changes for unsupported widths and insufficient history', () => {
    expect(changeVolatility(series(), 3, false)).toEqual([]);
    const data = series('1', '2', '4', '8');
    for (const size of [0, 2, 3.5, 4, 91, Infinity, NaN]) {
      const result = changeVolatility(data, size, true);
      expect(result[3].change?.toString()).toBe('100');
      expect(result.every((p) => p.sigma === null)).toBe(true);
    }
    for (const overrides of [{ first: -1 }, { step: 0 }, { slots: NaN }]) {
      const result = changeVolatility({ ...data, ...overrides }, 3, true);
      expect(result.every((p) => p.change === null && p.sigma === null)).toBe(true);
    }
  });
});

describe('volatilityWindows', () => {
  it('shares signed changes across distinct supported windows and preserves the original single-window output', () => {
    const data = series('7', '4', '0', '9', '2', '3', '5', '6', null, '2', '4', '8', '2', '1');
    for (const relative of [true, false]) {
      const windows = volatilityWindows(data, [4, 3, 4, 2, -1, 91, 3.5, NaN, 90], relative);
      expect([...windows.keys()]).toEqual([4, 3, 90]);
      for (const [size, points] of windows) {
        expect(points.map(({ change, sigma }) => ({ change, sigma }))).toEqual(changeVolatility(data, size, relative));
        points.forEach((point, i) => expect(point.change).toBe(windows.get(3)![i].change));
      }
      expect(windows.get(90)!.every((p) => p.percentile === null && p.downside === null)).toBe(true);
    }
    expect(volatilityWindows(data, [], true).size).toBe(0);
    expect(volatilityWindows(series(), [3], false).get(3)).toEqual([]);
  });

  it('assigns tied deviations the midpoint percentile independently for each horizon', () => {
    const windows = volatilityWindows(series('0', '0', '0', '0', '1', '1', '1'), [3, 4, 6], false);
    const ranks = (size: number) => windows.get(size)!.map((p) => p.percentile?.toString() ?? null);
    expect(ranks(3)).toEqual([null, null, null, '12.5', '62.5', '62.5', '62.5']);
    expect(ranks(4)).toEqual([null, null, null, null, '50', '50', '50']);
    expect(ranks(6)).toEqual([null, null, null, null, null, null, '50']);
  });

  it('uses only complete windows for ranking across gaps and excludes stale squared changes', () => {
    const windows = volatilityWindows(series('1', '2', '3', '4', null, '10', '12', '9', '13'), [3, 4], false);
    const rows = windows.get(3)!;
    expect(rows.map((row) => row.percentile?.toString() ?? null)).toEqual([
      null,
      null,
      null,
      '25',
      null,
      null,
      null,
      '75',
    ]);
    expect(rows[7].downside?.value.toFixed(24)).toBe('31.034482758620689655172414');
    expect(windows.get(4)!.every((row) => row.sigma === null && row.percentile === null && row.downside === null)).toBe(
      true
    );
  });

  it('measures downside as the share of squared changes from negative moves, including departing observations', () => {
    const windows = volatilityWindows(series('10', '7', '11', '11', '9'), [3, 4], false);
    expect(windows.get(3)!.map((p) => p.downside?.toString() ?? null)).toEqual([null, null, null, '36', '20']);
    expect(windows.get(4)![4].downside?.value.toFixed(24)).toBe('44.827586206896551724137931');
  });

  it('distinguishes zero variation from a zero total of squared changes', () => {
    for (const [levels, expected] of [
      [['1', '2', '3', '4'], '0'],
      [['4', '3', '2', '1'], '100'],
      [['1', '1', '1', '1'], null],
    ] as const) {
      const row = volatilityWindows(series(...levels), [3], false).get(3)![3];
      expect(row.sigma?.isZero()).toBe(true);
      expect(row.percentile?.toString()).toBe('50');
      expect(row.downside?.toString() ?? null).toBe(expected);
    }
  });

  it('weights relative declines by percentage and restarts after a zero denominator', () => {
    const rows = volatilityWindows(series('100', '125', '100', '0', '10', '20', '40', '80'), [3], true).get(3)!;
    expect(rows[3].downside?.value.toFixed(24)).toBe('94.331065759637188208616780');
    expect(rows[3].percentile?.toString()).toBe('75');
    expect(rows.slice(4, 7).every((p) => p.downside === null && p.percentile === null)).toBe(true);
    expect(rows[7].downside?.isZero()).toBe(true);
    expect(rows[7].percentile?.toString()).toBe('25');
  });

  it('orders distinct deviations even when a single atomic unit separates enormous changes', () => {
    const data = series('0', '0', '0', '0', '0');
    const base = 10n ** 60n;
    [0n, base, base, base, 2n * base + 1n].forEach((amount, i) => {
      data.samples[i].value = FPNumber.fromCodecValue(amount, 18);
    });
    const rows = volatilityWindows(data, [3], false).get(3)!;
    expect(rows[3].sigma!.lt(rows[4].sigma!)).toBe(true);
    expect(rows.slice(3).map((p) => p.percentile?.toString())).toEqual(['25', '75']);
  });
});
