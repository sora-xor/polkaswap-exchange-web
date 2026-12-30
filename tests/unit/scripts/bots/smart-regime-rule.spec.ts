// @vitest-environment node
/** Synthetic opening gates, fee reserves and repricing for Smart. */
import { expect, it } from 'vitest';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import { trailingBid } from '../../../../scripts/bots/smart-patience-rule';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import { entryForecast } from '../../../../scripts/bots/smart-regime-model';
import { earnsCash, regimeBid, regimeChoice, regimeSize } from '../../../../scripts/bots/smart-regime-rule';
import { waitOpening, type WaitOpening } from '../../../../scripts/bots/smart-wait-rule';

const hour = 3_600_000;
const book = () => Array<bigint>(503).fill(100000n);
const terms: RecoveryTerms = {
  x: 100000n,
  t: 100000n,
  remainingMs: 169 * hour,
  opening: true,
  lotCap: 2000n,
  maximum: 2000n,
  ceiling: 1200n,
  gain: 0n,
  limitBps: 400n,
  available: 2000n,
  costs: { buyFee: 100n, sellFee: 100n, slip: 5n * 10n ** 17n, buyRate: 0n, sellRate: 0n },
};
const bid = {
  q: 1000n,
  held: 985n,
  cap: 1000n,
  at: 4 * hour,
  close: 4 * hour,
  target: 998n,
  floor: 980n,
  ordinary: true,
  costs: terms.costs,
  delayBps: 2000n,
  limitBps: 500n,
};
const clock = bidRisk(bid.at);
const proposed = (q: bigint): WaitOpening => {
  const minimum = String(trailingBid(q, terms.x, terms.t, terms.costs));
  return {
    input: String(q),
    fee: '100',
    at: bid.at,
    action: 'opening',
    admitted: true,
    route: 'standard',
    minimum,
    alternative: false,
    prior: minimum,
    earlier: minimum,
    floor: '970',
    target: '980',
    credit: '0',
    failedSamples: 0,
    lagMs: 0,
    estimateMs: hour,
    samples: 0,
    confirmed: 0,
    span: 26,
    elapsedMs: hour,
    surprise: '0',
  };
};
const offer = proposed(1200n);
const forecast = entryForecast(1200n, book(), book(), terms, hour);

it('checks both depths after the best positive result is removed and counts every bid', () => {
  const branch = { ...forecast.full, sold: 2, robust: '1' };
  const ok = { ...forecast, full: branch, half: branch };
  expect(earnsCash(ok)).toBe(true);
  expect(earnsCash({ ...ok, full: { ...branch, robust: '0' } })).toBe(false);
  expect(earnsCash({ ...ok, half: { ...branch, robust: '-1' } })).toBe(false);
  expect(earnsCash({ ...ok, half: { ...branch, sold: 1 } })).toBe(false);
  expect(earnsCash({ ...ok, offsets: [1, 2] })).toBe(false);
});
it('identifies when one sustained rally is shared by all historical neighbours', () => {
  const xs = book();
  xs[420] = xs[421] = 160000n;
  expect(waitOpening(bid, xs, book(), clock)).toBeUndefined();
  const found = regimeBid(bid, xs, book(), clock, terms, 1000n);
  expect(found?.admitted).toBe(true);
  expect(found?.matchedEntry).toBe(true);
  expect(found?.forecast?.half.sold).toBe(3);
  expect(regimeChoice(found!, xs, book(), terms, 2000n, 0n, false, () => undefined).admitted).toBe(true);
  expect(regimeBid(bid, book(), book(), clock, terms, 1000n)?.admitted).toBe(false);
});
it('keeps the floor, cap, closing period, actual guaranteed output and two observations binding', () => {
  const xs = book();
  xs[420] = xs[421] = 160000n;
  for (const v of [
    { ...bid, ordinary: false },
    { ...bid, floor: 986n },
  ]) {
    expect(regimeBid(v, xs, book(), clock, terms, 1000n)).toBeUndefined();
  }
  expect(regimeBid(bid, xs, book(), clock, terms, 999n)).toBeUndefined();
  expect(regimeBid(bid, xs, book(), clock, { ...terms, remainingMs: 24 * hour }, 1000n)).toBeUndefined();
  expect(() => regimeBid({ ...bid, held: 984n }, xs, book(), clock, terms, 1000n)).toThrow();
  xs[500] = 111000n;
  expect(regimeBid(bid, xs, book(), clock, terms, 1000n)).toBeUndefined();
  xs[500] = 100000n;
  xs[502] = 100400n;
  expect(regimeBid({ ...bid, at: bid.at + hour / 4 }, xs, book(), clock, terms, 1000n)).toBeUndefined();
});
it('does not override a timing rejection from the original policy', () => {
  const xs = book();
  xs[501] = 125000n;
  xs[400] = xs[401] = xs[450] = xs[451] = 160000n;
  const high = { ...bid, target: 983n };
  const first = waitOpening(high, xs, book(), clock);
  expect(first?.admitted).toBe(false);
  expect(regimeBid(high, xs, book(), clock, terms, 1000n)).toEqual(first);
});
it('rounds the time-weighted unsold reserve down to the permitted principal grid', () => {
  expect(regimeSize(1200n, forecast, terms, 2000n, 160n, hour)).toBe(1100n);
  expect(regimeSize(1200n, forecast, terms, 2000n, 160n, hour / 2)).toBe(1150n);
  const mixed = { ...forecast, half: { ...forecast.half, stale: 1, sold: 1 } };
  expect(regimeSize(1200n, mixed, terms, 2000n, 160n, hour)).toBe(1162n);
  expect(regimeSize(1001n, forecast, terms, 2000n, 160n, hour)).toBe(1000n);
  expect(regimeSize(1000n, forecast, terms, 2000n, 160n, hour)).toBe(1000n);
  expect(() => regimeSize(1200n, mixed, terms, 2000n, 160n, hour + 1)).toThrow();
});
it('requires a strict delay-weighted majority and no positive cash for a stale veto', () => {
  const stale = { ...forecast.full, stale: 3, cash: '-300' };
  const f = { ...forecast, full: stale, half: stale };
  const evaluate = (estimateMs: number, cash: string) =>
    regimeChoice(
      { ...offer, estimateMs, forecast: { ...f, half: { ...stale, cash } } },
      book(),
      book(),
      terms,
      2000n,
      0n,
      false,
      () => {
        throw Error('Unexpected repricing');
      }
    );
  expect(evaluate(hour, '-300')).toMatchObject({ staleVeto: true, admitted: false });
  expect(evaluate(hour / 2, '-300').admitted).toBe(true);
  expect(evaluate(hour, '1').admitted).toBe(true);
});
it('rechecks smaller bids and preserves a better original or an invalid replacement', () => {
  const choose = (reprice: Parameters<typeof regimeChoice>[7]) =>
    regimeChoice(offer, book(), book(), terms, 2000n, 0n, false, reprice);
  const changed = choose(proposed);
  expect(changed.sizing?.reduced).toBe(true);
  expect(changed.sizing?.proposed).toBe(changed.input);
  expect(BigInt(changed.input)).toBeLessThan(1200n);
  expect(choose(() => undefined).input).toBe('1200');
  expect(choose((q) => ({ ...proposed(q), admitted: false })).input).toBe('1200');
  expect(
    choose((q) => ({ ...proposed(q), forecast: { ...forecast, half: { ...forecast.half, cash: '-5000' } } })).input
  ).toBe('1200');
  expect(() => choose(() => offer)).toThrow();
  expect(() => choose((q) => ({ ...proposed(q), minimum: '1', prior: '1', earlier: '1' }))).toThrow();
});
