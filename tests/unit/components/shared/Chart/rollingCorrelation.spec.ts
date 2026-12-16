import BigNumber from 'bignumber.js';
import { describe, expect, it } from 'vitest';

import { analyzeRelationship } from '@/components/shared/Chart/relationship';
import type { MatchedSeries } from '@/components/shared/Chart/relationshipSources';
import { rollingCorrelations } from '@/components/shared/Chart/rollingCorrelation';
import { FPNumber } from '@/lib/substrate/math';

const first = Date.UTC(2025, 0, 1);
const hour = 3_600_000;

/** Build already matched observations in chronological UTC slots. */
function series(xs: string[], ys = xs, step = hour): MatchedSeries {
  return {
    first,
    step,
    slots: xs.length,
    xUnit: { currency: '$', rate: 1 },
    yUnit: { token: 'XOR' },
    pairs: xs.map((value, i) => ({
      timestamp: first + i * step,
      x: FPNumber.fromNatural(value),
      y: FPNumber.fromNatural(ys[i]),
    })),
  };
}

describe('rollingCorrelations', () => {
  it('indexes each trailing result by its last pair, preserving real zero correlations', () => {
    const data = series(['0', '1', '2', '3', '4'], ['1', '2', '3', '2', '1']);
    const values = rollingCorrelations(data, 3);
    expect(values.map((v) => v?.pearson.toString() ?? null)).toEqual([null, null, '1', '0', '-1']);
    expect(values.map((v) => v?.spearman.toString() ?? null)).toEqual([null, null, '1', '0', '-1']);
  });

  it('recomputes local tied midranks when observations enter and leave the window', () => {
    const data = series(['0', '0', '2', '3', '4', '4', '2', '2', '1'], ['0', '1', '1', '4', '4', '1', '2', '4', '4']);
    const results = rollingCorrelations(data, 5).slice(4);
    // Independently centered five-pair samples, including ties that change size on both axes.
    expect(results.map((v) => [v?.pearson.value.toFixed(24), v?.spearman.value.toFixed(24)])).toEqual([
      ['0.896421457000795229976613', '0.892217816219193959904633'],
      ['0.490990253030982857848719', '0.444261658319319267976760'],
      ['0.329690236697893502358992', '0.250000000000000000000000'],
      ['-0.176776695296636881100211', '-0.176776695296636881100211'],
      ['-0.395284707521047416499862', '-0.412478955692152722567159'],
    ]);
  });

  it('omits windows constant on either side and resumes as soon as both sides vary', () => {
    const data = series(['1', '1', '1', '2', '3', '4', '5'], ['1', '2', '3', '3', '3', '2', '1']);
    const results = rollingCorrelations(data, 3);
    expect(results.map(Boolean)).toEqual([false, false, false, true, false, true, true]);
    expect(results[6]?.pearson.toString()).toBe('-1');
  });

  it('restarts after missing UTC slots and returns one entry per matched pair only', () => {
    const data = series(['0', '1', '2', '3', '4', '5', '6', '7']);
    data.pairs.splice(3, 1);
    expect(rollingCorrelations(data, 3).map((v) => v?.spearman.toString() ?? null)).toEqual([
      null,
      null,
      '1',
      null,
      null,
      '1',
      '1',
    ]);
  });

  it('excludes both copies of a duplicate timestamp and ignores misaligned points', () => {
    const data = series(['0', '1', '2', '3', '4', '5', '6']);
    data.pairs[3].timestamp += 1;
    expect(rollingCorrelations(data, 3).map(Boolean)).toEqual([false, false, true, false, false, false, true]);
    data.pairs[3].timestamp = data.pairs[2].timestamp;
    expect(rollingCorrelations(data, 3).map(Boolean)).toEqual([false, false, false, false, false, false, true]);
    data.slots = 6;
    expect(rollingCorrelations(data, 3).every((value) => value === null)).toBe(true);
  });

  it('rejects invalid amounts without poisoning the next complete window', () => {
    for (const side of ['x', 'y'] as const) {
      for (const value of ['-1', 'Infinity', 'NaN']) {
        const data = series(['0', '1', '2', '3', '4', '5', '6']);
        data.pairs[3][side] = FPNumber.fromNatural(value);
        expect(rollingCorrelations(data, 3).map(Boolean)).toEqual([false, false, true, false, false, false, true]);
      }
    }
  });

  it('keeps exact atomic differences through sliding updates against a huge baseline', () => {
    const config = BigNumber.config();
    const data = series(['0', '1', '2', '3', '4']);
    const base = 10n ** 65n;
    for (const [i, pair] of data.pairs.entries()) {
      pair.x = FPNumber.fromCodecValue(base + BigInt(i), 18);
      pair.y = FPNumber.fromCodecValue(base - BigInt(i), 18);
    }
    const values = rollingCorrelations(data, 3).slice(2);
    expect(values.map((v) => v?.pearson.toString())).toEqual(['-1', '-1', '-1']);
    expect(values.map((v) => v?.spearman.toString())).toEqual(['-1', '-1', '-1']);
    expect(BigNumber.config()).toEqual(config);
  });

  it('preserves near-zero Pearson coefficients even when two levels differ by just one base unit', () => {
    const data = series(['0', '1', '2']);
    const base = 10n ** 65n;
    data.pairs[0].y = FPNumber.fromCodecValue(base, 18);
    data.pairs[1].y = FPNumber.ZERO;
    data.pairs[2].y = FPNumber.fromCodecValue(base + 1n, 18);
    const value = rollingCorrelations(data, 3)[2]!;
    expect(value.pearson.value.toExponential(24)).toBe('8.660254037844386467637232e-66');
    expect(value.spearman.toString()).toBe('0.5');
  });

  it('matches independently sorted 90-day windows at the beginning, middle and end of a leap year', () => {
    const indices = Array.from({ length: 366 }, (_, i) => BigInt(i));
    const data = series(
      indices.map((i) => String((i * i) % 47n)),
      indices.map((i) => String((i * i * i) % 71n)),
      24 * hour
    );
    const results = rollingCorrelations(data, 90);
    expect(results.filter(Boolean)).toHaveLength(277);
    for (const end of [89, 181, 365]) {
      const full = analyzeRelationship(data.pairs.slice(end - 89, end + 1))!;
      const rolling = results[end]!;
      expect(rolling.pearson.value.toFixed(60)).toBe(full.pearson.value.toFixed(60));
      expect(rolling.spearman.value.toFixed(60)).toBe(full.spearman.value.toFixed(60));
    }
  });

  it('returns aligned nulls for insufficient observations, invalid window sizes or malformed calendar bounds', () => {
    expect(rollingCorrelations(series([]), 3)).toEqual([]);
    const data = series(['1', '2', '3']);
    for (const size of [0, 2, 3.5, 4, Infinity, NaN])
      expect(rollingCorrelations(data, size)).toEqual([null, null, null]);
    const long = series(Array.from({ length: 91 }, (_, index) => String(index)));
    expect(rollingCorrelations(long, 91)).toEqual(Array(91).fill(null));
    for (const overrides of [{ step: 0 }, { first: -1 }, { slots: NaN }]) {
      expect(rollingCorrelations({ ...data, ...overrides }, 3)).toEqual([null, null, null]);
    }
  });
});
