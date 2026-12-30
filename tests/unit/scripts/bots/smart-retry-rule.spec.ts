// @vitest-environment node
/** Deterministic synthetic pools, unrelated to the research dates. */
import { describe, it, expect } from 'vitest';
import { exitProjection, recoveryDays, retryBid, type ExitState } from '../../../../scripts/bots/smart-retry-rule';
import { waitOpening } from '../../../../scripts/bots/smart-wait-rule';
import { bidRisk } from '../../../../scripts/bots/smart-latency-rule';

const hour = 3_600_000;
const q: ExitState = {
  x: 120000n,
  t: 99000n,
  held: 1000n,
  minimum: 1194n,
  sellRate: 0n,
  cost: 1000n,
  fee: 100n,
  available: 400n,
  failures: 0,
  lagMs: hour,
  at: 4 * hour,
  lastReceipt: hour,
  remainingMs: 30 * hour,
  hurdle: 1200n,
  previouslyDeferred: false,
};
const bid: Parameters<typeof retryBid>[0] = {
  q: 1000n,
  held: 985n,
  cap: 1000n,
  ordinary: true,
  at: 3 * hour,
  close: 3 * hour,
  target: 998n,
  floor: 980n,
  costs: { buyFee: 100n, sellFee: 100n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
  limitBps: 500n,
  delayBps: 1500n,
};
const book = (amount = 100000n) => Array<bigint>(503).fill(amount);
const support = (n: number) => {
  const xs = book();
  for (let d = 0; d < n; d++) xs.fill(150000n, 502 - (d + 1) * 24, 505 - (d + 1) * 24);
  return xs;
};

describe('paid recovery evidence for a new purchase', () => {
  it('requires a majority of distinct days including the last, inside the fee budget', () => {
    const xs = support(4),
      ts = book(),
      risk = bidRisk(bid.at);
    expect(waitOpening(bid, xs, ts, risk)).toBeUndefined();
    expect(retryBid(bid, xs, ts, risk, 300n)).toMatchObject({
      admitted: true,
      recoveryDays: [0, 1, 2, 3],
      minimum: '985',
    });
    expect(retryBid(bid, support(3), ts, risk, 300n)).toBeUndefined();
    expect(retryBid({ ...bid, floor: 986n }, xs, ts, risk, 300n)).toBeUndefined();
    expect(retryBid({ ...bid, ordinary: false }, xs, ts, risk, 300n)).toBeUndefined();
    expect(recoveryDays(bid, xs, ts, 299n)).toEqual([]);
    expect(recoveryDays(bid, support(5).fill(100000n, 478), ts, 300n)).toEqual([]);
  });
  it('does not reuse a stale quote, an impact-blocked book or the last mark', () => {
    const xs = support(5);
    xs[480] -= 2000n;
    expect(recoveryDays(bid, xs, book(), 500n)).toEqual([]);
    expect(recoveryDays(bid, support(5), book(20000n), 500n)).toEqual([]);
    const books = support(4);
    books[502] = 1n;
    expect(recoveryDays(bid, books, book(), 300n)).toEqual([0, 1, 2, 3]);
    expect(retryBid({ ...bid, held: 990n }, books, book(), bidRisk(bid.at), 300n)).toBeUndefined();
  });
});

describe('scheduled or earlier exits from visible books only', () => {
  it('prefers earlier cash when every path clears both actions, using the quoted amount', () => {
    const result = exitProjection(q, undefined, book(), book());
    expect(result).toMatchObject({ action: 'advance', cash: '0', paid: '0', exposure: '0', closed: '0', horizon: 24 });
    expect(BigInt(result.area)).toBe(BigInt(result.offsets.length * hour) * 1094n);
    expect(result.offsets.every((n, i) => n >= 25 && (!i || result.offsets[i - 1] - n === 26))).toBe(true);
    expect(exitProjection({ ...q, hurdle: 1194n }, undefined, book(), book()).action).toBe('submit');
    expect(exitProjection({ ...q, remainingMs: 7 * hour }, undefined, book(), book()).horizon).toBe(6);
  });
  it('can defer a profitable order for just one reading after repeated stale sales, with fees reserved', () => {
    const xs = Array.from({ length: 503 }, (_, j) => (j % 26 <= 1 ? 120000n : 116000n));
    const order = { ...q, hurdle: 1150n };
    const projection = exitProjection(order, undefined, xs, book());
    expect(projection.action).toBe('defer');
    expect(BigInt(projection.exposure)).toBeGreaterThan(0n);
    expect(BigInt(projection.paid)).toBeGreaterThan(0n);
    expect(exitProjection({ ...order, previouslyDeferred: true }, undefined, xs, book()).action).toBe('submit');
    expect(exitProjection({ ...order, available: 199n }, undefined, xs, book()).action).toBe('submit');
    expect(exitProjection({ ...order, lagMs: 1 }, undefined, xs, book()).action).toBe('submit');
    // One influential path cannot authorize a deferral.
    expect(exitProjection(order, undefined, book(120000n).fill(116000n, 2, 26), book()).action).toBe('submit');
  });
  it('requires two fresh comparable marks for a discretionary earlier retry', () => {
    const again = { ...q, failures: 1 };
    const previous = { ...q, at: 3 * hour };
    expect(exitProjection(again, undefined, book(), book()).action).toBe('skip');
    expect(exitProjection(again, previous, book(), book()).action).toBe('advance');
    expect(exitProjection({ ...again, lastReceipt: previous.at }, previous, book(), book()).action).toBe('skip');
    expect(exitProjection(again, { ...previous, cost: 999n }, book(), book()).action).toBe('skip');
    expect(exitProjection(again, { ...previous, minimum: 1195n }, book(), book()).action).toBe('skip');
  });
  it('rejects incompatible money, clocks, sales at cost and impact breaches', () => {
    for (const change of [
      { cost: 1094n },
      { lastReceipt: q.at },
      { lagMs: 0 },
      { remainingMs: 6 * hour },
      { t: 18999n },
      { minimum: 1195n },
      { available: 99n },
    ])
      expect(() => exitProjection({ ...q, ...change }, undefined, book(), book())).toThrow();
  });
});
