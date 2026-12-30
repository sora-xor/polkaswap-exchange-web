// @vitest-environment node
/** Paired synthetic sale paths using integer codec amounts and no historical market inputs. */
import { expect, it } from 'vitest';
import { forecastMs } from '../../../../scripts/bots/smart-continuation-rule';
import {
  lastchancePath,
  lastchancePaths,
  laterOpportunity,
  type LastchanceTerms,
} from '../../../../scripts/bots/smart-lastchance-model';
import { HOUR } from '../../../../scripts/bots/smart-passage-model';
import { at, branch, flat, left, lot, q, trend } from './fixtures/smart-retarget-book';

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
};
const history = { ...lot.history, count: 3, totalMs: 3 * HOUR };
const balance: LastchanceTerms = {
  ...whole,
  x: 26000n,
  t: 16000n,
  held: 450n,
  first: 550n,
  basis: 1100n,
  buyFee: 100n,
  maximum: 10000n,
  proceeds: 680n,
  failed: 100n,
  fee: 100n,
  available: 200n,
  minimum: 661n,
  target: 620n,
  lagMs: forecastMs(history, at),
  lot: { ...lot, first: false, history, principal: 1000n, buyFee: 100n, maximum: 10000n, scheduled: 620n },
  miss: { ...whole.miss, minimum: 661n },
};

/** A whole-lot projection supplies credits directly, with independent signing restrictions. */
function full(...args: Parameters<typeof branch>) {
  return { kind: 'whole' as const, market: branch(...args) };
}

/** The staged path supplies pool reserves before the earlier partial sale. */
function remainder(xs: bigint[], ts: bigint[] = []) {
  return {
    kind: 'balance' as const,
    market: { book: (h: number) => ({ x: xs[h] ?? 0n, t: ts[h] ?? balance.t }), closes: () => flat },
  };
}

it('leaves all of the open lot out of both histories, rounding fractional follow-up hours up', () => {
  const xs = Array<bigint>(503).fill(52000n);
  const ts = Array<bigint>(503).fill(32000n);
  const remainingMs = 220 * HOUR;
  // With 42 hours elapsed, the final permitted book is 458, including hour zero at 239.
  const origins = lastchancePaths({ ...whole, remainingMs }, xs, ts);
  expect(origins.slice(0, 2).map((p) => p.index)).toEqual([239, 213]);
  expect(origins[0].path.kind).toBe('whole');
  expect(origins[0].path.market.book(219)).toMatchObject({ credit: whole.minimum });
  expect(() => origins[0].path.market.book(220)).toThrow();
  expect(lastchancePaths({ ...whole, remainingMs: remainingMs + 1 }, xs, ts)[0].index).toBe(238);
  expect(lastchancePaths(whole, xs, ts)[0].index).toBe(433);
  expect(lastchancePaths(balance, xs, ts)).toEqual([]);
  for (const i of [189, 214, 239, 280, 502]) xs[i - 1] = 48000n;
  const staged = lastchancePaths({ ...balance, remainingMs }, xs, ts);
  expect(staged.map((p) => p.index)).toEqual([239, 214, 189]);
  expect(staged[0].path.kind).toBe('balance');
  expect(staged[0].path.market.book(219)).toEqual({ x: balance.x, t: balance.t });
  expect(() => staged[0].path.market.book(220)).toThrow();
  expect(lastchancePaths({ ...balance, remainingMs: remainingMs + 1 }, xs, ts)[0].index).toBe(214);
});

it('rejects inconsistent receipts, non-hourly decisions, unprofitable retries and mismatched lot kinds', () => {
  const xs = Array<bigint>(503).fill(q.x);
  const invalid: Partial<LastchanceTerms>[] = [
    { at: at + 1, ageMs: whole.ageMs + 1 },
    { ageMs: whole.ageMs + 1 },
    { remainingMs: 6 * HOUR },
    { remainingMs: 295 * HOUR },
    { miss: { ...whole.miss, at } },
    { miss: { ...whole.miss, quotedAt: lot.openedAt - 1 } },
    { basis: whole.basis - 1n },
    { available: 19n },
    { failed: 0n },
    { failed: 11n },
    { target: 986n },
    { proceeds: 1n },
    { first: 1n },
  ];
  for (const edit of invalid) expect(() => lastchancePaths({ ...whole, ...edit }, xs, xs)).toThrow();
  expect(() => lastchancePaths({ ...balance, proceeds: 639n }, xs, xs)).toThrow();
  expect(() => lastchancePath(whole, remainder([26000n]), 0)).toThrow();
  expect(() => lastchancePath(balance, full([985n]), 0)).toThrow();
});

it('requires a fresh whole-lot hurdle even when the next signed credit would have survived', () => {
  const terms = { ...whole, remainingMs: 109 * HOUR };
  const path = full([985n, 985n, 1000n], [], trend);
  expect(laterOpportunity(terms, path, 1)).toBe(1);
  expect(laterOpportunity({ ...terms, lot: { ...lot, purchaseDelay: 0 } }, path, 1)).toBeNull();
});

it('distinguishes losing the whole-lot sale to a retry fee from having no profitable alternative', () => {
  const path = full([985n, 1000n, 989n, 989n, 989n]);
  // Waiting signs 1000 and misses. The fee-free scan can still sign 989 at hour two.
  expect(laterOpportunity(whole, path, 0)).toBe(1);
  expect(lastchancePath(whole, path, 1)).toEqual({
    now: { closed: true, profit: true, time: HOUR, failed: 0n, cash: 16n, capped: 1n },
    later: { closed: true, profit: false, time: 4 * HOUR, failed: 10n, cash: -5n, capped: -9n },
    immediate: true,
    next: 2,
    last: false,
    lost: true,
    rescued: false,
  });
});

it('counts only a profitable first settlement as the final opportunity', () => {
  const last = lastchancePath(whole, full([985n, 985n]), 1);
  expect(last).toMatchObject({ immediate: true, next: null, last: true, lost: true, rescued: false });
  const missed = lastchancePath(whole, full([985n, 980n]), 1);
  expect(missed).toMatchObject({ immediate: false, next: null, last: false, lost: false, rescued: false });
  const retry = lastchancePath(whole, full([985n, 980n, 1000n, 1000n]), 1);
  expect(retry).toMatchObject({ now: { profit: true, time: 3 * HOUR, failed: 10n }, immediate: false, rescued: false });
});

it('recognizes a rescued profit when skipping the first signature saves a fee on either lot', () => {
  const result = lastchancePath(whole, full([985n, 980n, 990n, 990n]), 1);
  expect(result).toMatchObject({
    now: { closed: true, profit: false, cash: -4n, failed: 10n },
    later: { closed: true, profit: true, cash: 6n, failed: 0n },
    immediate: false,
    last: false,
    lost: false,
    rescued: true,
    next: 2,
  });
  const staged = lastchancePath(balance, remainder([26000n, 25000n, 26000n, 26000n]), 1);
  expect(staged).toMatchObject({
    now: { closed: false, failed: 100n, paid: 100n, cash: -620n },
    later: { signed: 1, time: 2 * HOUR, profit: true, failed: 0n, paid: 100n, cash: 41n },
    immediate: false,
    last: false,
    lost: false,
    rescued: true,
    next: 1,
  });
});

it('keeps looking past a break-even final balance and uses the actual receipt to assess profit', () => {
  // After depleting the first 550, these pools credit 661, 620, 620 and 621. Costs require more than 620.
  const path = remainder([26000n, 24400n, 24400n, 24430n]);
  expect(laterOpportunity(balance, path, 0)).toBe(3);
  expect(laterOpportunity(balance, path, 1)).toBe(2);
  expect(lastchancePath(balance, path, 0)).toMatchObject({
    later: { closed: true, cash: 0n, profit: false },
    immediate: true,
    lost: true,
    last: false,
  });
  expect(lastchancePath(balance, remainder([26000n, 24400n, 24400n]), 0)).toMatchObject({
    immediate: true,
    next: null,
    lost: true,
    last: true,
  });
});

it('stops the retry policy at fee exhaustion while the opportunity scan can still find a sale', () => {
  const path = full([985n, 1020n, 993n, 992n, 991n, 990n, 1200n]);
  expect(lastchancePath(whole, path, 1)).toMatchObject({
    later: { closed: false, failed: 20n, cash: -994n, time: left },
    next: 5,
    lost: true,
    last: false,
  });
});

it('rejects thin new signatures and leaves receipts at expiry uncharged and uncredited', () => {
  const thin = full([985n, 985n, 0n, 0n, 0n, 0n, 0n, 990n, 1000n], [1, 2, 3, 4, 5, 6]);
  const staged = remainder([26000n, 26000n, 0n, 0n, 0n, 0n, 0n, 26000n, 26000n], [16000n, 7999n]);
  for (const [terms, path, cash] of [
    [whole, thin, -974n],
    [balance, staged, -520n],
  ] as const) {
    const expiry = lastchancePath(terms, path, 1);
    expect(expiry).toMatchObject({
      immediate: true,
      next: null,
      last: true,
      lost: true,
      later: { closed: false, time: left, failed: 0n, cash },
    });
    if (path.kind === 'balance') expect(expiry.later).toMatchObject({ signed: 7, pending: true, paid: 0n });
    expect(lastchancePath({ ...terms, remainingMs: left + 1 }, path, 1)).toMatchObject({
      next: 7,
      last: false,
      lost: false,
      later: { closed: true, profit: true, time: left },
    });
  }
});
