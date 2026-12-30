// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generator } from '../../../../scripts/bots/smart-fillprice-stats';
import {
  binomialCdf,
  binomialCounts,
  breakEvenLine,
  cleanTrials,
  clusterRate,
  clusteredCounts,
  criticalT,
  crossing,
  designEffect,
  detectable,
  exactInterval,
  falseStopsWithTwoStates,
  fixedStarts,
  indexReaches,
  logGamma,
  lossIndex,
  moments,
  normalCdf,
  sequentialStarts,
  stopThreshold,
  studentTail,
  tPower,
  trialsForRate,
  twoStates,
  years,
} from '../../../../scripts/bots/smart-prospect-power';
import { gainRule } from '../../../../scripts/bots/smart-prospect-sequence';

describe('distributions', () => {
  it('match standard tables', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 14);
    expect(normalCdf(1.959963985)).toBeCloseTo(0.975, 9);
    expect(normalCdf(-3.090232306)).toBeCloseTo(0.001, 9);
    expect(1 - normalCdf(4)).toBeCloseTo(3.167124183e-5, 12);
    expect(normalCdf(50)).toBe(1);
    expect(logGamma(0.5)).toBeCloseTo(Math.log(Math.sqrt(Math.PI)), 11);
    expect(logGamma(11)).toBeCloseTo(Math.log(3_628_800), 11);
    expect(criticalT(1, 0.05)).toBeCloseTo(6.313752, 5);
    expect(criticalT(9, 0.05)).toBeCloseTo(1.833113, 5);
    expect(criticalT(9, 0.025)).toBeCloseTo(2.262157, 5);
    expect(studentTail(0, 5)).toBeCloseTo(0.5, 9);
  });

  it('describe a sample', () => {
    expect(moments([1, 2, 3, 4])).toEqual({ n: 4, mean: 2.5, sd: Math.sqrt(5 / 3) });
    expect(() => moments([1])).toThrow();
  });
});

describe('fixed samples', () => {
  it('match the published one-sided t-test sizes', () => {
    // Cohen's d of 0.2, 0.5 and 0.8 at 5% one-sided and 80% power.
    expect([0.2, 0.5, 0.8].map((d) => fixedStarts(d))).toEqual([156, 27, 12]);
    expect(tPower(27, 0.5)).toBeGreaterThan(0.8);
    expect(tPower(26, 0.5)).toBeLessThan(0.8);
    expect(tPower(20, 0)).toBeCloseTo(0.05, 6);
    expect(fixedStarts(0.001, 0.8, 0.05, 1000)).toBeNull();
    expect(detectable(27)).toBeGreaterThan(0.49);
    expect(detectable(27)).toBeLessThan(0.5);
  });

  it('convert approved starts to calendar years', () => {
    expect(years(26, 1)).toBeCloseTo(0.9966, 4);
    expect(years(10, 0.5)).toBeCloseTo(2 * years(10, 1), 12);
  });
});

describe('sequential samples', () => {
  // Doubling with every gain of 1 passes 20 at the fifth start.
  const rule = () => gainRule(1, 0.05);

  it('cross at the known look', () => {
    expect(crossing(() => [1], rule(), 100)).toBe(5);
    expect(crossing(() => [1, 0], rule(), 100)).toBe(Infinity);
    expect(crossing(() => [1, 1], rule(), 4)).toBe(Infinity);
    expect(() => crossing(() => [-1.1], rule(), 5)).toThrow();
  });

  it('summarize simulated studies, each with a fresh rule', () => {
    const r = sequentialStarts(() => [1], rule, 10, 20);
    expect([r.median, r.power80, r.within(4), r.within(5)]).toEqual([5, 5, 0, 1]);
    expect(sequentialStarts(() => [0], rule, 10, 20).median).toBeNull();
  });
});

describe('rates', () => {
  it('give exact binomial intervals', () => {
    expect(binomialCdf(1, 3, 0.5)).toBeCloseTo(0.5, 12);
    expect(binomialCdf(3, 3, 0.5)).toBe(1);
    expect(exactInterval(0, 10).low).toBe(0);
    expect(exactInterval(0, 10).high).toBeCloseTo(0.308497, 6);
    expect(exactInterval(5, 10).low).toBeCloseTo(0.187086, 6);
    expect(exactInterval(5, 10).high).toBeCloseTo(0.812914, 6);
    expect(exactInterval(10, 10).high).toBe(1);
    expect(() => exactInterval(3, 2)).toThrow();
  });

  it('size a rate and an absence', () => {
    const n = trialsForRate(0.02, 0.01);
    const { low, high } = exactInterval(Math.round(0.02 * n), n);
    expect(high).toBeLessThanOrEqual(0.03);
    expect(low).toBeGreaterThanOrEqual(0.01);
    // The normal approximation says 753, which is too few for an exact interval.
    expect(exactInterval(15, 753).high).toBeGreaterThan(0.03);
  });

  it('count clean trials for both kinds of interval', () => {
    const rates = [0.3, 0.2, 0.05, 0.02, 0.01];
    expect(rates.map((r) => cleanTrials(r))).toEqual([11, 17, 72, 183, 368]);
    expect(rates.map((r) => cleanTrials(r, 1))).toEqual([9, 14, 59, 149, 299]);
    for (const r of rates) {
      const n = cleanTrials(r);
      expect(exactInterval(0, n).high).toBeLessThanOrEqual(r);
      expect(exactInterval(0, n - 1).high).toBeGreaterThan(r);
    }
  });

  it('inflate for clusters only when they differ', () => {
    expect(designEffect([0.1, 0.1, 0.1], 100, 100)).toMatchObject({ correlation: 0, factor: 1 });
    const wide = designEffect([0.05, 0.1, 0.3], 100, 100);
    expect(wide.correlation).toBeGreaterThan(0);
    expect(wide.factor).toBeCloseTo(1 + 99 * wide.correlation, 12);
  });
});

describe('clustered misses', () => {
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

  it('spread counts more than independent trials', () => {
    const counts = clusteredCounts(0.02, 0.03642, [336, 166]),
      mean = sum(counts.map((p, k) => p * k)),
      variance = sum(counts.map((p, k) => p * (k - mean) ** 2));
    expect(sum(counts)).toBeCloseTo(1, 9);
    expect(mean).toBeCloseTo(502 * 0.02, 8);
    const factor = [336, 166].map((n) => n * (1 + (n - 1) * 0.03642)).reduce((a, b) => a + b);
    expect(variance).toBeCloseTo(0.02 * 0.98 * factor, 6);
    // Finding 4: the withdrawn rule stops at a harmless 2% in one of ten studies. Independent trials hide that.
    expect(sum(counts.slice(24))).toBeCloseTo(0.101, 3);
    expect(1 - binomialCdf(23, 502, 0.02)).toBeLessThan(0.001);
  });

  it.each([0.005, 0.02, 0.0364, 0.1, 0.5])('have rates with the right mean and spread at %s', (rate) => {
    const quantile = clusterRate(rate, 0.03642),
      values = Array.from({ length: 20_000 }, (_, i) => quantile((i + 0.5) / 20_000)),
      { mean, sd } = moments(values);
    expect(mean / rate).toBeCloseTo(1, 1);
    expect(sd ** 2 / (rate * (1 - rate))).toBeCloseTo(0.03642, 3);
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(clusterRate(0, 0.03642)(0.9)).toBe(0);
  });

  it('stop in at most 5% of studies anywhere on the break-even line', { timeout: 60_000 }, () => {
    const costs = { gain: 0.1, purchase: 0.2, sale: 0.6 },
      clusters = [336, 166],
      threshold = stopThreshold(costs, 0.046, clusters, generator('power-spec/line'), 20_000);
    expect(threshold).toBeGreaterThan(costs.gain);
    const stops = (purchase: number, sale: number) => {
      const values = lossIndex(costs, { purchase, sale }, 0.046, clusters, generator('power-spec/check'), 20_000);
      return { mean: sum(values) / values.length, share: values.filter((x) => x >= threshold).length / values.length };
    };
    for (const [p, q] of [
      [0.5, 0],
      [0.25, 0.05 / 0.6],
      [0, 0.1 / 0.6],
    ]) {
      const { mean, share } = stops(p, q);
      expect(mean).toBeCloseTo(costs.gain, 2);
      expect(share).toBeLessThan(0.055);
    }
    expect(stops(0.4, 0.5).share).toBeGreaterThan(0.99);
    expect(stops(0.02, 0.02).share).toBeLessThan(0.001);
  });

  // Finding 30: the error rate holds only for the clustering that the threshold was made for.
  it('need a wider margin when hours cluster more', { timeout: 60_000 }, () => {
    const costs = { gain: 0.1, purchase: 0.2, sale: 0.6 },
      random = generator('power-spec/margin'),
      threshold = (correlation: number, clusters: number[]) =>
        stopThreshold(costs, correlation, clusters, random, 20_000);
    const falseStops = (limit: number, correlation: number, clusters: number[]) =>
      Math.max(
        ...breakEvenLine(costs).map((rates) => {
          const values = lossIndex(costs, rates, correlation, clusters, random, 5_000);
          return values.filter((x) => x >= limit).length / values.length;
        })
      );
    const narrow = threshold(0.046, [336, 166]),
      wide = threshold(0.08, [502]);
    expect(wide).toBeGreaterThan(narrow);
    expect(falseStops(narrow, 0.046, [502])).toBeGreaterThan(0.075);
    expect(falseStops(narrow, 0.08, [336, 166])).toBeGreaterThan(0.075);
    expect(falseStops(wide, 0.08, [502])).toBeLessThan(0.065);
    for (const clusters of [[336, 166], [502]]) expect(falseStops(wide, 0.046, clusters)).toBeLessThan(0.05);
  });

  // Finding 43: the error rate also depends on how the rates of clusters are distributed.
  describe('in clusters that are either calm or bad', () => {
    const costs = { gain: 0.1008, purchase: 0.2008, sale: 0.6253 },
      equal = costs.gain / (costs.purchase + costs.sale);

    it('keep the mean and the correlation', () => {
      for (const share of [0.05, 0.147, 0.5]) {
        const rate = twoStates(share)(equal, 0.08),
          [calm, bad] = [rate(0), rate(1)],
          mean = (1 - share) * calm + share * bad;
        expect(mean).toBeCloseTo(equal, 12);
        expect((1 - share) * (calm - mean) ** 2 + share * (bad - mean) ** 2).toBeCloseTo(0.08 * mean * (1 - mean), 12);
        expect([rate(1 - share - 1e-9), rate(1 - share)]).toEqual([calm, bad]);
      }
      expect(twoStates(0.1)(0, 0.08)(0.99)).toBe(0);
      expect(() => twoStates(0.9)(equal, 0.08)).toThrow('No two states');
    });

    it('stop more often than the rule promises, as the verifier found', { timeout: 60_000 }, () => {
      const chance = (correlation: number, clusters: number[] = [502]) =>
        falseStopsWithTwoStates(costs, correlation, clusters, 0.26);
      // The verifier: 7.4%, 8.6% and 14.5% for equal rates, simulated.
      expect(chance(0.036).chance).toBeCloseTo(0.068, 2);
      expect(chance(0.046).chance).toBeCloseTo(0.087, 2);
      expect(chance(0.08).chance).toBeCloseTo(0.142, 2);
      expect(chance(0.08).badShare).toBeCloseTo(0.147, 1);
      expect(chance(0.046, [336, 166]).chance).toBeLessThan(0.05);
      // The simulated index agrees with the exact chance.
      const rates = { purchase: equal, sale: equal },
        index = lossIndex(costs, rates, 0.08, [502], generator('power-spec/states'), 40_000, twoStates(0.147));
      expect(index.filter((x) => x >= 0.26).length / 40_000).toBeCloseTo(0.143, 2);
    });

    it('are the worst shape there is for equal rates on both sides', () => {
      // A largest expected value under a given mean and spread is reached with at most three rates.
      const grid = Array.from({ length: 101 }, (_, i) => i / 100),
        stops = grid.map((rate) => {
          const counts = binomialCounts(502, rate);
          return indexReaches(costs, counts, counts, 0.26);
        });
      expect(sum(binomialCounts(502, equal))).toBeCloseTo(1, 9);
      expect([stops[0], stops[100]]).toEqual([0, 1]);
      const square = 0.08 * equal * (1 - equal) + equal ** 2;
      let worst = 0;
      grid.forEach((x, i) =>
        grid.slice(i + 1).forEach((y, j) =>
          grid.slice(i + j + 2).forEach((z, k) => {
            const a = (square - equal * (y + z) + y * z) / ((x - y) * (x - z)),
              b = (square - equal * (x + z) + x * z) / ((y - x) * (y - z)),
              c = 1 - a - b;
            if (Math.min(a, b, c) >= 0)
              worst = Math.max(worst, a * stops[i] + b * stops[i + j + 1] + c * stops[i + j + 2 + k]);
          })
        )
      );
      expect(worst).toBeGreaterThan(0.14);
      expect(worst).toBeLessThan(0.145);
    });
  });

  it('cost the whole gain everywhere on the break-even line', () => {
    const costs = { gain: 0.1, purchase: 0.2, sale: 0.6 };
    const line = breakEvenLine(costs);
    expect(line).toHaveLength(11);
    for (const { purchase, sale } of line) expect(0.2 * purchase + 0.6 * sale).toBeCloseTo(0.1, 12);
    expect([line[0].sale, line[10].purchase]).toEqual([0, 0]);
  });
});
