/** Synthetic openings, completed reserve pairs and prior receipts only. */
import { describe, expect, it } from 'vitest';
import {
  confirmOpening,
  confirmTiming,
  survivalCounts,
  type ConfirmOpening,
} from '../../../../scripts/bots/smart-confirm-rule';
import { bidRisk, latencyOpening } from '../../../../scripts/bots/smart-latency-rule';

const hour = 3_600_000;
const at = 600 * hour;
const costs = { buyFee: 1n, sellFee: 1n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n };
const bid = {
  q: 1000n,
  held: 1000n,
  cap: 1000n,
  target: 1001n,
  floor: 999n,
  at,
  close: at,
  ordinary: true,
  costs,
  limitBps: 500n,
  delayBps: 0n,
};
const cold = bidRisk(at);

/** At input 1000 and reserve 100000, invert the pool quotient and the 199/200 haircut. */
const tokenReserve = (out: bigint) => 101n * ((out * 200n + 198n) / 199n);

/** A flat book interrupted by two isolated, equal quote/inclusion pairs. */
function books(first = 0, span = 24, x = 103020n) {
  const xs = Array<bigint>(503).fill(100000n);
  const ts = Array<bigint>(503).fill(tokenReserve(1000n));
  for (const i of [first, first + span]) {
    xs[i] = xs[i + 1] = x;
    ts[i] = ts[i + 1] = 100000n;
  }
  return { xs, ts };
}

/** Observe each receipt in a separate quote hour strictly before the new bid. */
function receipt(delay: number, ageHours = 2, failed = false) {
  const headAt = at - ageHours * hour;
  return { headAt, includedAt: headAt + delay, knownAt: at - 1, failed };
}

describe('steady discretionary opening', () => {
  it('uses completed older pairs exactly one day apart when the recent week supplied no support', () => {
    const { xs, ts } = books();
    expect(latencyOpening(bid, xs, ts, cold)).toBeUndefined();
    const offer = confirmOpening(bid, xs, ts, cold)!;
    expect(offer).toMatchObject({
      admitted: true,
      stableEntry: true,
      route: 'steady',
      alternative: true,
      minimum: '1000',
      target: '1001',
      floor: '999',
      confirmed: 2,
      span: 24,
    });
    expect(confirmTiming(offer, xs, ts, costs).confirm).toEqual({ reason: 'stable', cleared: 0, stale: 0 });
    for (const change of [{ ordinary: false }, { held: 998n }, { delayBps: 1n }])
      expect(confirmOpening({ ...bid, ...change }, xs, ts, cold)).toBeUndefined();
    // At 102918 the signed sale is 1003, exactly principal, a buy fee and two sale fees.
    for (const b of [books(0, 23), books(0, 24, 102918n)])
      expect(confirmOpening(bid, b.xs, b.ts, cold)).toBeUndefined();
    xs[25] -= 102n;
    expect(confirmOpening(bid, xs, ts, cold)).toBeUndefined();
  });
  it('requires both earlier readings and scales the final comparison to the actual quote interval', () => {
    const { xs, ts } = books(0, 24, 110000n);
    ts[500] = tokenReserve(990n);
    expect(confirmOpening(bid, xs, ts, cold)).toBeUndefined();
    // Within the hour, the two comparison books shift to indices 501 and 502.
    const later = { ...bid, at: at + hour / 4, held: 1001n, target: 1005n };
    expect(confirmOpening(later, xs, ts, cold)).toMatchObject({
      stableEntry: true,
      elapsedMs: hour / 4,
      prior: '1000',
      earlier: '1000',
    });
    expect(confirmOpening({ ...later, held: 1002n }, xs, ts, cold)).toBeUndefined();
    expect(confirmOpening({ ...later, held: 1002n, at: at + hour / 2 }, xs, ts, cold)).toMatchObject({
      stableEntry: true,
    });
  });
  it('leaves the earlier route intact and never substitutes a falling quote for the recovery floor', () => {
    const { xs, ts } = books(400);
    const fast = bidRisk(at, [receipt(60_000)]);
    const earlier = latencyOpening(bid, xs, ts, fast);
    expect(earlier).toMatchObject({ alternative: true, route: 'steady', admitted: true });
    expect(confirmOpening(bid, xs, ts, fast)).toEqual(earlier);
    expect(confirmOpening({ ...bid, held: 998n }, xs, ts, fast)).toBeUndefined();
  });
});

describe('survival of a signed bid', () => {
  function counts(values: bigint[], now: bigint, elapsed = hour) {
    return survivalCounts(
      1000n,
      1000n,
      now,
      elapsed,
      values.map(() => 100000n),
      values.map(tokenReserve),
      costs
    );
  }
  it('matches proportional rising moves, treats equality as settled and excludes the unobserved last receipt', () => {
    const values = [1000n, 1100n, 1100n, 990n, 1089n, 1088n, 1000n, 1100n];
    expect(counts(values, 1100n)).toEqual({ cleared: 1, stale: 1 });
    expect(counts(values, 1050n, hour / 2)).toEqual({ cleared: 1, stale: 1 });
    expect(counts(values, 1050n, hour / 2 - 1)).toEqual({ cleared: 0, stale: 0 });
    expect(counts([...values, 1100n], 1100n)).toEqual({ cleared: 2, stale: 1 });
  });
  it('measures falling moves in the same direction and skips zero-priced comparisons', () => {
    expect(counts([1000n, 900n, 900n, 810n, 809n, 1100n], 900n)).toEqual({ cleared: 1, stale: 1 });
    expect(survivalCounts(1n, 10n, 11n, hour, [100n, 100n, 100n], [1n, 1000n, 1n], costs)).toEqual({
      cleared: 0,
      stale: 0,
    });
  });
  it('rejects invalid frequencies, unchanged quotes and mismatched observations', () => {
    const sample = [1000n, 1050n, 1100n];
    for (const elapsed of [0, -1, 1.5, hour + 1]) expect(() => counts(sample, 1050n, elapsed)).toThrow();
    expect(() => counts(sample, 1000n)).toThrow();
    expect(() => counts(sample.slice(0, 2), 1050n)).toThrow();
    expect(() => survivalCounts(1n, 10n, 11n, hour, sample, sample.slice(1), costs)).toThrow();
  });
});

describe('confirmation of the selected size', () => {
  const ordinary = { ...bid, target: 980n, floor: 970n };
  const { xs, ts } = books(400, 24, 110000n);
  const base = confirmOpening(ordinary, xs, ts, cold)!;
  const flat = Array<bigint>(503).fill(100000n);
  const tape = Array<bigint>(503).fill(tokenReserve(1000n));
  const decide = (change: Partial<ConfirmOpening>) => confirmTiming({ ...base, ...change }, flat, tape, costs);
  it('requires a strict excess of past cleared bids after reserving a reversal', () => {
    const jump = { ...base, minimum: '1100' };
    const history = tape.slice();
    const check = (offer = jump) => confirmTiming(offer, flat, history, costs);
    expect(check().admitted).toBe(false);
    history[1] = history[2] = tokenReserve(1100n);
    expect(check().confirm).toEqual({ reason: 'reversal', cleared: 1, stale: 0 });
    expect(check({ ...jump, estimateMs: hour - 1 }).confirm?.reason).toBe('supported');
    history[4] = history[5] = tokenReserve(1100n);
    expect(check()).toEqual({ ...jump, confirm: { reason: 'supported', cleared: 2, stale: 0 } });
    history[7] = tokenReserve(1100n);
    expect(check().confirm).toEqual({ reason: 'reversal', cleared: 2, stale: 1 });
  });
  it('scales the stability boundary and requires the prior interval only for alternative entries', () => {
    expect(decide({ earlier: '800', minimum: '1005' }).confirm?.reason).toBe('stable');
    expect(decide({ minimum: '1005', elapsedMs: hour - 1 }).confirm?.reason).toBe('reversal');
    expect(decide({ alternative: true, earlier: '800' })).toMatchObject({
      admitted: false,
      confirm: { reason: 'unconfirmed' },
    });
    expect(decide({ alternative: true, minimum: '1006' }).confirm?.reason).toBe('unconfirmed');
    expect(decide({ alternative: true, minimum: '1005', earlier: '1005' }).confirm?.reason).toBe('stable');
  });
  it('sets fastHistory on an already admitted standard bid without assigning extra credit', () => {
    const fast = bidRisk(at, [receipt(300000)]);
    const order = { ...ordinary, held: 990n };
    const offer = confirmOpening(order, xs, ts, fast)!;
    expect(latencyOpening(order, xs, ts, fast)?.admitted).toBe(true);
    expect(offer.fastHistory).toBe(true);
    expect(offer.fastCredit).toBeUndefined();
    expect(confirmTiming(offer, xs, ts, costs)).toEqual({
      ...offer,
      confirm: { reason: 'fast', cleared: 0, stale: 0 },
    });
    expect(confirmOpening({ ...order, ordinary: false }, xs, ts, fast)?.fastHistory).toBeUndefined();
    expect(confirmOpening(order, xs, ts, bidRisk(at, [receipt(300001)]))?.fastHistory).toBeUndefined();
    expect(confirmTiming({ ...offer, failedSamples: 1 }, xs, ts, costs).confirm?.reason).not.toBe('fast');
    expect(confirmTiming({ ...offer, alternative: true }, xs, ts, costs).confirm?.reason).toBe('unconfirmed');
  });
  it('grants uncapped headroom only when a measured fast history rescues a fee veto', () => {
    const fast = bidRisk(at, [receipt(300000)]);
    const jump = { ...ordinary, held: 1020n };
    expect(latencyOpening(jump, xs, ts, fast)).toMatchObject({ admitted: false, surprise: '20', credit: '20' });
    const offer = confirmOpening(jump, xs, ts, fast)!;
    expect(offer).toMatchObject({
      admitted: true,
      minimum: '1020',
      input: '1000',
      credit: '20',
      fastCredit: '39',
      fastHistory: true,
    });
    expect(confirmTiming(offer, xs, ts, costs).confirm?.reason).toBe('fast');
    expect(confirmOpening({ ...jump, target: 1019n }, xs, ts, fast)?.admitted).toBe(false);
    for (const r of [
      cold,
      bidRisk(at, [receipt(300001)]),
      bidRisk(at, [receipt(0, 2, true)]),
      bidRisk(at, [{ ...receipt(1), knownAt: at }]),
    ]) {
      const veto = confirmOpening(jump, xs, ts, r)!;
      expect(veto.admitted).toBe(false);
      expect(veto.fastHistory).toBeUndefined();
      expect(veto.fastCredit).toBeUndefined();
    }
  });
  it('compares only the weighted observed lag with five minutes and excludes the one-hour prior', () => {
    const qualifies = (recent: number, older: number) =>
      confirmOpening(ordinary, xs, ts, bidRisk(at, [receipt(recent), receipt(older, 5)]))?.fastHistory;
    expect(qualifies(100000, 500000)).toBe(true);
    expect(qualifies(500000, 100000)).toBeUndefined();
    // A failure still blocks accelerated admission when its weight is too small to move the mean above five minutes.
    const mixed = bidRisk(at, [receipt(1), receipt(1, 3), receipt(1, 335, true)]);
    expect(mixed.failed).toBe(1);
    expect(mixed.risk * 12n).toBeLessThan(mixed.denominator - 336n * BigInt(hour) ** 2n);
    expect(confirmOpening(ordinary, xs, ts, mixed)?.fastHistory).toBeUndefined();
  });
  it('rejects a prior veto, different fees, malformed timing and price terms or incomplete books', () => {
    for (const patch of [
      { admitted: false },
      { fee: '2' },
      { estimateMs: 0 },
      { elapsedMs: hour + 1 },
      { input: '0' },
      { earlier: '0' },
      { prior: '0' },
      { minimum: '0' },
    ])
      expect(() => decide(patch)).toThrow();
    expect(() => confirmOpening(bid, xs.slice(1), ts, cold)).toThrow();
    expect(() => confirmOpening({ ...bid, delayBps: 10000n }, xs, ts, cold)).toThrow();
    expect(() => confirmTiming(base, xs, ts.slice(1), costs)).toThrow();
  });
});
