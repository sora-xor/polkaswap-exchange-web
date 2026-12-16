import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import type { ClosedSeries } from '@/components/shared/Chart/relationshipSources';
import { shockAnalysis } from '@/components/shared/Chart/shockAnalysis';
import { FPNumber } from '@/lib/substrate/math';

/** Preserve each UTC slot even when a closed reading is absent. */
function series(...levels: (string | null)[]): ClosedSeries {
  const first = Date.UTC(2025, 0, 1);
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

describe('shockAnalysis', () => {
  it('seeds with the RMS of the first n changes and never classifies the seed', () => {
    const rows = shockAnalysis(series('0', '1', '0', '1', '3'), 3, 2);
    expect(rows.map((p) => p.change?.toString() ?? null)).toEqual([null, '1', '-1', '1', '2']);
    expect(rows.slice(0, 3).every((p) => p.rms === null)).toBe(true);
    expect(rows[3]).toEqual({
      change: FPNumber.ONE,
      prior: null,
      rms: FPNumber.ONE,
      limit: null,
      multiple: null,
      side: null,
      upShare: null,
      downShare: null,
    });
    expect(rows[4].prior).toBe(rows[3].rms);
    expect(rows[4].limit?.toString()).toBe('2');
    expect(rows[4].multiple?.toString()).toBe('2');
    expect(rows[4].side).toBeNull();
    expect(rows[4].rms?.value.toFixed(24)).toBe('1.414213562373095048801689');
    expect(rows[4].upShare?.isZero()).toBe(true);
    expect(rows[4].downShare?.isZero()).toBe(true);
  });

  it('classifies against the preceding RMS and propagates each side’s contribution through ordinary changes', () => {
    // Independent Python Fraction reference. Successive moments are 1, 2, 13/3, 101/9, 211/27.
    const rows = shockAnalysis(series('0', '1', '0', '1', '3', '0', '5', '6'), 3, 2);
    expect(rows.slice(4).map((row) => row.side)).toEqual([null, 'low', 'high', null]);
    expect(rows[5].multiple?.value.toFixed(24)).toBe('2.121320343559642573202533');
    expect(rows[5].downShare?.value.toFixed(24)).toBe('69.230769230769230769230769');
    expect(rows[6].upShare?.value.toFixed(24)).toBe('74.257425742574257425742574');
    expect(rows[6].downShare?.value.toFixed(24)).toBe('17.821782178217821782178218');
    expect(rows[7].upShare?.value.toFixed(24)).toBe('71.090047393364928909952607');
    expect(rows[7].downShare?.value.toFixed(24)).toBe('17.061611374407582938388626');
    expect(rows[7].rms?.value.toFixed(24)).toBe('2.795499027868694290026699');
  });

  it.each(['high', 'low'] as const)(
    'recognizes a %s departure from a zero baseline without dividing by zero',
    (side) => {
      const level = side === 'high' ? '15' : '5';
      const rows = shockAnalysis(series('10', '10', '10', '10', '10', level, level), 3, 4);
      expect(rows[4].side).toBeNull();
      expect(rows[4].upShare).toBeNull();
      expect(rows[4].downShare).toBeNull();
      expect(rows[5].side).toBe(side);
      expect(rows[5].limit?.isZero()).toBe(true);
      expect(rows[5].multiple).toBeNull();
      expect(rows[5].upShare?.toString()).toBe(side === 'high' ? '100' : '0');
      expect(rows[5].downShare?.toString()).toBe(side === 'low' ? '100' : '0');
      expect(rows[6].multiple?.isZero()).toBe(true);
      expect(rows[6].side).toBeNull();
      expect(rows[6].upShare?.toString()).toBe(rows[5].upShare?.toString());
      expect(rows[6].downShare?.toString()).toBe(rows[5].downShare?.toString());
    }
  );

  it.each([2, 3, 4] as const)('distinguishes equality at %d× from a one-unit crossing on either side', (factor) => {
    const config = BigNumber.config();
    const base = 10n ** 90n;
    const baseline = BigInt(factor + 1) * base;
    for (const direction of [1n, -1n]) {
      for (const extra of [-1n, 0n, 1n]) {
        const data = series('0', '0', '0', '0', '0');
        const last = direction * (BigInt(factor) * base + extra);
        [base, 0n, base, 0n, last].forEach((offset, i) => {
          data.samples[i].value = FPNumber.fromCodecValue(baseline + offset, 18);
        });
        const row = shockAnalysis(data, 3, factor)[4];
        expect(row.multiple?.value.toFixed(3)).toBe(factor.toFixed(3));
        expect(row.side).toBe(extra <= 0n ? null : direction === 1n ? 'high' : 'low');
      }
    }
    expect(BigNumber.config()).toEqual(config);
  });

  it('restarts the seed and clears shock shares after a missing UTC slot', () => {
    const data = series('0', '0', '0', '0', '4', null, '2', '3', '4', '5', '6');
    const rows = shockAnalysis(data, 3, 3);
    expect(rows).toHaveLength(data.samples.length);
    expect(rows[4].upShare?.toString()).toBe('100');
    expect(rows[5].change).toBeNull();
    expect(rows.slice(5, 8).every((row) => row.rms === null)).toBe(true);
    expect(rows[8].rms?.toString()).toBe('1');
    expect(rows[8].prior).toBeNull();
    expect(rows[9].upShare?.isZero()).toBe(true);
  });

  it('excludes negative, nonfinite, duplicate and misaligned readings from both ends of a change', () => {
    for (const bad of ['-1', 'Infinity', 'NaN']) {
      const rows = shockAnalysis(series('0', '2', bad, '3', '4', '5', '6'), 3, 2);
      expect(rows.map((p) => Boolean(p.change))).toEqual([false, true, false, false, true, true, true]);
      expect(rows[6].rms?.toString()).toBe('1');
    }
    const data = series('0', '1', '2', '3', '4', '5', '6', '7');
    data.samples[2].timestamp++;
    data.samples[7].timestamp = data.samples[5].timestamp;
    const rows = shockAnalysis(data, 3, 2);
    expect(rows.map((p) => Boolean(p.change))).toEqual([false, true, false, false, true, false, false, false]);
  });

  it('retains the exact recurrence for a 90-change seed over 366 daily readings', () => {
    const data = series(...Array.from({ length: 366 }, (_, index) => String(index % 17)));
    data.step *= 24;
    data.samples.forEach((sample, i) => {
      sample.timestamp = data.first + i * data.step;
    });
    const rows = shockAnalysis(data, 90, 2);
    expect(rows.filter((p) => p.prior)).toHaveLength(275);
    expect(rows[90].rms?.value.toFixed(24)).toBe('3.894440481849307536887395');
    expect(rows[365].rms?.value.toFixed(24)).toBe('3.989532796782321664828497');
    expect(rows[365].downShare?.value.toFixed(24)).toBe('89.947683316602114151018114');
    expect(rows[365].upShare?.isZero()).toBe(true);
  });

  it('withholds calculations when the width, factor or calendar metadata is invalid', () => {
    expect(shockAnalysis(series(), 3, 2)).toEqual([]);
    const data = series('0', '1', '2', '3', '10');
    for (const size of [0, 2, 3.5, 91, Infinity, NaN]) {
      const rows = shockAnalysis(data, size, 2);
      expect(rows[4].change?.toString()).toBe('7');
      expect(rows.every((p) => p.rms === null)).toBe(true);
    }
    expect(shockAnalysis(data, 3, 5 as 2).every((p) => p.rms === null)).toBe(true);
    for (const overrides of [{ first: -1 }, { step: 0 }, { slots: NaN }]) {
      const rows = shockAnalysis({ ...data, ...overrides }, 3, 2);
      expect(rows.every((p) => p.change === null && p.rms === null)).toBe(true);
    }
  });
});
