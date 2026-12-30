/** Synthetic whole-lot exits and disjoint reserve paths. No market fixture is used. */
import { describe, expect, it } from 'vitest';
import {
  retryAction,
  retryAdvantage,
  retryEstimate,
  retrySales,
  retryTiming,
} from '../../../../scripts/bots/smart-retry-opening';
import { actionValue, waitEstimate, waitTiming, type WaitOpening } from '../../../../scripts/bots/smart-wait-rule';

const hour = 3_600_000;
const h = BigInt(hour);
const q = 1000n;
const costs = { buyRate: 0n, sellRate: 0n, slip: 0n, buyFee: 2n, sellFee: 3n };
const entry = { x: 100000n, t: 101000n };
const sale = { x: 103020n, t: 100000n }; // Gross proceeds of 1020 for a full-depth sale of 1000.
const terms = {
  ...entry,
  costs,
  ceiling: q,
  maximum: q,
  available: 11n,
  lotCap: 2000n,
  opening: true,
  gain: 0n,
  limitBps: 500n,
  remainingMs: 300 * hour,
};
const path = () => Array<typeof entry>(25).fill(entry);

describe('whole-lot exit receipts', () => {
  it('requires two fresh nondecreasing profitable quotes after the receipt and charges from each inclusion', () => {
    const quotes = [1020n, 1010n, 1012n, 1011n, 1013n, 1014n];
    // The failed receipt cannot seed the next bid. A downtick starts a fresh pair at 1011.
    expect(
      retrySales(
        quotes,
        quotes.map(() => true),
        1002n,
        6n,
        3n,
        1,
        0,
        false
      )
    ).toEqual({
      cash: 1008n,
      area: -3n * 5n + 1011n,
      fees: 6n,
      sold: true,
      failures: 1,
      retries: 1,
      exposedHours: 4,
      censored: false,
    });
  });
  it('resets evidence on impact and fee gaps and uses the new minimum for the next attempt', () => {
    for (const gap of [1008n, 1010n]) {
      // Exactly 1008 only restores cost plus the paid failure and next fee. The other gap violates impact.
      const quotes = [1020n, 1000n, 1010n, gap, 1011n, 1012n, 1011n];
      const legal = quotes.map((_, i) => i !== 3 || gap === 1008n);
      expect(retrySales(quotes, legal, 1002n, 6n, 3n, 1, 0, false)).toEqual({
        cash: -6n,
        area: -21n,
        fees: 6n,
        sold: false,
        failures: 2,
        retries: 1,
        exposedHours: 5,
        censored: true,
      });
    }
  });
  it('checks impact only at signing and distinguishes prior paid risk from additional fee debits', () => {
    const quotes = [1020n, 1010n, 1011n, 1012n];
    const legal = [true, true, true, false];
    expect(retrySales(quotes, legal, 1002n, 3n, 3n, 0, 0, true)).toMatchObject({
      cash: 1017n,
      area: 4068n,
      retries: 1,
      exposedHours: 0,
      sold: true,
    });
    expect(retrySales(quotes, legal, 1002n, 3n, 3n, 1, 1, true)).toMatchObject({
      cash: 1009n,
      area: 1009n,
      retries: 1,
      exposedHours: 3,
      sold: true,
    });
    expect(retrySales([1010n, 1010n, 1011n], legal.slice(0, 3), 1002n, 3n, 3n, 1, 1, true)).toMatchObject({
      cash: 1008n,
      retries: 1,
      exposedHours: 2,
      sold: true,
    });
    expect(retrySales(quotes, legal, 1002n, 2n, 3n, 1, 0, true)).toMatchObject({
      cash: 0n,
      area: 0n,
      fees: 0n,
      failures: 0,
      retries: 0,
      exposedHours: 3,
      censored: true,
    });
    expect(() => retrySales(quotes, [], 1002n, 2n, 3n, 1, 0, true)).toThrow();
    expect(() => retrySales(Array(26).fill(1n), Array(26).fill(true), 0n, 2n, 1n, 0, 0, false)).toThrow();
  });
});

/** Two paid failed sales (receipts 3 and 6), then recovery at hour 9 if funded. */
function retryPath() {
  const books = path();
  for (const i of [2, 4, 5, 7, 8, 9]) books[i] = sale;
  return books;
}

describe('opening with a finite fee budget', () => {
  it('reserves both legs, never double-charges fees and stops before an unfunded retry', () => {
    const value = (available: bigint) => retryAction(retryPath(), q, q, { ...terms, available }, 0, 1, 1n);
    expect(value(4n)).toMatchObject({ cash: 0n, area: 0n, fees: 0n, state: 'idle' });
    expect(value(5n)).toMatchObject({ cash: -1005n, area: -1002n * 24n - 3n * 22n, failures: 1, retries: 0, fees: 5n });
    const area = -1002n * 24n - 3n * 22n - 3n * 19n;
    expect(value(10n)).toEqual({
      cash: -1008n,
      area,
      state: 'failedSale',
      failures: 2,
      failedSales: 2,
      retries: 1,
      fees: 8n,
      censored: true,
      exposedHours: 21,
    });
    expect(value(11n)).toEqual({
      cash: 9n,
      area: area + 1017n * 16n,
      state: 'sold',
      failures: 2,
      failedSales: 2,
      retries: 2,
      fees: 11n,
      censored: false,
      exposedHours: 6,
    });
  });
  it('censors a final-hour failure with one hour of fee accounting and no elapsed recovery interval', () => {
    const books = path();
    books[23] = sale;
    expect(retryAction(books, q, q, terms, 0, 1, 1n)).toMatchObject({
      cash: -1005n,
      area: -1002n * 24n - 3n,
      fees: 5n,
      failures: 1,
      exposedHours: 0,
      censored: true,
    });
    books[23] = entry;
    books[24] = sale;
    expect(retryAction(books, q, q, terms, 0, 1, 1n)).toMatchObject({ state: 'held', fees: 2n, censored: false });
    expect(retryAction(books, q, q, terms, 0, 0, 1n)).toMatchObject({ state: 'sold', area: -1002n * 25n + 1017n });
  });
  it('keeps the opening ceiling separate from the 500 bps sale limit and reprices half depth', () => {
    const books = path();
    books[2] = { x: 20400n, t: 19000n };
    books[3] = { x: 2050n, t: 1000n };
    const limited = { ...terms, limitBps: 200n };
    expect(retryAction(books, q, q, limited, 0, 1, 1n)).toMatchObject({ state: 'sold', cash: 20n });
    expect(retryAction(books, q, q, limited, 0, 1, 2n)).toMatchObject({ state: 'held', fees: 2n });
    expect(retryAction(books, q, q, { ...terms, limitBps: 1n }, 0, 1, 1n)).toMatchObject({ state: 'idle', fees: 0n });
    books[2] = { x: 20400n, t: 18999n };
    expect(retryAction(books, q, q, limited, 0, 1, 1n)).toMatchObject({ state: 'held' });
    books[1] = sale;
    expect(retryAction(books, q, q, limited, 0, 1, 1n)).toMatchObject({
      state: 'stale',
      fees: 2n,
      cash: -2n,
      area: -48n,
      failures: 1,
      failedSales: 0,
      exposedHours: 0,
      censored: false,
    });
  });
  it('agrees with one-shot integer rounding and cap checks when no sale fails', () => {
    const books = path();
    const tenth = 10n ** 19n;
    books[0] = { ...entry, t: 100900n };
    books[1] = { x: 200001n, t: 100001n };
    const charged = { ...terms, costs: { ...costs, buyRate: tenth, sellRate: tenth, slip: tenth } };
    for (const depth of [1n, 2n] as const) {
      const value = retryAction(books, q, 810n, charged, 0, 0, depth);
      expect(value).toMatchObject(actionValue(books, q, 810n, charged, 0, 0, depth));
      expect(value.cash).toBe(depth === 1n ? 295n : 285n);
    }
    books[0] = entry;
    books[1] = { ...entry, t: 131300n };
    expect(retryAction(books, q, q, { ...terms, lotCap: 1299n }, 0, 1, 1n)).toMatchObject({ state: 'held', fees: 2n });
    expect(retryAction(books, q, q, { ...terms, lotCap: 1299n }, 1, 1, 1n)).toMatchObject({ state: 'idle', fees: 0n });
    expect(retryAction(books, q, q, { ...terms, remainingMs: 25 * hour }, 1, 1, 1n)).toMatchObject({ state: 'idle' });
  });
});

const selected: WaitOpening = {
  at: 600 * hour,
  action: 'opening',
  admitted: true,
  alternative: false,
  route: 'standard',
  lagMs: 0,
  elapsedMs: hour,
  estimateMs: 1,
  confirmed: 2,
  span: 24,
  samples: 1,
  failedSamples: 0,
  input: '1000',
  minimum: '1000',
  prior: '900',
  earlier: '900',
  floor: '980',
  target: '1000',
  limit: '1000',
  fee: '2',
  surprise: '112',
  credit: '0',
};

describe('delay-weighted opening comparison', () => {
  it('reports full-depth recovery and half-depth censoring separately from stale deferred purchases', () => {
    const xs = Array<bigint>(503).fill(entry.x);
    const ts = Array<bigint>(503).fill(entry.t);
    for (const start of [1, 27]) {
      ts[start - 1] = 90900n;
      for (const [i, p] of retryPath().entries()) {
        xs[start + i] = p.x;
        ts[start + i] = p.t;
      }
    }
    const result = retryTiming({ ...selected, estimateMs: hour }, xs, ts, terms);
    expect(result.waiting?.offsets).toEqual([501, 475]);
    for (const depth of ['full', 'half'] as const) {
      // After two paid failures the new strict hurdle is 1011. Only the full-depth offer clears it.
      const full = depth === 'full';
      expect(result.waiting?.[depth]).toMatchObject({
        nowSold: full ? String(2n * h) : '0',
        laterSold: '0',
        now: {
          failedSales: String(4n * h),
          retries: String((full ? 4n : 2n) * h),
          recovered: full ? String(2n * h) : '0',
          censored: full ? '0' : String(2n * h),
          fees: String((full ? 22n : 16n) * h),
          exposedHours: String((full ? 12n : 42n) * h),
        },
        later: { failedSales: '0', fees: String(4n * h), recovered: '0', exposedHours: '0' },
        preferWait: false,
      });
    }
  });
  it('distinguishes retry counts, retried paths, recovery and censoring at both endpoints', () => {
    const fast = retryAction(retryPath(), q, q, terms, 0, 0, 1n);
    const recovered = retryAction(retryPath(), q, q, terms, 0, 1, 1n);
    const censored = retryAction(retryPath(), q, q, { ...terms, available: 8n }, 0, 1, 1n);
    const day = { instant: { now: fast, later: fast }, delayed: { now: censored, later: recovered } };
    for (const lag of [0, 1, hour / 4, hour]) {
      const slow = BigInt(lag);
      const result = retryAdvantage([day], lag, 2n);
      expect(result.now).toEqual({
        fees: String(5n * h + 3n * slow),
        retries: String(slow),
        retried: String(slow),
        failedSales: String(2n * slow),
        recovered: '0',
        censored: String(slow),
        exposedHours: String(21n * slow),
      });
      expect(result.later).toEqual({
        fees: String(5n * h + 6n * slow),
        retries: String(2n * slow),
        retried: String(slow),
        failedSales: String(2n * slow),
        recovered: String(slow),
        censored: '0',
        exposedHours: String(6n * slow),
      });
      expect(result.nowSold).toBe(String(h - slow));
      expect(result.laterSold).toBe(String(h));
      expect(result.preferWait).toBe(false); // One path disappears under the strongest-day deletion.
    }
  });
  it('vetoes extra exposure even if cash, cash-hours, failure and completed-sale checks all pass', () => {
    const now = retryAction(retryPath(), q, q, terms, 0, 1, 1n);
    const result = (exposedHours: number) => {
      const pair = { now, later: { ...now, cash: now.cash + 3n, area: now.area + 1n, exposedHours } };
      const day = { instant: pair, delayed: pair };
      return retryAdvantage([day, day], hour, 2n);
    };
    expect(result(6).preferWait).toBe(true);
    expect(result(7)).toMatchObject({
      robustCash: String(3n * h),
      robustArea: String(h),
      failures: '0',
      preferWait: false,
    });
  });
  it('retains disjoint completed analogues, both depth votes and the original fallbacks', () => {
    const xs = Array<bigint>(503).fill(entry.x);
    const ts = Array<bigint>(503).fill(entry.t);
    for (const i of [1, 27, 477]) {
      ts[i - 1] = 90900n;
      ts[i + 1] = ts[i + 2] = 131300n;
    }
    ts[501] = 90900n;
    const expected = waitEstimate(selected, xs, ts, terms);
    const result = retryTiming(selected, xs, ts, terms);
    expect(result.waiting?.offsets).toEqual([501, 475, 25]);
    expect(result.waiting).toMatchObject(expected);
    expect(result.admitted).toBe(false);
    expect(result.waiting?.full.now.retries).toBe('0');
    expect(result.waiting?.half.later.exposedHours).toBe('0');
    for (const override of [{ fastHistory: true as const }, { prior: '1000' }, { alternative: true, target: '1001' }])
      expect(retryTiming({ ...selected, ...override }, xs, ts, terms)).toEqual(
        waitTiming({ ...selected, ...override }, xs, ts, terms)
      );
    ts.fill(entry.t);
    ts[477] = 90900n; // An analogue starting at 478 cannot settle its last quote before the present.
    const sparse = retryTiming(selected, xs, ts, terms);
    expect(sparse).toMatchObject({ admitted: true, waiting: { offsets: [], preferWait: false } });
    xs[499] = 900000n;
    expect(retryEstimate(selected, xs, ts, terms)).toEqual(sparse.waiting);
    expect(() => retryEstimate(selected, xs, ts, { ...terms, remainingMs: 24 * hour })).toThrow();
  });
});
