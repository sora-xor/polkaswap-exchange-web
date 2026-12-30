/** Synthetic integer pools and paired cash flows. No replay or market fixture is loaded. */
import { describe, expect, it } from 'vitest';
import { confirmOpening } from '../../../../scripts/bots/smart-confirm-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';
import {
  actionValue,
  waitAdvantage,
  waitEstimate,
  waitOpening,
  waitTiming,
  type WaitOpening,
} from '../../../../scripts/bots/smart-wait-rule';

const hour = 3_600_000;
const h = BigInt(hour);
const at = 600 * hour;
const q = 1000n;
const costs = { buyRate: 0n, sellRate: 0n, slip: 0n, buyFee: 2n, sellFee: 3n };
const entry = { x: 100000n, t: 101000n };
const terms = {
  ...entry,
  costs,
  ceiling: q,
  maximum: q,
  available: 50n,
  lotCap: 2000n,
  opening: true,
  gain: 0n,
  limitBps: 500n,
  remainingMs: 300 * hour,
};
const sale = { x: 103020n, t: 100000n };
const idle = { cash: 0n, area: 0n, failures: 0, state: 'idle' } as const;
const stale = { cash: -2n, area: -48n, failures: 1, state: 'stale' } as const;
const held = { cash: -1002n, area: -25050n, failures: 0, state: 'held' } as const;
type Action = ReturnType<typeof actionValue>;
const sold = (cash: bigint, area: bigint): Action => ({ cash, area, failures: 0, state: 'sold' });

/** A common deadline for both arms, including the entry book and the 24 following observations. */
const path = () => Array(25).fill(entry) as (typeof entry)[];

describe('one bid, one first profitable exit', () => {
  it('debits fixed fees once and measures cash starting at each actual receipt hour', () => {
    const books = path();
    books[2] = books[3] = sale;
    // Gross sale proceeds are 1020 or 1010. A later receipt locks the principal for another hour.
    expect(actionValue(books, q, q, terms, 0, 1, 1n)).toEqual(sold(15n, -1002n * 24n + 1017n * 22n));
    expect(actionValue(books, q, q, terms, 0, 1, 2n)).toEqual(sold(5n, -1002n * 24n + 1007n * 22n));
    expect(actionValue(books, q, q, terms, 1, 0, 1n)).toEqual(sold(15n, -1002n * 24n + 1017n * 23n));
    expect(actionValue(books, q, q, terms, 0, 0, 1n)).toEqual(sold(15n, -1002n * 25n + 1017n * 23n));
    expect(actionValue(books, q, q, terms, 1, 1, 1n)).toEqual({ ...stale, area: -46n });
  });
  it('charges a stale purchase only its fee and stops after the first failed sale despite a better later sale', () => {
    const books = path();
    books[2] = sale;
    books[4] = books[5] = { ...sale, x: 200000n };
    expect(actionValue(books, q, q, terms, 0, 1, 1n)).toEqual({
      cash: -1005n,
      area: -1002n * 24n - 3n * 22n,
      failures: 1,
      state: 'failedSale',
    });
    books[1] = sale;
    expect(actionValue(books, q, q, terms, 0, 1, 1n)).toEqual(stale);
    expect(actionValue(books, q, q, terms, 1, 1, 1n)).toEqual(idle);
  });
  it('charges a larger-than-allowed receipt without treating the inventory as spendable', () => {
    const books = path();
    books[1] = { ...entry, t: 131300n };
    expect(actionValue(books, q, q, { ...terms, lotCap: 1299n }, 0, 1, 1n)).toEqual({ ...held, area: -1002n * 24n });
    expect(actionValue(books, q, q, { ...terms, lotCap: 1300n }, 0, 1, 1n)).toEqual(sold(265n, 3826n));
    expect(actionValue(books, q, q, { ...terms, lotCap: 1299n }, 1, 1, 1n)).toEqual(idle);
  });
  it('applies each pool and slippage floor, with separate odd reserves at half depth', () => {
    const books = path();
    const tenth = 10n ** 19n;
    books[0] = { ...entry, t: 100900n };
    books[1] = { x: 200001n, t: 100001n };
    const charged = { ...terms, costs: { ...costs, buyRate: tenth, sellRate: tenth, slip: tenth } };
    // Net input 900, signed lot 810. Gross 1606 → 1445 → 1300, or 1594 → 1434 → 1290.
    expect(actionValue(books, q, 810n, charged, 0, 0, 1n)).toEqual(sold(295n, 6078n));
    expect(actionValue(books, q, 810n, charged, 0, 0, 2n)).toEqual(sold(285n, 5838n));
    expect(actionValue(books, q, 811n, charged, 0, 0, 1n)).toEqual(idle);
  });
  it('requires strict profit, accepts exactly 5% signing impact and never looks past the common horizon', () => {
    const books = path();
    books[2] = books[3] = { x: 101505n, t: 100000n }; // 1005 repays principal and both fees exactly.
    books[23] = { x: 20400n, t: 19000n };
    books[24] = { x: 2050n, t: 1000n };
    expect(actionValue(books, q, q, terms, 0, 1, 1n)).toEqual(sold(20n, -1002n * 24n + 1022n));
    books[23] = { x: 20400n, t: 18999n };
    books[24] = sale;
    expect(actionValue(books, q, q, terms, 0, 1, 1n)).toEqual({ ...held, area: -1002n * 24n });
    expect(actionValue(books, q, q, terms, 0, 0, 1n)).toEqual(sold(15n, -25050n + 1017n));
  });
  it('withdraws an expired or over-impact idea and rejects malformed paths', () => {
    const books = path();
    expect(actionValue(books, q, q, { ...terms, remainingMs: 25 * hour }, 1, 0, 1n)).toEqual(idle);
    expect(actionValue(books, q, q, { ...terms, remainingMs: 25 * hour + 1 }, 1, 0, 1n)).toEqual({
      ...held,
      area: -1002n * 24n,
    });
    expect(actionValue(books, q, q, { ...terms, limitBps: 1n }, 0, 0, 1n)).toEqual(idle);
    expect(() => actionValue(books.slice(1), q, q, terms, 0, 1, 1n)).toThrow();
    expect(() => actionValue(books, q + 1n, q, terms, 0, 1, 1n)).toThrow();
    expect(() => actionValue(books, q, q, { ...terms, limitBps: 501n }, 0, 1, 1n)).toThrow();
  });
});

/** Fixed pair at both endpoints to isolate removal and eligibility from the delay weights. */
function day(now: Action, later: Action) {
  const pair = { now, later };
  return { instant: pair, delayed: pair };
}

describe('paired value of one extra observation', () => {
  it('mixes instant and delayed differences with integer millisecond weights, including direction and sales', () => {
    const pair = { instant: { now: sold(1n, -1n), later: sold(6n, 0n) }, delayed: { now: stale, later: idle } };
    for (const lag of [0, 1, hour / 4, hour]) {
      const late = BigInt(lag),
        fast = h - late;
      expect(waitAdvantage([pair], lag, 2n)).toEqual({
        cash: String(5n * fast + 2n * late),
        area: String(fast + 48n * late),
        failures: String(-late),
        robustCash: '0',
        robustArea: '0',
        nowSold: String(fast),
        laterSold: String(fast),
        preferWait: false,
      });
    }
  });
  it('removes the strongest cash and area days separately, retaining losses and requiring more than one fee', () => {
    const samples = [
      day(sold(1n, 0n), sold(11n, 4n)),
      day(sold(1n, 0n), sold(7n, 12n)),
      day(sold(3n, 1n), sold(1n, 0n)),
    ];
    expect(waitAdvantage(samples, 1, 2n)).toMatchObject({
      cash: String(14n * h),
      area: String(15n * h),
      robustCash: String(4n * h),
      robustArea: String(3n * h),
      preferWait: true,
    });
    expect(waitAdvantage(samples, hour, 4n).preferWait).toBe(false);
    expect(waitAdvantage([samples[2]], hour, 2n).robustCash).toBe(String(-2n * h));
    expect(waitAdvantage([day(idle, sold(10n, 0n)), day(idle, sold(10n, 1n))], hour, 2n).preferWait).toBe(false);
  });
  it('cannot prefer more failures, fewer completed exits or inactivity even with better cash and time', () => {
    const gain = day(sold(1n, 0n), sold(101n, 100n));
    for (const sample of [
      [gain, gain, day(idle, stale)],
      [gain, gain, day(sold(1n, 0n), idle)],
      [day(held, idle), day(held, idle)],
    ]) {
      const evidence = waitAdvantage(sample, hour, 2n);
      expect(BigInt(evidence.robustCash)).toBeGreaterThan(2n * h);
      expect(BigInt(evidence.robustArea)).toBeGreaterThan(0n);
      expect(evidence.preferWait).toBe(false);
    }
    expect(waitAdvantage([], 0, 1n).preferWait).toBe(false);
    for (const ms of [-1, 0.1, hour + 1]) expect(() => waitAdvantage([], ms, 1n)).toThrow();
  });
});

const selected: WaitOpening = {
  at,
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
/** A rising or falling observation with an isolated one-hour improvement after each match. */
function analogues(starts: number[], prior = 900n) {
  const xs = Array<bigint>(503).fill(entry.x);
  const ts = Array<bigint>(503).fill(entry.t);
  for (const i of starts) {
    ts[i - 1] = 101n * prior;
    ts[i + 1] = 131300n;
  }
  ts[501] = 101n * prior;
  return { xs, ts };
}

describe('historical analogues and confirmation', () => {
  it('uses nonoverlapping windows and transports reserve ratios before paired pricing at both depths', () => {
    const { xs, ts } = analogues([1, 27, 476]);
    // A different liquidity level on the first path supplies the same relative changes.
    for (let i = 0; i <= 25; i++) {
      xs[i] *= 2n;
      ts[i] = (ts[i] / 101n) * 201n;
    }
    const instant = waitEstimate({ ...selected, estimateMs: 0 }, xs, ts, terms);
    expect(instant.offsets).toEqual([501, 475, 26]);
    // Immediate now holds 1000 without an exit. Waiting buys 1300 then sells at hour two.
    expect(instant.full).toMatchObject({
      cash: String(3n * 1267n * h),
      area: String(3n * 30143n * h),
      nowSold: '0',
      laterSold: String(3n * h),
      preferWait: true,
    });
    expect(instant.half).toMatchObject({
      cash: String(3n * 1251n * h),
      area: String(3n * 29775n * h),
      preferWait: true,
    });
    expect(instant.preferWait).toBe(true);
    const delayed = waitEstimate({ ...selected, estimateMs: hour }, xs, ts, terms);
    // Now buys 1300 on its later receipt. A deferred purchase misses its minimum at hour two.
    expect(delayed.full).toMatchObject({
      cash: String(-3n * 267n * h),
      area: String(-3n * (3826n + 46n) * h),
      failures: String(3n * h),
      nowSold: String(3n * h),
      laterSold: '0',
    });
    expect(delayed.preferWait).toBe(false);
  });
  it('excludes an unfinished observation, ignores its later prices and matches direction and elapsed time', () => {
    const complete = analogues([1, 27]);
    const unfinished = analogues([1, 27, 478]);
    const result = waitEstimate(selected, complete.xs, complete.ts, terms);
    const boundary = analogues([477]);
    expect(waitEstimate(selected, boundary.xs, boundary.ts, terms).offsets).toEqual([25]);
    unfinished.xs[499] = 900000n;
    expect(waitEstimate(selected, unfinished.xs, unfinished.ts, terms)).toEqual(result);
    const falling = analogues([1, 27], 1100n);
    expect(waitEstimate({ ...selected, prior: '1100' }, falling.xs, falling.ts, terms).offsets).toEqual([501, 475]);
    expect(waitEstimate({ ...selected, elapsedMs: hour / 4 }, complete.xs, complete.ts, terms).offsets).toEqual([]);
    expect(() => waitEstimate({ ...selected, minimum: '999' }, complete.xs, complete.ts, terms)).toThrow();
    expect(() => waitEstimate(selected, complete.xs, complete.ts, { ...terms, remainingMs: 24 * hour })).toThrow();
  });
  it('defers only after comparing both depths and preserves admission without sufficient analogues', () => {
    const { xs, ts } = analogues([1, 27]);
    // Even one millisecond of delayed weight prevents waiting if it incurs an extra stale purchase.
    expect(waitTiming(selected, xs, ts, terms).waiting?.full.failures).toBe('2');
    for (const i of [1, 27]) ts[i + 2] = ts[i + 1];
    expect(waitTiming(selected, xs, ts, terms)).toMatchObject({ admitted: false, waiting: { preferWait: true } });
    // The smaller improvement covers fees at full depth only.
    for (const i of [1, 27]) ts[i + 1] = ts[i + 2] = 1027n * 101n;
    expect(waitTiming(selected, xs, ts, terms)).toMatchObject({
      admitted: true,
      waiting: { full: { preferWait: true }, half: { preferWait: false }, preferWait: false },
    });
    const sparse = analogues([]);
    expect(waitTiming(selected, sparse.xs, sparse.ts, terms)).toMatchObject({
      admitted: true,
      waiting: { offsets: [], preferWait: false },
    });
    const quiet = waitTiming({ ...selected, prior: '1000' }, xs, ts, terms);
    expect(quiet.confirm?.reason).toBe('stable');
    expect(quiet.waiting).toBeUndefined();
    const alternative = waitTiming({ ...selected, alternative: true, target: '1001' }, xs, ts, terms);
    expect(alternative.confirm?.reason).toBe('unconfirmed');
    expect(alternative.admitted).toBe(false);
    expect(alternative.waiting).toBeUndefined();
  });
  it('uses the fast branch only when actual target headroom covers a lost fee at the estimated lag', () => {
    const { xs, ts } = analogues([], 1000n);
    const bid = {
      at,
      close: at,
      q,
      held: 1100n,
      target: 1096n,
      floor: 900n,
      cap: q,
      costs,
      limitBps: 500n,
      delayBps: 0n,
      ordinary: true,
    };
    const headAt = at - 2 * hour;
    const receipt = { headAt, includedAt: headAt + 300000, knownAt: at - 1, failed: false };
    const fast = bidRisk(at, [receipt]);
    expect(confirmOpening(bid, xs, ts, fast)?.admitted).toBe(false);
    const accelerated = waitOpening(bid, xs, ts, fast)!;
    expect(accelerated).toMatchObject({
      admitted: true,
      early: '3',
      fastHistory: true,
      minimum: '1100',
      input: '1000',
    });
    const timed = waitTiming(accelerated, xs, ts, { ...terms, t: 111100n });
    expect(timed.confirm?.reason).toBe('fast');
    expect(timed.waiting).toBeUndefined();
    expect(waitOpening({ ...bid, target: 1097n }, xs, ts, fast)?.admitted).toBe(false);
    expect(waitOpening({ ...bid, ordinary: false }, xs, ts, fast)?.admitted).toBe(false);
    for (const risk of [
      bidRisk(at),
      bidRisk(at, [{ ...receipt, failed: true }]),
      bidRisk(at, [{ ...receipt, knownAt: at }]),
      bidRisk(at, [{ ...receipt, includedAt: receipt.includedAt + 1 }]),
    ])
      expect(waitOpening(bid, xs, ts, risk)?.admitted).toBe(false);
  });
});
