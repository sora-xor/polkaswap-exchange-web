// @vitest-environment node
/** Synthetic histories small enough to solve by hand. */
import { expect, it } from 'vitest';
import {
  calibration,
  clusterRatio,
  compactRuns,
  cumulativeIncidence,
  fitMissLaw,
  goldenMax,
  incidenceAt,
  missChance,
  missLikelihood,
  scoreForecast,
  weightedMean,
  weightedQuantiles,
} from '../../../../scripts/bots/smart-hazard-estimators';

it('reproduces a hand-computed Aalen–Johansen table with censoring at a tied time', () => {
  // Five lots: event 0 at 1, event 1 at 2, censored at 2, event 0 at 3, censored at 4.
  const steps = cumulativeIncidence(
    [{ time: 1, cause: 0 }, { time: 2, cause: 1 }, { time: 2 }, { time: 3, cause: 0 }, { time: 4 }],
    2
  );
  expect(steps.map((s) => [s.time, s.atRisk])).toEqual([
    [1, 5],
    [2, 4],
    [3, 2],
  ]);
  // Free: 4/5, then 4/5·3/4 = 3/5, then 3/5·1/2 = 3/10.
  expect(steps.map((s) => +s.free.toFixed(12))).toEqual([0.8, 0.6, 0.3]);
  // Cause 0: 1/5 + 3/5·1/2 = 1/2. Cause 1: 4/5·1/4 = 1/5. The naive 1 − KM per cause would exceed this.
  expect(steps.at(-1)!.reached.map((v) => +v.toFixed(12))).toEqual([0.5, 0.2]);
  expect(steps.at(-1)!.free + 0.5 + 0.2).toBeCloseTo(1, 12);
  expect(incidenceAt(steps, 0, 2)).toEqual({ free: 1, reached: [0, 0] });
  expect(incidenceAt(steps, 2.5, 2).free).toBeCloseTo(0.6, 12);
});

it('gives the same curve for weighted branches as for repeated lots', () => {
  const whole = cumulativeIncidence(
    [{ time: 1, cause: 0 }, { time: 1, cause: 0 }, { time: 2 }, { time: 3, cause: 0 }],
    1
  );
  const split = cumulativeIncidence(
    [
      { time: 1, cause: 0, weight: 2 },
      { time: 2, weight: 1 },
      { time: 3, cause: 0, weight: 1 },
    ],
    1
  );
  expect(split).toEqual(whole);
  expect(whole.at(-1)!.free).toBe(0);
  expect(() => cumulativeIncidence([], 1)).toThrow();
  expect(() => cumulativeIncidence([{ time: 1, cause: 1 }], 1)).toThrow();
});

it('jackknifes over starts and ignores starts without observations', () => {
  const r = clusterRatio([
    { count: 1, total: 2 },
    { count: 0, total: 0 },
    { count: 1, total: 2 },
    { count: 4, total: 4 },
  ]);
  expect(r.value).toBe(0.75);
  expect(r.clusters).toBe(3);
  expect(r.total).toBe(8);
  // Deletions give 5/6, 5/6 and 1/2.
  expect(r.withoutOne![0]).toBe(0.5);
  expect(r.withoutOne![1]).toBeCloseTo(5 / 6, 12);
  expect(r.withoutPair).toEqual([0.5, 1]);
  const mean = (5 / 6 + 5 / 6 + 1 / 2) / 3;
  const variance = (2 / 3) * (2 * (5 / 6 - mean) ** 2 + (1 / 2 - mean) ** 2);
  expect(r.error).toBeCloseTo(Math.sqrt(variance), 12);
  expect(clusterRatio([]).value).toBeNaN();
});

it('evaluates the three miss laws from first principles', () => {
  const frailty = { kind: 'frailty', a: 1, b: 1 } as const;
  // Uniform frailty: P(k misses then a fill) = 1/((k+1)(k+2)).
  for (const k of [0, 1, 2, 5]) {
    const p = Math.exp(missLikelihood(frailty, [{ misses: k, closed: true }]));
    expect(p).toBeCloseTo(1 / ((k + 1) * (k + 2)), 12);
  }
  expect(missChance(frailty, 3)).toBeCloseTo(4 / 5, 12);
  const markov = { kind: 'markov', first: 0.2, later: 0.6 } as const;
  expect(Math.exp(missLikelihood(markov, [{ misses: 2, closed: true }]))).toBeCloseTo(0.2 * 0.6 * 0.4, 12);
  expect(Math.exp(missLikelihood(markov, [{ misses: 2, closed: false }]))).toBeCloseTo(0.12, 12);
  expect(missLikelihood(markov, [{ misses: 0, closed: false }])).toBe(0);
  expect(missLikelihood(markov, [{ misses: 1, closed: true, weight: 0 }])).toBe(0);
});

it('fits common, dependent and shared-frailty misses', () => {
  const runs = [
    ...Array.from({ length: 80 }, () => ({ misses: 0, closed: true })),
    ...Array.from({ length: 20 }, () => ({ misses: 3, closed: true })),
  ];
  expect(compactRuns(runs)).toEqual([
    { misses: 0, closed: true, weight: 80 },
    { misses: 3, closed: true, weight: 20 },
  ]);
  const common = fitMissLaw('common', runs);
  expect(common).toMatchObject({ first: 60.5 / 161, later: 60.5 / 161 });
  expect(fitMissLaw('markov', runs)).toMatchObject({ first: 20.5 / 101, later: 40.5 / 61 });
  const frailty = fitMissLaw('frailty', runs);
  // Failures cluster, so both dependent laws explain them better than a common rate.
  expect(missLikelihood(frailty, runs)).toBeGreaterThan(missLikelihood(common, runs) + 5);
  expect(missChance(frailty, 1)).toBeGreaterThan(missChance(frailty, 0));
  // Independent misses need no frailty: its fitted concentration grows until the law is common.
  const even = [40, 20, 10, 5, 5].flatMap((n, misses) => Array.from({ length: n }, () => ({ misses, closed: true })));
  const flat = fitMissLaw('frailty', even);
  expect(missChance(flat, 3) - missChance(flat, 0)).toBeLessThan(0.08);
});

it('finds the maximum of a smooth unimodal function', () => {
  expect(goldenMax((x) => -((x - 0.3) ** 2), 0, 1)).toBeCloseTo(0.3, 6);
  expect(() => goldenMax((x) => x, 1, 1)).toThrow();
});

it('scores certain and fractional outcomes by expectation', () => {
  const certain = scoreForecast([0.5, 0.3, 0.2], [0, 1, 0]);
  expect(certain.brier).toBeCloseTo(0.25 + 0.49 + 0.04, 12);
  expect(certain.log).toBeCloseTo(-Math.log(0.3), 12);
  const first = scoreForecast([0.5, 0.3, 0.2], [1, 0, 0]);
  const mixed = scoreForecast([0.5, 0.3, 0.2], [0.25, 0.75, 0]);
  expect(mixed.brier).toBeCloseTo(0.25 * first.brier + 0.75 * certain.brier, 12);
  expect(mixed.log).toBeCloseTo(0.25 * first.log + 0.75 * certain.log, 12);
  // The honest forecast has the best expected score.
  expect(scoreForecast([0.25, 0.7499, 0.0001], [0.25, 0.75, 0]).log).toBeLessThan(mixed.log);
  expect(() => scoreForecast([0.5, 0.6], [1, 0])).toThrow();
  expect(() => scoreForecast([1, 0], [1, 0])).toThrow();
});

it('weights every start equally in calibration bins', () => {
  const rows = [
    { cluster: 1, forecast: 0.12, outcome: 0 },
    { cluster: 1, forecast: 0.18, outcome: 1 },
    { cluster: 2, forecast: 0.15, outcome: 1 },
    { cluster: 2, forecast: 1, outcome: 1 },
  ];
  const [low, high, ...rest] = calibration(rows);
  expect(rest).toEqual([]);
  expect(low).toMatchObject({ from: 0.1, to: 0.2, rows: 3, starts: 2 });
  expect(low.forecast).toBeCloseTo(0.15, 12);
  expect(low.observed).toBeCloseTo(2 / 3, 12);
  expect(high).toMatchObject({ from: 0.9, to: 1, rows: 1, starts: 1, observed: 1 });
});

it('keeps token statistics in integers', () => {
  const big = 10n ** 30n + 1n;
  expect(
    weightedQuantiles(
      [
        { value: big, weight: 1 },
        { value: 1n, weight: 3 },
      ],
      [0, 0.75, 0.76, 1]
    )
  ).toEqual([1n, 1n, big, big]);
  expect(weightedQuantiles([], [0.5])).toEqual([null]);
  expect(
    weightedMean([
      { value: big, weight: 0.5 },
      { value: big + 2n, weight: 0.5 },
    ])
  ).toBe(big + 1n);
  // Negative means round down, never toward a gain.
  expect(
    weightedMean([
      { value: -1n, weight: 1 },
      { value: 0n, weight: 1 },
    ])
  ).toBe(-1n);
  expect(weightedMean([])).toBeNull();
});
