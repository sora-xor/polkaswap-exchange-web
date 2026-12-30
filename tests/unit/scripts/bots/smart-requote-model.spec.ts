// @vitest-environment node
/** Exact amounts and synthetic reserve paths for a delayed replacement buy. */
import { expect, it } from 'vitest';
import { replacementQuote, requoteForecast } from '../../../../scripts/bots/smart-requote-model';
import { HOUR } from '../../../../scripts/bots/smart-window-model';

const terms = {
  x: 100000n,
  t: 100000n,
  maximum: 3000n,
  ceiling: 2000n,
  lotCap: 4000n,
  opening: true,
  available: 2000n,
  gain: 0n,
  limitBps: 500n,
  remainingMs: 26 * HOUR,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 6n * 10n ** 17n, sellRate: 6n * 10n ** 17n, slip: 5n * 10n ** 17n },
};
const q = { input: 2000n, minimum: 1939n, floor: 1938n, elapsedMs: HOUR, estimateMs: HOUR };
const flat = Array<bigint>(503).fill(terms.x);

it('signs only the first confirmed replacement and stops before seeing its receipt', () => {
  const calls: number[] = [];
  const book = (h: number) => {
    calls.push(h);
    return terms;
  };
  expect(replacementQuote(q, { ...terms, remainingMs: 25 * HOUR }, book, true)).toBeNull();
  expect(replacementQuote(q, { ...terms, available: 199n }, book, true)).toBeNull();
  expect(calls).toEqual([]);
  expect(replacementQuote(q, { ...terms, remainingMs: 25 * HOUR + 1 }, book, true)).toEqual({
    sign: 1,
    input: 2000n,
    minimum: 1939n,
  });
  expect(calls).toEqual([1]);
});

it('floors principal at constant impact and compares the guarantee per XOR including both fees', () => {
  const smaller = () => ({ x: 75024n, t: 77300n });
  expect(replacementQuote(q, terms, smaller, true)).toEqual({ sign: 1, input: 1500n, minimum: 1498n });
  // 1498 / 1700 clears 1938 / 2200, but falls short of 1939 / 2200.
  expect(replacementQuote({ ...q, floor: 1939n }, terms, smaller, true)).toBeNull();
  expect(replacementQuote(q, terms, () => ({ x: 75000n, t: 75000n }), true)).toBeNull();
  expect(replacementQuote(q, terms, smaller, false)).toBeNull();
});

it('keeps the exact five-fee boundary and the pool impact and gross lot limits', () => {
  expect(replacementQuote(q, terms, () => ({ x: 50000n, t: 54600n }), true)).toEqual({
    sign: 1,
    input: 1000n,
    minimum: 1058n,
  });
  expect(replacementQuote(q, terms, () => ({ x: 49999n, t: 54600n }), true)).toBeNull();
  expect(replacementQuote(q, { ...terms, limitBps: 100n }, () => terms, false)).toBeNull();
  expect(replacementQuote(q, { ...terms, lotCap: 1948n }, () => terms, true)).toBeNull();
  expect(replacementQuote(q, { ...terms, lotCap: 1949n }, () => terms, true)?.minimum).toBe(1939n);
});

it('requires a new anchor even for a one-unit increase and clips a larger order at the maximum', () => {
  const enlarged = () => ({ x: 100050n, t: 100050n });
  const longer = { ...terms, remainingMs: 27 * HOUR };
  expect(replacementQuote(q, terms, enlarged, true)).toBeNull();
  expect(replacementQuote(q, longer, enlarged, true)).toEqual({ sign: 2, input: 2001n, minimum: 1939n });
  expect(replacementQuote(q, longer, enlarged, false)).toEqual({ sign: 1, input: 2000n, minimum: 1939n });
  expect(replacementQuote(q, longer, () => ({ x: 200000n, t: 200000n }), true)).toEqual({
    sign: 2,
    input: 3000n,
    minimum: 2923n,
  });
});

it('discards confirmation after an invalid pool and requires two fresh quotes', () => {
  const book = (h: number) => (h === 1 ? { x: terms.x, t: 1000n } : terms);
  expect(replacementQuote(q, { ...terms, remainingMs: 27 * HOUR }, book, true)).toBeNull();
  expect(replacementQuote(q, { ...terms, remainingMs: 27 * HOUR + 1 }, book, true)).toEqual({
    sign: 3,
    input: 2000n,
    minimum: 1939n,
  });
});

it('matches constant and variable forecasts in a flat pool and charges nothing for unsigned expiry', () => {
  const both = requoteForecast({ ...q, estimateMs: HOUR / 2 }, flat, flat, terms);
  expect(both.advance).toBe(false);
  expect(both.paths).toBeGreaterThan(1);
  expect(both.variable).toEqual(both.fixed);
  expect(both.variable.sizes).toEqual({
    smaller: 0,
    same: both.paths,
    larger: 0,
    unsigned: 0,
    meanInput: '2000',
    meanSignMs: HOUR,
  });
  const noBid = requoteForecast(q, flat, flat, { ...terms, remainingMs: 25 * HOUR });
  expect(noBid.fixed.sizes).toEqual({
    smaller: 0,
    same: 0,
    larger: 0,
    unsigned: noBid.paths,
    meanInput: null,
    meanSignMs: null,
  });
  expect(noBid.variable.half.later).toMatchObject({ cash: '0', signedBps: 0, missBps: 0, meanWaitMs: null });
});

it('distinguishes a changing principal from a fixed quote on identical paths and clocks', () => {
  const increasing = flat.map((x, i) => x - BigInt(502 - i) * 100n);
  const up = requoteForecast(q, increasing, increasing, terms);
  expect(up.variable.sizes.unsigned).toBe(up.paths);
  expect(up.fixed.sizes.same).toBe(up.paths);
  expect(up.fixed.full.now).toEqual(up.variable.full.now);
  expect(up.fixed.half.now).toEqual(up.variable.half.now);
  const decreasing = flat.map((x, i) => x + BigInt(502 - i) * 100n);
  const down = requoteForecast({ ...q, floor: 1800n }, decreasing, decreasing, terms);
  expect(down.variable.sizes.smaller).toBe(down.paths);
  expect(BigInt(down.variable.sizes.meanInput!)).toBeLessThan(q.input);
  expect(down.fixed.sizes.meanInput).toBe('2000');
});

it('pairs a profitable immediate fill against a paid stale replacement on both depths', () => {
  // The last complete origin is 476. Every 24 hours the first receipt is flat
  // and the next two observations favor selling the first purchase.
  const xs = flat.map((x, i) => ([22, 23].includes(i % 24) ? 2n * x : x));
  const forecast = requoteForecast(q, xs, flat, terms);
  expect(forecast.advance).toBe(true);
  for (const d of [forecast.variable.full, forecast.variable.half]) {
    expect(d.now.winBps).toBe(10000);
    expect(d.later).toMatchObject({ missBps: 10000, cash: '-100' });
    expect(BigInt(d.robustNow)).toBeGreaterThan(0n);
  }
});

it('rejects malformed clock, pool and fee inputs before suggesting a trade', () => {
  expect(() => requoteForecast({ ...q, estimateMs: 0 }, flat, flat, terms)).toThrow();
  expect(() => requoteForecast(q, flat, flat, { ...terms, available: 199n })).toThrow();
  expect(() => replacementQuote(q, terms, () => ({ x: 0n, t: terms.t }), true)).toThrow();
  expect(() => replacementQuote({ ...q, floor: q.minimum + 1n }, terms, () => terms, true)).toThrow();
});
