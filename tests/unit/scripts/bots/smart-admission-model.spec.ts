// @vitest-environment node
/** Exact reserve projections, rechecks and purchase receipts on invented books. */
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import {
  admissionMarket,
  admissionClock,
  admissionPath,
  type Prefix,
} from '../../../../scripts/bots/smart-admission-path';
import { admissionCash, admissionModel } from '../../../../scripts/bots/smart-admission-model';
import type { WalletLedger } from '../../../../scripts/bots/smart-cohort-ledger';
import type { Draft } from '../../../../scripts/bots/smart-queue-reservations';
import type { Watch } from '../../../../scripts/bots/smart-recheck-rule';
import { HOUR, validationCandidate } from '../../../../scripts/bots/smart-validation-replay';

const close = 2000 * HOUR;
const watch = { input: '2000', minimum: '1939', fee: '100' };
const flat = Array<bigint>(503).fill(100000n);
const prefix: Prefix = {
  xs: flat,
  ts: flat,
  x: 100000n,
  t: 100000n,
  watch,
  close,
  hours: 26,
  users: 5,
  lotCap: 4000n,
  asset: { symbol: 'DAI', address: 'test', decimals: 18 },
  rates: { networkFeeXor: '0.1', swapFeePercent: '0.6', slippagePercent: '0.5' },
  strategy: validationCandidate('smart-v22'),
  history: [],
  impactLimit: 5n,
};
const at = close + 90000;
const terms = {
  x: prefix.x,
  t: prefix.t,
  maximum: 3000n,
  ceiling: 2000n,
  lotCap: 4000n,
  opening: true,
  available: 2000n,
  gain: 0n,
  limitBps: 500n,
  remainingMs: 26 * HOUR - 90000,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 6n * 10n ** 17n, sellRate: 6n * 10n ** 17n, slip: 5n * 10n ** 17n },
};
type Options = {
  resumeWatch: { watch: Watch; lotCap: bigint };
  reserveOutput: (d: Draft) => boolean;
  observePatience: (e: Watch & { action: string; admitted: boolean }) => void;
};

/** Repeatedly propose buys, including a new quote after a reservation refusal.
 * The projection must stop immediately after the first signed attempt. */
const propose: WalletLedger = function* (m, _c, from, to, _r, _p, _v, opts) {
  const hooks = opts as typeof opts & Options;
  assert.equal(from, 503);
  assert.equal(to, 528);
  assert.equal(hooks.resumeWatch.lotCap, 4000n);
  assert.deepEqual(opts.production, { grantHours: 25, quoteMinute: 0 });
  assert.equal(opts.bidObservations?.length, 0);
  assert(!('advanceWatch' in opts));
  for (let i = from; i < to; i++) {
    const t = m.timestamps[i];
    const when = t + opts.cohortOffset(t);
    if (i === from) assert.equal(when, hooks.resumeWatch.watch.at + HOUR);
    const quote = yield { kind: 'quote', at: when };
    assert(quote);
    const input = 1988n;
    const minimum = (((input * quote.t) / (quote.x + input)) * 995n) / 1000n;
    const order = { kind: 'order' as const, side: 'buy' as const, at: when, input, minimum, fee: 100n, sold: 0n };
    hooks.observePatience({ ...watch, minimum: String(minimum), at: when, action: 'opening', admitted: true });
    if (!hooks.reserveOutput({ ...order, quoteX: quote.x, quoteT: quote.t })) continue;
    yield order;
    throw new Error('Projected receipt continued into the next purchase');
  }
  throw new Error('Reservation never released');
};

it('uses only earlier relative reserve moves and preserves the original exclusive expiry', () => {
  const xs = flat.slice();
  xs[477] = 120000n;
  xs[502] = 230000n;
  const q = { ...prefix, xs, x: 90000n };
  const { books, market } = admissionMarket(q, 476);
  expect(books[1]).toEqual({ x: 108000n, t: 100000n });
  expect(market.closeUnits[503]).toBe(108n * 10n ** 34n);
  expect(market.timestamps.at(-1)).toBe(close + 25 * HOUR);
  expect(books.at(-1)?.x).toBe(90000n);
  expect(() => admissionMarket(q, 477)).toThrow();
  expect(() => admissionMarket({ ...q, ts: flat.slice(1) }, 28)).toThrow();
});

it('holds repeated comparisons for one hour then returns to the absolute rotating slot', () => {
  const clock = admissionClock(close, 4, 5);
  expect(clock.cohortOffset(close + HOUR)).toBe(810000);
  clock.observe({
    action: 'opening',
    admitted: false,
    at: close + HOUR + 810000,
    timing: { action: 'watch', from: close + 810000 },
  });
  expect(clock.cohortOffset(close + 2 * HOUR)).toBe(810000);
  expect(clock.cohortOffset(close + 2 * HOUR)).toBe(810000);
  expect(clock.cohortOffset(close + 3 * HOUR)).toBe(450000);
  expect(() => clock.cohortOffset(close + 5 * HOUR)).toThrow();
});

it('lets a denial expire without a fee and then retries at a later available close', () => {
  const { results } = admissionPath(propose, prefix, 28);
  expect(results[0].buy).toEqual({ input: 2000n, at: at + HOUR, due: at + HOUR + 900000, held: 1939n });
  expect(results[1].blocked).toBe(true);
  expect(results[1].buy!.at).toBeGreaterThan(close + 2 * HOUR);
});

it('scores true delayed slippage as a paid miss and preserves gross purchase size', () => {
  // Select a fixed clock where the first receipt reaches the following book.
  const ts = flat.slice();
  ts[28] = 1000n;
  const { results } = admissionPath(propose, { ...prefix, ts }, 26);
  const b = results[0].buy!;
  expect(b.input).toBe(2000n);
  expect(b.held).toBe(0n);
});

it('keeps unsigned expiry, missed purchase, failed sale, delayed liquidation and oversized lot distinct', () => {
  const books = Array.from({ length: 26 }, () => ({ x: 100000n, t: 100000n }));
  const buy = { at, due: at + HOUR, held: 1939n, input: 2000n };
  const cash = (b: Parameters<typeof admissionCash>[0]) => admissionCash(b, books, at, terms, 1n, 1);
  expect(cash(null)).toMatchObject({ sign: null, cash: 0n, stale: false });
  expect(cash({ ...buy, held: 0n })).toMatchObject({ cash: -100n, stale: true });
  expect(cash({ ...buy, held: 4001n })).toMatchObject({ cash: -2100n, open: true });
  books[1].x = 200000n;
  books[2].x = 190000n;
  books[5].x = books[6].x = 170000n;
  const received = (((((1939n * 170000n) / 101939n) * 994n) / 1000n) * 995n) / 1000n;
  expect(cash(buy)).toEqual({ sign: 0, cash: received - 2300n, retries: 1, open: false, stale: false });
  expect(() => cash({ ...buy, due: at + HOUR + 1 })).toThrow();
});

it('does not use unobserved receipts, trial clocks or cached results from other histories', () => {
  const offer = { ...watch, at, elapsedMs: 90000, estimateMs: HOUR };
  const predict = admissionModel(propose);
  const baseline = predict(offer, flat, flat, terms, prefix);
  expect(baseline).toMatchObject({
    signed: baseline.paths,
    filled: baseline.paths,
    meanInput: '2000',
    meanSignMs: HOUR,
    advance: false,
  });
  const later = { headAt: at - 100, includedAt: at - 10, knownAt: at, failed: true };
  expect(predict(offer, flat, flat, terms, { ...prefix, history: [later] })).toEqual(baseline);
  expect(() => predict(offer, flat, flat, terms, { ...prefix, history: [{ ...later, knownAt: at - 1 }] })).toThrow();
  expect(() => predict({ ...offer, at: at + 1 }, flat, flat, terms, prefix)).toThrow();
});
