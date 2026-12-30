// @vitest-environment node
/** Deterministic integer examples of tail losses, missed fills and forecast support. */
import { expect, it } from 'vitest';
import type { LastchanceTerms } from '../../../../scripts/bots/smart-lastchance-model';
import { feecoverForecast, feecoverSale } from '../../../../scripts/bots/smart-feecover-rule';
import type { FeecoverMode } from '../../../../scripts/bots/smart-feecover-validation';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { at, branch, left, lot, q } from './fixtures/smart-retarget-book';

const whole: LastchanceTerms = {
  ...q,
  at,
  ageMs: at - lot.openedAt,
  remainingMs: left,
  basis: lot.principal + lot.buyFee,
  buyFee: lot.buyFee,
  maximum: lot.maximum,
  first: 0n,
  original: q.held,
  proceeds: 0n,
  failed: 10n,
  lot,
  miss: { quotedAt: at - 2 * HOUR, at: lot.history.at, minimum: q.minimum },
  lagMs: HOUR,
};
const recovery = [985n, 980n, 990n, 990n, 1010n, 1010n];
/** Equal origins, each with its own signing and delayed inclusion book. */
function origin(index: number, prices: bigint[] = recovery) {
  return { index, path: { kind: 'whole' as const, market: branch(prices) } };
}

const steady = [985n, 1000n, 1000n, 1000n, 1000n];
const weaker = [985n, 980n, 990n, 990n, 990n, 990n];

it('distinguishes available profits from realized recoveries after a second paid miss', () => {
  const f = feecoverForecast(whole, [origin(100), origin(130)]);
  expect(f).toMatchObject({
    indices: [100, 130],
    span: 8,
    now: {
      profitBps: 0,
      closedBps: 10000,
      cash: '-4',
      failedFees: '10',
      missBps: 10000,
      retryBps: 10000,
      availableBps: 10000,
      recoveredBps: 0,
      survivedBps: 0,
      givenProfitBps: null,
      stressClosedBps: 10000,
      stressCash: '-4',
      stressFailedFees: '10',
      stressTimeMs: 3 * HOUR,
    },
    later: {
      profitBps: 10000,
      closedBps: 10000,
      cash: '6',
      failedFees: '0',
      missBps: 10000,
      retryBps: 10000,
      availableBps: 10000,
      recoveredBps: 10000,
      survivedBps: 10000,
      givenProfitBps: 10000,
      stressClosedBps: 10000,
      stressCash: '16',
      stressFailedFees: '10',
      stressTimeMs: 5 * HOUR,
    },
    trimmedGain: '10',
    trimmedStressGain: '20',
    ordinary: true,
    value: true,
    robust: true,
  });
});

it('weights prompt and delayed outcomes together and trims an entire origin at a time', () => {
  const f = feecoverForecast({ ...whole, lagMs: HOUR / 2 }, [origin(100), origin(130)]);
  expect(f).toMatchObject({
    now: { profitBps: 5000, failedFees: '5', givenProfitBps: 0, stressTimeMs: 9_000_000 },
    later: { profitBps: 10000, recoveredBps: 5000, givenProfitBps: 5000, stressTimeMs: 4 * HOUR },
    trimmedGain: '7',
    trimmedStressGain: '10',
    robust: true,
  });
});

it('requires a strict ordinary advantage and a nonnegative stressed advantage after trimming', () => {
  const score = (prices: bigint[]) => feecoverForecast(whole, [origin(100), origin(130, prices)]);
  expect(score(steady)).toMatchObject({ trimmedGain: '0', trimmedStressGain: '0', value: true, robust: false });
  expect(score(weaker)).toMatchObject({ trimmedGain: '10', trimmedStressGain: '0', value: true, robust: true });
  expect(score([985n, 980n, 990n, 990n, 980n, 980n])).toMatchObject({
    trimmedGain: '10',
    trimmedStressGain: '-10',
    value: true,
    robust: false,
  });
  expect(score(recovery.slice(0, 4))).toMatchObject({ ordinary: true, value: false, robust: false });
});

it('vetoes a decrease in conditional survival even when more profitable outcomes survive overall', () => {
  const f = feecoverForecast(whole, [origin(100), origin(130, steady), origin(160, weaker)]);
  expect(f).toMatchObject({
    now: { profitBps: 3333, survivedBps: 3333, givenProfitBps: 10000 },
    later: { profitBps: 10000, survivedBps: 6666, givenProfitBps: 6666 },
    trimmedGain: '5',
    trimmedStressGain: '0',
    value: true,
    robust: false,
  });
});

it('retains unknown rates without support and rejects overlapping or out-of-period histories', () => {
  const empty = feecoverForecast(whole, []);
  for (const summary of [empty.now, empty.later]) expect(Object.values(summary).every((v) => v === null)).toBe(true);
  for (const f of [empty, feecoverForecast(whole, [origin(100)])]) {
    expect(f).toMatchObject({
      trimmedGain: null,
      trimmedStressGain: null,
      ordinary: false,
      value: false,
      robust: false,
    });
  }
  for (const i of [23, 100, 123, 452, 124.5]) expect(() => feecoverForecast(whole, [origin(100), origin(i)])).toThrow();
  expect(feecoverForecast(whole, [origin(100), origin(124), origin(451)]).indices).toEqual([100, 124, 451]);
  for (const lagMs of [0, 0.5, NaN, HOUR + 1]) expect(() => feecoverForecast({ ...whole, lagMs }, [])).toThrow();
});

it('uses the correct decision in all three modes, preserving the signed amounts and unrounded gain', () => {
  // Only these two earlier pools and the present pool have sufficient depth.
  const xs = Array<bigint>(503).fill(q.x);
  const ts = Array<bigint>(503).fill(1n);
  for (const [i, values] of [
    [100, [100000n, 99500n, 100500n, 100500n, 102600n, 102600n]],
    [200, [100000n, 101600n, 101600n, 101600n, 101600n]],
    [502, [100000n]],
  ] as const) {
    xs[i - 1] = 97000n;
    ts[i - 1] = q.t;
    values.forEach((x, j) => {
      xs[i + j] = x;
      ts[i + j] = q.t;
    });
  }
  for (const mode of ['feecover', 'feecoverScreen', 'feecoverValue'] as const) {
    const e = feecoverSale(mode, whole, xs, ts);
    expect(e).toMatchObject({
      mode,
      at,
      kind: 'whole',
      held: '1000',
      target: '984',
      credit: '985',
      basis: '964',
      fee: '10',
      failed: '10',
      value: true,
      robust: false,
      wait: mode === 'feecoverValue',
      forecast: { indices: [200, 100], trimmedGain: '0' },
    });
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
    // A small prompt component makes the unrounded trimmed gain strictly positive.
    expect(feecoverSale(mode, { ...whole, lagMs: q.lagMs }, xs, ts)).toMatchObject({
      robust: true,
      wait: true,
      forecast: { trimmedGain: '0' },
    });
  }
  expect(() => feecoverSale('lastchance' as FeecoverMode, whole, xs, ts)).toThrow();
});

it('keeps the final balance and its prior proceeds unchanged without a matching recovery', () => {
  const balance = {
    ...whole,
    x: 26000n,
    t: 16000n,
    held: 450n,
    first: 550n,
    minimum: 661n,
    target: 620n,
    proceeds: 364n,
    miss: { ...whole.miss, minimum: 661n },
  };
  const flat = Array<bigint>(503).fill(100000n);
  for (const mode of ['feecoverScreen', 'feecoverValue', 'feecover'] as const) {
    expect(feecoverSale(mode, balance, flat, flat)).toMatchObject({
      kind: 'balance',
      original: '1000',
      held: '450',
      credit: '661',
      proceeds: '364',
      forecast: { indices: [] },
      value: false,
      robust: false,
      wait: false,
    });
  }
});
