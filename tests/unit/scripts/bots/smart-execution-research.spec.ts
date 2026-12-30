// @vitest-environment node
/** Arithmetic, eligibility and prefix tests for the development-only research. */
import { expect, it } from 'vitest';
import { frontierQuoteFits } from '@/features/bot-trading/frontier-order';
import { NETWORK, dualForecast } from '../../../../scripts/bots/smart-dual-margin-model';
import {
  canClear,
  dropBoundary,
  feeCeiling,
  frozenLot,
  hurdle,
  openingBand,
  opportunityHours,
  relativeForecast,
  sizeCap,
} from '../../../../scripts/bots/smart-execution-research';
import { attribution } from '../../../../scripts/bots/smart-execution-research-report';
import { CAPITAL, HOUR, HOURS, PRIOR, units } from '../../../../scripts/bots/smart-validation-replay';

const one = units('1'),
  x = 100n * one,
  t = x;
const flat = { x, t },
  low = { x: 2n * x, t };
const net = (one * 994n) / 1000n;
const q = {
  ...flat,
  gross: one,
  held: (((net * t) / (x + net)) * 199n) / 200n,
  capitalX: x,
  capitalT: t,
  cash: CAPITAL,
  available: units('2'),
  timeLeftMs: 7 * HOUR,
};

it('requires strict improvement even at exact and fractional currency ties', () => {
  const initial = { x: '1', t: '1' };
  expect(hurdle({ initial, end: initial })).toBe(1n);
  expect(hurdle({ initial, end: { x: '11', t: '10' } })).toBe(one + 1n);
  expect(hurdle({ initial, end: { x: '10', t: '9' } })).toBe(CAPITAL / 9n + 1n);
  expect(hurdle({ initial, end: { x: '1', t: '2' } })).toBe(1n);
  expect(() => hurdle({ initial, end: { x: '0', t: '1' } })).toThrow();
});

it('recovers only network payments, keeps the strict last unit and charges an extra miss', () => {
  expect(feeCeiling(1n, 1n, 2)).toBe(NETWORK);
  expect(feeCeiling(0n, 1n, 2)).toBe(NETWORK - 1n);
  expect(feeCeiling(NETWORK + 1n, 1n, 2, 1)).toBe(NETWORK);
  expect(feeCeiling(1n - 2n * NETWORK, 1n, 2)).toBe(0n);
  expect(feeCeiling(-2n * NETWORK, 1n, 2)).toBeNull();
  expect(() => feeCeiling(0n, 1n, 0)).toThrow();
});

it('matches both outer endpoints to v22 under benign hypothetical risk inputs', () => {
  const { min, max } = openingBand();
  const accepts = (amount: bigint) =>
    frontierQuoteFits(
      amount,
      NETWORK,
      NETWORK,
      { cash: CAPITAL, peak: CAPITAL, costBps: 220n, impactBps: 1n, limitBps: 500n },
      { delayBps: 0n, tailBps: 0n, trendBps: 0n },
      1n,
      'smart-v22'
    );
  expect([min - 1n, min, max, max + 1n].map(accepts)).toEqual([false, true, true, false]);
  const limit = units('1.28') / 11n;
  expect(openingBand(limit).possible).toBe(true);
  expect(openingBand(limit + 1n).possible).toBe(false);
});

it('includes both proportional fees, haircuts and extra attempts in the zero-impact bound', () => {
  const bp = (gross: bigint, n: number) => {
    const d = dropBoundary(gross, n, 50);
    return (d.numerator * 10000n) / d.denominator;
  };
  expect(bp(one, 2)).toBe(1848n);
  expect(bp(openingBand().max, 2)).toBe(1636n);
  expect(bp(openingBand().max, 3)).toBe(2201n);
  expect(() => dropBoundary(one, 1, 50)).toThrow();
});

it('checks interior sizes as well as endpoints and bounds exact round trips', () => {
  const small = { x: 10n * one, t: 10n * one },
    larger = { x: 20n * one, t: 10n * one };
  const works = (lo: bigint, hi: bigint) => canClear(small, larger, 2n * NETWORK, lo, hi, 50);
  expect(works(one / 10n, one / 10n)).toBe(false);
  expect(works(6n * one, 6n * one)).toBe(false);
  expect(works(one / 10n, 6n * one)).toBe(true);
  expect(canClear(flat, flat, 0n, one, 2n * one, 50)).toBe(false);
  const value = frozenLot(one, flat, flat, low, low, 100, 50);
  if (typeof value !== 'bigint') throw Error('expected fill');
  expect(canClear(flat, low, value + 2n * NETWORK - 1n, one, one, 50)).toBe(true);
  expect(canClear(flat, low, value + 2n * NETWORK + 10n, one, one, 50)).toBe(false);
});

it('distinguishes stale quotes and depth violations in a fixed-time size probe', () => {
  expect(sizeCap(flat, t)).toBe(2n * one);
  const cap = sizeCap(flat, t / 2n);
  expect(cap).toBeLessThan(2n * one);
  const input = (cap * 994n) / 1000n;
  expect(38n * ((input * t) / (x + input))).toBeLessThanOrEqual(t / 2n);
  expect(frozenLot(one, flat, low, low, low, 50, 50)).toBe('buy miss');
  expect(frozenLot(one, flat, flat, low, flat, 50, 50)).toBe('sale miss');
  expect(frozenLot(one, flat, flat, flat, flat, 50, 50)).toBe('sale margin');
  expect(frozenLot(one, flat, flat, { x, t: t / 3n }, low, 50, 50)).toBe('sale impact');
  expect(frozenLot(one, { x: one, t }, flat, flat, low, 50, 50)).toBe('buy impact');
});

it('counts distinct inclusion hours once and requires a later hour to settle an exit', () => {
  const path = [flat, flat, low, low, low];
  expect(opportunityHours(path, 1n)).toEqual({
    optimistic: { xor: 2, dual: 2, retry: 2 },
    delayed: { xor: 1, dual: 1, retry: 1 },
    distinctRobustBuyBooks: 1,
  });
  expect(opportunityHours([flat, flat, flat, low], 1n).delayed.xor).toBe(0);
  expect(opportunityHours(path, CAPITAL).delayed).toEqual({ xor: 1, dual: 0, retry: 0 });
});

it('removes spurious gains on a flat historical path at a different price level', () => {
  const xs = Array<bigint>(PRIOR).fill(2n * x),
    ts = Array<bigint>(PRIOR).fill(t);
  const level = dualForecast(q, [...xs, x], [...ts, t]);
  expect(level.full?.sold).toBe(PRIOR - 7);
  const adjusted = relativeForecast(q, xs, ts);
  expect(adjusted.full).toMatchObject({ wins: 0, cash: String((-one - NETWORK) * BigInt(PRIOR - 7)) });
  expect(
    relativeForecast(
      q,
      xs.map((v) => v * 7n),
      ts.map((v) => v * 3n)
    )
  ).toEqual(adjusted);
  expect(() => relativeForecast(q, [...xs, x], ts)).toThrow();
  expect(() => relativeForecast({ ...q, held: q.held + 1n }, xs, ts)).toThrow();
});

it('preserves delayed failure costs and requires two fresh prices after a sale miss', () => {
  // Only the first origin can buy, fail at 3, retry at 5, fill at 6 and recover by 7.
  const xs = Array<bigint>(PRIOR).fill(x),
    ts = Array<bigint>(PRIOR).fill(t);
  for (const i of [2, 4, 5, 6]) xs[i] = 2n * x;
  const ok = relativeForecast(q, xs, ts);
  expect(ok.full.wins).toBe(1);
  expect(ok.half.wins).toBe(1);
  expect(relativeForecast({ ...q, available: 2n * NETWORK }, xs, ts).full.wins).toBe(0);
  expect(relativeForecast(q, xs.with(4, (x * 13n) / 10n), ts).full.wins).toBe(0);
  const falling = ts.map((v, i) => v - (BigInt(i) * one) / 100n);
  expect(relativeForecast(q, Array<bigint>(PRIOR).fill(x), falling).full.cash).toBe(
    String(-NETWORK * BigInt(PRIOR - 7))
  );
});

it('omits all clock replicas together while retaining calendar gaps', () => {
  const rows = [1, 1, 2, 8].map((i) => ({
    startMs: i * HOURS * HOUR,
    dual: 1,
    cash: one,
    failures: 1,
    drawdown: 100 - i,
    oldDrawdown: 200 - i,
  }));
  const delta = attribution(rows);
  expect(delta.total.dual).toBe(4);
  expect(delta.withoutAdjacent).toHaveLength(1);
  expect(delta.withoutAdjacent[0]).toMatchObject({
    dual: 1,
    cash: '1',
    failures: 1,
    drawdownBps: 92,
    oldDrawdownBps: 192,
  });
});
