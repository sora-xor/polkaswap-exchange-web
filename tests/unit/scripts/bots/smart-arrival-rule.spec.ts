/** Absolute boundaries for the one-fee delay rule and alternate opening evidence. */
import { describe, expect, it } from 'vitest';
import { openingArrival, surpriseCost, weeklySupport } from '../../../../scripts/bots/smart-arrival-rule';

const hour = 3600000;
const costs = { buyRate: 0n, sellRate: 0n, slip: 0n, buyFee: 1n, sellFee: 1n };
const base = {
  at: 2 * hour,
  close: 2 * hour,
  q: 10n,
  held: 10n,
  target: 10n,
  floor: 10n,
  cap: 10n,
  costs,
  delayBps: 0n,
  limitBps: 500n,
  ordinary: true,
};
const reserves = () => Array<bigint>(503).fill(1000n);
const history = () => {
  const xs = Array<bigint>(503).fill(990n);
  xs[334] = xs[335] = xs[358] = xs[359] = 1428n;
  return xs;
};

describe('unexpected improvement of the first DAI quote', () => {
  it('rounds up once at a fee boundary and handles amounts well above the safe integer range', () => {
    expect(surpriseCost(100n, 100n, 100n, 101n)).toBe(1n);
    expect(surpriseCost(100n, 1000n, 1000n, 1011n)).toBe(2n);
    expect(surpriseCost(100n, 110n, 100n, 101n)).toBe(1n);
    expect(surpriseCost(100n, 100n, 125n, 156n)).toBe(0n);
    expect(surpriseCost(100n, 100n, 125n, 157n)).toBe(1n);
    const big = 10n ** 30n;
    expect(surpriseCost(big, big, big, big + 1n)).toBe(1n);
    expect(surpriseCost(big, big, big, big - 1n)).toBe(0n);
  });
  it('scales the previous advance by the fraction of the current hour', () => {
    expect(surpriseCost(110n, 100n, 120n, 132n, hour / 2)).toBe(0n);
    expect(surpriseCost(110n, 100n, 120n, 132n, hour / 4)).toBe(6n);
    for (const bad of [0, -1, hour + 1, 0.5]) expect(() => surpriseCost(1n, 1n, 1n, 1n, bad)).toThrow();
    expect(() => surpriseCost(10n, 0n, 1n, 5n)).toThrow();
  });
  it('defers an accelerating move and re-evaluates a cooled quote without a pending bid', () => {
    const xs = history();
    xs[500] = xs[501] = 1090n;
    expect(openingArrival(base, xs, reserves())).toMatchObject({
      admitted: false,
      route: 'standard',
      surprise: '2',
      prior: '9',
    });
    xs[501] = 990n;
    expect(openingArrival(base, xs, reserves())).toMatchObject({ admitted: true, route: 'standard', surprise: '0' });
    xs[502] = 1090n;
    expect(openingArrival({ ...base, at: base.close + hour / 4 }, xs, reserves())).toMatchObject({
      elapsedMs: hour / 4,
      earlier: '10',
      prior: '9',
      admitted: false,
    });
    expect(() => openingArrival({ ...base, at: base.close + hour }, xs, reserves())).toThrow();
    expect(() => openingArrival({ ...base, cap: 9n }, xs, reserves())).toThrow();
  });
  it('does not assume a recent extra fee margin when a jump has only distant exit support', () => {
    const xs = history();
    xs[334] = 990n;
    xs[358] = 990n;
    xs[0] = xs[1] = xs[24] = xs[25] = 1428n;
    expect(openingArrival(base, xs, reserves())).toMatchObject({ admitted: true, confirmed: 0 });
    xs[501] = 1090n;
    expect(openingArrival(base, xs, reserves())).toBeUndefined();
  });
});
describe('independent steady signal', () => {
  it('honors the exact weekly boundary, a full additional sale fee, delay shock, and 24-hour separation', () => {
    const xs = history(),
      ts = reserves();
    const probe = (delay = 0n) => weeklySupport(10n, 10n, costs, xs, ts, delay, 500n);
    expect(probe()).toEqual({ confirmed: 2, span: 24 });
    expect(probe(1n)).toBeUndefined();
    xs[333] = 1428n;
    xs[335] = 990n;
    expect(probe()).toBeUndefined();
    xs[335] = 1428n;
    xs[359] = 1326n;
    expect(probe()).toBeUndefined();
    xs[358] = 1326n;
    expect(probe()).toBeUndefined();
    expect(() => probe(10000n)).toThrow();
    expect(() => weeklySupport(10n, 10n, costs, xs.slice(1), ts, 0n, 500n)).toThrow();
  });
  it('distinguishes the replacement price model from the existing floor and the original weekly signal', () => {
    const alt = { ...base, floor: 11n, target: 12n };
    const xs = history();
    expect(openingArrival(alt, xs, reserves())).toMatchObject({
      route: 'steady',
      alternative: true,
      confirmed: 2,
      span: 24,
      admitted: true,
    });
    expect(openingArrival({ ...alt, ordinary: false }, xs, reserves())).toBeUndefined();
    xs[501] = 1090n;
    expect(openingArrival(alt, xs, reserves())).toBeUndefined();
    xs[501] = 990n;
    xs.fill(1428n, 334, 377);
    expect(openingArrival({ ...alt, floor: 10n }, xs, reserves())).toMatchObject({
      route: 'quartile',
      confirmed: 42,
      admitted: true,
    });
  });
  it('rejects a lower fresh receipt even when it is still within the signed stability band', () => {
    const xs = history().map((x) => x * 1000n),
      ts = reserves().map((x) => x * 1000n);
    const bid = {
      ...base,
      q: 10000n,
      cap: 10000n,
      held: 9949n,
      target: 11000n,
      floor: 11000n,
      costs: { ...costs, slip: 5n * 10n ** 17n },
    };
    expect(openingArrival({ ...bid, held: 9950n }, xs, ts)?.route).toBe('steady');
    expect(openingArrival(bid, xs, ts)).toBeUndefined();
  });
});
