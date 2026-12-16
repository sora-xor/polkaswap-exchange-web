import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { outlierFences } from '@/components/shared/Chart/outlierFences';
import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { FPNumber } from '@/lib/substrate/math';

const hour = 3_600_000;

/** Build a closed history with a non-unit display rate to check that amounts stay in native units. */
function series(amounts: string[], step = hour): ClosedSeries {
  const first = Date.UTC(2026, 0, 1);
  return {
    first,
    step,
    slots: amounts.length,
    unit: { currency: '¥', rate: 150 },
    samples: amounts.map((amount, i) => ({ timestamp: first + i * step, value: FPNumber.fromNatural(amount) })),
  };
}

describe('outlierFences', () => {
  it('uses type-7 quartiles of the preceding readings only, without clipping negative fences', () => {
    const data = series(['5', '1', '10', '2', '1000']);
    const results = outlierFences(data, 4, 1.5);
    expect(results.slice(0, 4)).toEqual([null, null, null, null]);
    const point = results[4]!;
    expect([point.q1, point.median, point.q3, point.lower, point.upper].map(String)).toEqual([
      '1.75',
      '3.5',
      '6.25',
      '-5',
      '13',
    ]);
    expect(point.side).toBe('high');
    expect(point).not.toHaveProperty('mad');
    expect(point).not.toHaveProperty('score');
    expect(data.samples.map(({ value }) => value.toString())).toEqual(['5', '1', '10', '2', '1000']);
  });

  it.each([
    ['1.999999999999999999', 'low'],
    ['2', null],
    ['10', null],
    ['10.000000000000000001', 'high'],
  ])('uses strict comparisons against both fences for %s', (amount, side) => {
    const data = series(['4', '6', '8', amount]);
    expect(outlierFences(data, 3, 1.5)[3]?.side).toBe(side);
    const wider = outlierFences(data, 3, 3)[3]!;
    expect(wider.lower.toString()).toBe('-1');
    expect(wider.upper.toString()).toBe('13');
    expect(wider.side).toBeNull();
  });

  it('evicts only one copy of each tie and flags departures from a zero-IQR baseline', () => {
    const data = series(['0', '0', '10', '10', '10', '20', '20', '20', '0']);
    const points = outlierFences(data, 3, 1.5).slice(3);
    expect(points.map((point) => point?.median.toString())).toEqual(['0', '10', '10', '10', '20', '20']);
    expect(points.map((point) => point?.side)).toEqual([null, null, 'high', null, null, 'low']);
    expect(points[2]!.lower.eq(points[2]!.upper)).toBe(true);
    const zeros = outlierFences(series(['0', '0', '0', '0', '1']), 3, 3);
    expect(zeros[3]?.side).toBeNull();
    expect(zeros[4]?.side).toBe('high');
  });

  it('retains eighths of a codec unit against a large baseline without changing global decimal precision', () => {
    const config = BigNumber.config();
    const base = 10n ** 65n;
    const data = series(['0', '0', '0', '1', '1']);
    for (const sample of data.samples)
      sample.value = FPNumber.fromCodecValue(base + BigInt(sample.value.toString()), 18);
    const point = outlierFences(data, 4, 1.5)[4]!;
    const baseline = data.samples[0].value.value;
    expect(point.q3.value.minus(baseline).toFixed()).toBe('0.00000000000000000025');
    expect(point.lower.value.minus(baseline).toFixed()).toBe('-0.000000000000000000375');
    expect(point.upper.value.minus(baseline).toFixed()).toBe('0.000000000000000000625');
    expect(point.side).toBe('high');
    expect(outlierFences(data, 4, 3)[4]?.side).toBeNull();
    expect(BigNumber.config()).toEqual(config);
  });

  it('starts over after a missing interval without inserting a sample for it', () => {
    const data = series(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    data.samples.splice(4, 1);
    const result = outlierFences(data, 3, 1.5);
    expect(result.map((point) => point?.median.toString() ?? null)).toEqual([
      null,
      null,
      null,
      '2',
      null,
      null,
      null,
      '7',
    ]);
  });

  it('rejects both copies of a timestamp even if separated in the input', () => {
    for (const duplicate of [4, 8]) {
      const data = series(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
      data.samples[duplicate].timestamp = data.samples[3].timestamp;
      const result = outlierFences(data, 3, 1.5);
      expect(result[3]).toBeNull();
      expect(result[duplicate]).toBeNull();
      expect(result[duplicate === 4 ? 8 : 7]?.side).toBeNull();
    }
  });

  it('restarts the window after an invalid amount or an off-grid reading', () => {
    for (const invalid of ['-1', 'NaN', 'Infinity', 'off-grid']) {
      const data = series(['1', '2', '3', '4', '5', '6', '7', '8']);
      if (invalid === 'off-grid') data.samples[3].timestamp += 1;
      else data.samples[3].value = new FPNumber(invalid);
      expect(outlierFences(data, 3, 1.5).map(Boolean)).toEqual([false, false, false, false, false, false, false, true]);
    }
  });

  it('preserves fractional quartiles of indivisible amounts over 90-day windows', () => {
    const data = series(
      Array.from({ length: 366 }, (_, i) => String(i)),
      24 * hour
    );
    for (const [i, sample] of data.samples.entries()) sample.value = FPNumber.fromNatural(i, 0);
    const results = outlierFences(data, 90, 3);
    expect(results.filter(Boolean)).toHaveLength(276);
    for (const i of [90, 182, 365]) {
      const point = results[i]!;
      expect(point.q1.toString()).toBe(`${i - 68}.25`);
      expect(point.median.toString()).toBe(`${i - 46}.5`);
      expect(point.q3.toString()).toBe(`${i - 24}.75`);
    }
  });

  it('returns aligned nulls for invalid settings, calendar bounds and insufficient history', () => {
    const data = series(['1', '2', '3', '4']);
    const empty = [null, null, null, null];
    expect(outlierFences(series([]), 3, 3)).toEqual([]);
    for (const size of [0, 2, 3.5, 4, NaN]) expect(outlierFences(data, size, 3)).toEqual(empty);
    const long = series(Array(92).fill('1'));
    expect(outlierFences(long, 91, 3)).toEqual(Array(92).fill(null));
    expect(outlierFences(data, 3, 2 as 3)).toEqual(empty);
    for (const invalid of [{ first: -1 }, { first: 1 }, { step: 0 }, { slots: 3 }, { slots: Infinity }]) {
      expect(outlierFences({ ...data, ...invalid }, 3, 3)).toEqual(empty);
    }
  });
});

describe('modified z-score fences', () => {
  it('uses both middle deviations for an even prior window and keeps level units separate from the score', () => {
    const point = outlierFences(series(['5', '1', '10', '2', '1000']), 4, 'mad')[4]!;
    // Python Decimal reference. Sorted deviations from 3.5 are 1.5, 1.5, 2.5, 6.5.
    expect([point.q1, point.median, point.q3, point.mad].map(String)).toEqual(['1.75', '3.5', '6.25', '2']);
    expect(point.lower.value.toFixed(26)).toBe('-6.87821553255627680035167325');
    expect(point.upper.value.toFixed(26)).toBe('13.87821553255627680035167325');
    expect(point.score?.toString()).toBe('336.0645179375');
    expect(point.side).toBe('high');
  });

  it('preserves skewed quartiles even when they are outside the score limits', () => {
    const data = series(['0', '1', '1', '2', '2', '100', '200', '0']);
    const point = outlierFences(data, 7, 'mad')[7]!;
    expect(point.q3.toString()).toBe('51');
    expect(point.upper.value.toFixed(26)).toBe('7.18910776627813840017583662');
    expect(point.mad?.toString()).toBe('1');
    expect(point.score?.toString()).toBe('-1.3489795');
    expect(point.side).toBeNull();
  });

  it.each([
    ['6.499999999999999999', 'low'],
    ['6.5', null],
    ['13.5', null],
    ['13.500000000000000001', 'high'],
  ])('compares %s strictly against ±3.5 before rounding', (amount, side) => {
    const data = series(['9.32551025', '10', '10.67448975', amount]);
    const point = outlierFences(data, 3, 'mad')[3]!;
    expect(point.lower.toString()).toBe('6.5');
    expect(point.upper.toString()).toBe('13.5');
    expect(point.score?.value.abs().toFixed(2)).toBe('3.50');
    expect(point.side).toBe(side);
  });

  it('withholds scores on zero MAD and resumes as soon as the prior window has dispersion', () => {
    const data = series(['0', '0', '0', '1', '2', '1', '2']);
    const points = outlierFences(data, 3, 'mad');
    expect(points.map(Boolean)).toEqual([false, false, false, false, false, true, false]);
    expect(points[5]?.score?.isZero()).toBe(true);
    expect(points[5]?.side).toBeNull();
  });

  it('requires a fresh consecutive baseline after a missing or duplicated hour', () => {
    const data = series(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    data.samples.splice(4, 1);
    expect(outlierFences(data, 3, 'mad').map(Boolean)).toEqual([false, false, false, true, false, false, false, true]);
    data.samples[4].timestamp = data.samples[3].timestamp;
    expect(outlierFences(data, 3, 'mad').every((point) => point === null)).toBe(true);
  });

  it('retains tiny spreads and exact offsets from large balances without modifying global precision', () => {
    const config = BigNumber.config();
    for (const [base, decimals] of [
      ['1e65', 18],
      ['0', 200],
    ] as const) {
      const data = series(['0', '1', '2', '7']);
      for (const sample of data.samples) {
        sample.value = new FPNumber(sample.value.value.shiftedBy(-decimals).plus(base), decimals);
      }
      const point = outlierFences(data, 3, 'mad')[3]!;
      expect(point.mad?.value.shiftedBy(decimals).toFixed()).toBe('1');
      expect(point.upper.value.minus(base).shiftedBy(decimals).toFixed(18)).toBe('6.189107766278138400');
      expect(point.score?.toString()).toBe('4.0469385');
      expect(point.side).toBe('high');
    }
    expect(BigNumber.config()).toEqual(config);
  });

  it('keeps both central ranks through a year of rolling 90-day windows', () => {
    const data = series(
      Array.from({ length: 366 }, (_, i) => String(i)),
      24 * hour
    );
    const points = outlierFences(data, 90, 'mad').filter(Boolean);
    expect(points).toHaveLength(276);
    expect(points.every((point) => point?.mad?.toString() === '22.5')).toBe(true);
    expect(points.at(-1)?.median.toString()).toBe('319.5');
  });
});
