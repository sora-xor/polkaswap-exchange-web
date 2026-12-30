// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cscvDiagnostics, sharpeDiagnostics } from '../../../../scripts/bots/smart-validation-statistics';

describe('Smart Sharpe diagnostics', () => {
  it('recovers the 100-trial numerical example of Bailey and López de Prado (2014) to published precision', () => {
    // A two-point distribution with 105 low returns approximates the paper's
    // skew of -3 and kurtosis of 10. Set sample deviation to one and use two
    // observed Sharpes separated by sqrt(0.004) for a sample variance of 0.002.
    const n = 1250;
    const lows = 105;
    const rows = Array.from({ length: n }, (_, i) => {
      const z = i < lows ? -Math.sqrt((n - lows) / lows) : Math.sqrt(lows / (n - lows));
      const x = z * Math.sqrt((n - 1) / n) + 2.5 / Math.sqrt(250);
      return [x, x - Math.sqrt(0.004)];
    });
    const result = sharpeDiagnostics(rows, 0, [100]);
    expect(result.sharpe).toBeCloseTo(2.5 / Math.sqrt(250), 12);
    expect(result.sharpeDispersion).toBeCloseTo(Math.sqrt(0.002), 12);
    expect(result.sensitivity[1].expectedMaxSharpe).toBeCloseTo(0.113172001865132, 12);
    expect(result.sensitivity[1].dsr).toBeCloseTo(0.900405293333959, 12);
  });

  it('uses raw kurtosis, tested dispersion and the specified column, with stable extreme normal tails', () => {
    const rows = [-8, -3, 0, 4, 5, 6, 6, 6].map((x) => [-x, x, -2 * x]);
    const result = sharpeDiagnostics(rows, 1, [1000, 1, 3, 100, 1000, Number.MAX_SAFE_INTEGER]);
    expect(result.sharpe).toBeCloseTo(0.383885947974957, 12);
    expect(result.skewness).toBeCloseTo(-0.978459354725421, 12);
    expect(result.kurtosis).toBeCloseTo(2.549806094182827, 12);
    expect(result.psr).toBeCloseTo(0.801930816555951, 12);
    expect(result.sensitivity.map((row) => row.trials)).toEqual([1, 3, 100, 1000, Number.MAX_SAFE_INTEGER]);
    const [one, menu, hundred, thousand, largest] = result.sensitivity;
    expect(one).toEqual({ trials: 1, expectedMaxSharpe: 0, dsr: result.psr });
    expect(menu.dsr).toBeCloseTo(0.505167731051694, 12);
    expect(hundred.dsr).toBeCloseTo(0.051448817497047, 12);
    expect(thousand.dsr).toBeCloseTo(0.009619843771874, 12);
    expect(largest.expectedMaxSharpe).toBeCloseTo(3.669576305654167, 12);
    expect(largest.dsr! * 1e13).toBeCloseTo(1.897744216606, 10);
    expect(sharpeDiagnostics(rows, 0).psr).toBeCloseTo(1 - result.psr!, 12);
  });

  it('keeps idle periods, excludes constant columns from dispersion and retains them in the trial count', () => {
    const rows = [-1, 0, 0, 1].map((x) => [x * 1e-300, 1, 0, 1e300 * (x + 1)]);
    const result = sharpeDiagnostics(rows, 0);
    expect(result).toMatchObject({ validStrategies: 2, excludedStrategies: 2, periods: 4, psr: 0.5 });
    expect(result.kurtosis).toBeCloseTo(2, 12);
    expect(result.sensitivity[0].trials).toBe(4);
    expect(result.sharpeDispersion).toBeCloseTo(Math.sqrt(3) / 2, 12);
    for (const index of [1, 2]) {
      const invalid = sharpeDiagnostics(rows, index);
      expect(invalid).toMatchObject({ sharpe: null, skewness: null, kurtosis: null, psr: null });
      expect(invalid.sensitivity[0].dsr).toBeNull();
    }
  });

  it('withholds uncalibrated deflation and singular probability estimates', () => {
    const values = [1, 2, 3, 4];
    const identical = sharpeDiagnostics(
      values.map((x) => [x, x * 2]),
      0
    );
    expect(identical.sharpeDispersion).toBe(0);
    expect(identical.sensitivity).toEqual([{ trials: 2, expectedMaxSharpe: null, dsr: null }]);
    const single = sharpeDiagnostics(
      values.map((x) => [x]),
      0,
      [100]
    );
    expect(single.sharpeDispersion).toBeNull();
    expect(single.sensitivity[0].dsr).toBe(single.psr);
    expect(single.sensitivity[1].dsr).toBeNull();
    // For this two-point sample the two non-normality terms cancel the unit variance.
    const singular = values.map((x) => [x === 4 ? 2 + Math.sqrt(3) : 2 - 1 / Math.sqrt(3), x]);
    expect(sharpeDiagnostics(singular, 0).psr).toBeNull();
  });

  it('rejects ragged or nonfinite periods, missing strategy indices and invalid trial counts', () => {
    const rows = [[1], [2], [3], [4]];
    for (const invalid of [[], [[1]], [...rows, []], [...rows, [Infinity]], [...rows, [NaN]]]) {
      expect(() => sharpeDiagnostics(invalid, 0)).toThrow(RangeError);
    }
    for (const index of [-1, 1, 0.2, NaN]) expect(() => sharpeDiagnostics(rows, index)).toThrow(RangeError);
    for (const trials of [-1, 0, 0.5, NaN, 2 ** 53]) {
      expect(() => sharpeDiagnostics(rows, 0, [trials])).toThrow(RangeError);
    }
  });
});

describe('Combinatorially symmetric cross-validation', () => {
  it('scores every orientation exactly once for 14 blocks and ranks the winner out of sample', () => {
    const rows = Array.from({ length: 14 }, (_, i) => [i, i + 1, i - 1]);
    const result = cscvDiagnostics(rows);
    expect(result).toMatchObject({ splits: 3432, usableSplits: 3432, pbo: 0, pboUpper: 0, aboveMedian: 1 });
    expect(result.meanLogit).toBeCloseTo(Math.log(3), 12);
  });

  it('shares each vote among tied training winners independent of column order', () => {
    // Training on rows 1 and 2 splits its vote, with one winner below the
    // test median. The reverse has an exact test tie. Four other votes win.
    const rows = [
      [1, 1],
      [2, 2],
      [3, 10],
      [4, 11],
    ];
    const result = cscvDiagnostics(rows);
    expect(result).toEqual(cscvDiagnostics(rows.map(([a, b]) => [b, a])));
    expect(result).toMatchObject({
      splits: 6,
      tiedSelections: 1,
      medianTies: 1,
      belowMedian: 1 / 12,
      atMedian: 1 / 6,
      aboveMedian: 3 / 4,
      pbo: 1 / 12,
      pboUpper: 1 / 4,
    });
    expect(result.meanLogit).toBeCloseTo((2 * Math.log(2)) / 3, 12);
  });

  it('separates below-median reversals from exact test midranks', () => {
    const result = cscvDiagnostics([
      [-1, 3],
      [1, 2],
      [2, 1],
      [3, -1],
    ]);
    expect(result).toMatchObject({ usableSplits: 6, pbo: 2 / 3, atMedian: 1 / 3, aboveMedian: 0, pboUpper: 1 });
    expect(result.meanLogit).toBeCloseTo((-2 * Math.log(2)) / 3, 12);
    const ties = cscvDiagnostics([1, 2, 3, 4].map((x) => [x, 2 * x]));
    expect(ties).toMatchObject({ tiedSelections: 6, atMedian: 1, pboUpper: 1, meanLogit: 0 });
  });

  it('does not replace a training winner using test ranks when a strategy stays in cash', () => {
    const result = cscvDiagnostics([
      [2, 0, 1],
      [3, 0, 2],
      [0, 1, 3],
      [0, 2, 4],
    ]);
    expect(result).toMatchObject({
      splits: 6,
      usableSplits: 5,
      excludedSplits: 1,
      invalidTrainingRanks: 2,
      invalidTestRanks: 2,
      pbo: 1 / 5,
      pboUpper: 1 / 3,
    });
    const tied = cscvDiagnostics([
      [2, 0, 2],
      [3, 0, 3],
      [0, 1, 3],
      [0, 2, 4],
    ]);
    expect(tied).toMatchObject({ usableSplits: 4, excludedSplits: 2, pbo: 1 / 4, pboUpper: 2 / 3 });
  });

  it('reports absent rankings and rejects impossible or unbounded partitions', () => {
    const flat = cscvDiagnostics([1, 2, 3, 4].map(() => [0, 1]));
    expect(flat).toMatchObject({
      usableSplits: 0,
      excludedSplits: 6,
      invalidTrainingRanks: 12,
      invalidTestRanks: 12,
      pbo: null,
      meanLogit: null,
      belowMedian: null,
      atMedian: null,
      aboveMedian: null,
      pboUpper: 1,
    });
    expect(() => cscvDiagnostics([[1], [2], [3], [4]])).toThrow(RangeError);
    for (const length of [2, 5, 20]) {
      expect(() => cscvDiagnostics(Array.from({ length }, () => [1, 2]))).toThrow(RangeError);
    }
  });
});
