// @vitest-environment node
/** Causal synthetic reserve paths around exact fee, inclusion and timing boundaries. */
import { expect, it } from 'vitest';
import { salePaths, survivalDecision, survivalQuote } from '../../../../scripts/bots/smart-survival-rule';
import { MODES } from '../../../../scripts/bots/smart-survival-validation';
const HOUR = 3600000;
const sale = {
  x: 101000n,
  t: 100000n,
  held: 1000n,
  fee: 100n,
  basis: 875n,
  available: 200n,
  target: 980n,
  minimum: 995n,
  sellRate: 0n,
  lagMs: HOUR,
};
const xs = Array<bigint>(503).fill(sale.x),
  ts = Array<bigint>(503).fill(sale.t);
const stale = { index: 1, next: 970n, last: 970n, legal: true };
const stable = { index: 4, next: 995n, last: 995n, legal: true };
const failedNext = { index: 7, next: 995n, last: 994n, legal: true };

it('picks 22 recent disjoint paths on a tie and excludes the decision close from all labels', () => {
  const paths = salePaths(sale, xs, ts);
  expect(paths.map((r) => r.index)).toEqual(Array.from({ length: 22 }, (_, i) => 499 - i * 3));
  for (const path of paths) expect(path).toMatchObject({ legal: true, next: 995n, last: 995n });
  expect(survivalQuote('survival', sale, xs, ts, false)).toMatchObject({
    paths: 22,
    stale: 0,
    lagMs: HOUR,
    surviveBps: 10000,
    wait: false,
  });
});
it('replays reserve changes on the visible book and checks impact only for the fresh signature', () => {
  const moved = xs.with(500, 202000n).with(501, 50500n);
  const paths = salePaths(sale, moved, ts);
  expect(paths.find((p) => p.index === 499)).toEqual({ index: 499, next: 1990n, last: 497n, legal: true });
  const drained = ts.with(500, 18900n);
  expect(salePaths(sale, xs, drained).find((p) => p.index === 499)?.legal).toBe(false);
  expect(salePaths(sale, xs, ts.with(500, 19000n)).find((p) => p.index === 499)?.legal).toBe(true);
});
it('makes no deferral with unresolved price evidence and fails closed on invalid reserves or a wrong sale minimum', () => {
  expect(survivalQuote('survival', sale, xs.with(0, 1n), ts, false)).toMatchObject({
    paths: 0,
    surviveBps: null,
    wait: false,
  });
  expect(() => salePaths(sale, xs.slice(1), ts)).toThrow();
  expect(() => salePaths(sale, xs, ts.with(0, 0n))).toThrow();
  expect(() => salePaths({ ...sale, minimum: 994n }, xs, ts)).toThrow(/Wrong signed/);
  expect(() => salePaths({ ...sale, sellRate: 10n ** 20n }, xs, ts)).toThrow();
});
it('preserves the signed floor at equality and models a single base unit of slippage as a failed attempt', () => {
  const result = survivalDecision('survival', sale, [stable, { ...stable, next: 994n }], false);
  expect(result).toMatchObject({
    stale: 1,
    laterStale: 0,
    expires: 0,
    surviveBps: 5000,
    rate: false,
    cost: true,
    combined: false,
    wait: false,
  });
  expect(result.expectedSaving).toBe('50');
  expect(result.trimmedSaving).toBe('0');
});
it('separates the fee test from the likelihood test and charges a failed replacement', () => {
  const rates = survivalDecision('survivalRate', sale, [stale, stale, failedNext], false);
  expect(rates).toMatchObject({
    rate: true,
    cost: true,
    combined: false,
    laterStale: 1,
    wait: true,
    expectedSaving: '26',
    trimmedSaving: '-10',
  });
  expect(survivalDecision('survival', sale, [stale, stale, failedNext], false).wait).toBe(false);
  expect(survivalDecision('survivalCost', sale, [stale, stable, stable], false).wait).toBe(true);
  expect(survivalDecision('survivalRate', sale, [stale, stable, stable], false).wait).toBe(false);
  expect(survivalDecision('survivalCost', sale, [stable, { ...stable, last: 5000n }], false).expectedSaving).toBe('0');
});
it.each(MODES)('limits %s to one consecutive wait and shrinks failure risk with faster receipts', (mode) => {
  const paths = [stale, stale, stable];
  expect(survivalDecision(mode, sale, paths, false)).toMatchObject({ surviveBps: 3333, combined: true, wait: true });
  expect(survivalDecision(mode, sale, paths, true).wait).toBe(false);
  expect(survivalDecision(mode, { ...sale, lagMs: 300000 }, paths, false)).toMatchObject({
    surviveBps: 9444,
    wait: false,
  });
});
it('rejects invalid clock, budget, policy and accounting terms', () => {
  for (const bad of [
    { fee: 0n },
    { available: 199n },
    { target: 996n },
    { basis: 895n },
    { lagMs: 0 },
    { lagMs: HOUR + 1 },
    { lagMs: 1.5 },
  ]) {
    expect(() => survivalDecision('survival', { ...sale, ...bad }, [stale], false)).toThrow();
  }
  expect(() => survivalDecision('other' as (typeof MODES)[number], sale, [stable], false)).toThrow();
});
