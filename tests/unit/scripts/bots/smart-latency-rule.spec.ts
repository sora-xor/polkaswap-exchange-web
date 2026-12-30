// @vitest-environment node
/** Synthetic observations and constant-product books, isolated from historical replays. */
import { describe, expect, it } from 'vitest';
import type { BidObservation } from '@/features/bot-trading/latency/observation';
import { openingArrival } from '../../../../scripts/bots/smart-arrival-rule';
import { bidRisk, latencyOpening, riskCap } from '../../../../scripts/bots/smart-latency-rule';

const hour = 3_600_000;
const windowMs = 336 * hour;
const at = 500 * hour;
const prior = BigInt(windowMs) * BigInt(hour);

/** Set inclusion age, elapsed chain time and reporting time independently. */
function bid(age: number, lag = 0, failed = false, knownAt = at - 1): BidObservation {
  return { headAt: at - age - lag, includedAt: at - age, knownAt, failed };
}

describe('latency risk from known purchases and paid failures', () => {
  it('waits for the report and never inspects a future outcome', () => {
    const cold = { samples: 0, failed: 0, estimateMs: hour, risk: 0n, denominator: prior };
    const pending = {
      ...bid(hour, 0, true, at),
      get failed(): boolean {
        throw new Error('Hidden outcome');
      },
    };
    expect(bidRisk(at)).toEqual(cold);
    expect(bidRisk(at, [pending, bid(hour, 0, true, at + 1)])).toEqual(cold);
    expect(bidRisk(at, [bid(hour, 0, true, at - 1)])).toMatchObject({ samples: 1, failed: 1, estimateMs: hour });
  });

  it('rejects invalid clocks and ignores malformed, inverted or untyped observations', () => {
    const good = bid(hour);
    const invalid: BidObservation[] = [
      { ...good, headAt: 0 },
      { ...good, headAt: good.includedAt + 1 },
      { ...good, knownAt: good.includedAt - 1 },
      { ...good, failed: 'false' as unknown as boolean },
    ];
    for (const value of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => bidRisk(value)).toThrow();
      for (const field of ['headAt', 'includedAt', 'knownAt']) invalid.push({ ...good, [field]: value });
    }
    expect(bidRisk(at, invalid)).toEqual(bidRisk(at));
    expect(bidRisk(at, [...invalid, good])).toEqual(bidRisk(at, [good]));
  });

  it('expires at fourteen days from inclusion regardless of a late report', () => {
    expect(bidRisk(at, [bid(windowMs), bid(windowMs + 1, 0, true)])).toEqual(bidRisk(at));
    expect(bidRisk(at, [bid(windowMs - 1, hour, true)])).toEqual({
      samples: 1,
      failed: 1,
      estimateMs: hour,
      risk: BigInt(hour),
      denominator: prior + BigInt(hour),
    });
    expect(bidRisk(at, [bid(hour, hour / 4, false, at - hour)])).toEqual(bidRisk(at, [bid(hour, hour / 4)]));
  });

  it('counts the adverse receipt once per head hour, with a failure taking precedence over a slower fill', () => {
    const slow = bid(hour * 1.5, hour / 2);
    const fresher = bid(hour * 1.25, hour / 2);
    const quick = bid(hour * 1.2);
    const failed = bid(hour * 1.25, 0, true);
    const sameHour = [slow, fresher, quick, slow];
    for (const history of [sameHour, [...sameHour].reverse()]) {
      expect(bidRisk(at, history)).toEqual(bidRisk(at, [fresher]));
      expect(bidRisk(at, [failed, ...history])).toEqual(bidRisk(at, [failed]));
      expect(bidRisk(at, [...history, failed, failed])).toEqual(bidRisk(at, [failed]));
    }
    expect(bidRisk(at, [failed, bid(hour)])).toMatchObject({ samples: 2, failed: 1 });
  });

  it('keeps the freshest full exposure when two failures or two capped inclusions share a head hour', () => {
    for (const [older, newer] of [
      [bid(hour * 1.5, hour / 2, true), bid(hour * 1.25, 0, true)],
      [bid(hour * 1.5, hour * 1.5), bid(hour * 1.25, hour)],
    ]) {
      const expected = bidRisk(at, [newer]);
      expect(bidRisk(at, [older, newer])).toEqual(expected);
      expect(bidRisk(at, [newer, older])).toEqual(expected);
    }
  });

  it('treats an instant paid failure as full stress while preserving the measured interval', () => {
    const failed = Object.freeze(bid(168 * hour, 0, true));
    const weighted = bidRisk(at, [failed]);
    expect(weighted).toEqual({
      samples: 1,
      failed: 1,
      estimateMs: hour,
      risk: prior / 2n,
      denominator: prior + prior / 2n,
    });
    expect(failed.includedAt - failed.headAt).toBe(0);
    expect(bidRisk(at, [bid(168 * hour, 2 * hour)])).toEqual({ ...weighted, failed: 0 });
    expect(bidRisk(at, [bid(168 * hour)])).toEqual({ ...weighted, failed: 0, risk: 0n, estimateMs: 2_400_000 });
    expect(bidRisk(at, [bid(168 * hour, hour / 2)])).toEqual({
      ...weighted,
      failed: 0,
      risk: prior / 4n,
      estimateMs: 3_000_000,
    });
  });
});

describe('integer order sizing', () => {
  const oneThird = bidRisk(at, [bid(168 * hour, 0, true)]);
  it('leaves the original cap intact with no measured risk or no discretionary principal', () => {
    for (const clock of [bidRisk(at), bidRisk(at, [bid(hour)])])
      expect(riskCap(500n, 200n, 10n, 10n, clock)).toBe(500n);
    expect(riskCap(500n, 100n, 10n, 10n, oneThird)).toBe(500n);
    expect(riskCap(99n, 500n, 10n, 10n, oneThird)).toBe(99n);
    expect(riskCap(0n, 500n, 10n, 10n, oneThird)).toBe(0n);
    expect(riskCap(500n, 101n, 10n, 10n, oneThird)).toBe(100n);
  });
  it('uses the smaller limit and rounds upward by one base unit only when needed', () => {
    const scale = 10n ** 28n;
    for (const [cap, amount] of [
      [100n * scale, 200n * scale],
      [200n * scale, 100n * scale],
    ]) {
      expect(riskCap(cap, amount, 3n * scale, 4n * scale, oneThird)).toBe(99n * scale);
      expect(riskCap(cap, amount, 3n * scale + 1n, 4n * scale, oneThird)).toBe(99n * scale - 1n);
    }
    expect(riskCap(100n, 100n, 1n, 1n, bidRisk(at, [bid(windowMs - 1, 1)]))).toBe(99n);
  });
  it('rejects invalid limits, fees and impossible risk fractions', () => {
    for (const [cap, amount, buy, sell] of [
      [-1n, 1n, 1n, 1n],
      [1n, 0n, 1n, 1n],
      [1n, 1n, 0n, 1n],
      [1n, 1n, 1n, -1n],
    ])
      expect(() => riskCap(cap, amount, buy, sell, oneThird)).toThrow();
    for (const risk of [-1n, oneThird.denominator, oneThird.denominator + 1n])
      expect(() => riskCap(20n, 20n, 1n, 1n, { ...oneThird, risk })).toThrow();
  });
});

const offer = {
  at,
  close: at,
  q: 10n,
  cap: 10n,
  held: 10n,
  target: 10n,
  floor: 10n,
  costs: { buyRate: 0n, sellRate: 0n, slip: 0n, buyFee: 1n, sellFee: 1n },
  delayBps: 0n,
  limitBps: 500n,
  ordinary: true,
};

/** Provide two prior profitable exits a day apart and a current surprise worth two bid fees. */
function books() {
  const xs = Array<bigint>(503).fill(990n);
  xs[334] = xs[335] = xs[358] = xs[359] = 1428n;
  xs[500] = xs[501] = 1090n;
  return { xs, ts: Array<bigint>(503).fill(1000n) };
}

describe('opening terms after applying measured risk', () => {
  it('admits the exact timing boundary and rejects one less millisecond of favorable evidence or a paid failure', () => {
    const { xs, ts } = books();
    const check = (...history: BidObservation[]) => latencyOpening(offer, xs, ts, bidRisk(at, history));
    const first = bid(167 * hour);
    const second = bid(169 * hour);
    const original = openingArrival(offer, xs, ts)!;
    expect(original).toMatchObject({ admitted: false, surprise: '2' });
    expect(check()).toEqual({ ...original, estimateMs: hour, samples: 0, failedSamples: 0, credit: '0' });
    expect(check(first, second)).toEqual({
      ...original,
      admitted: true,
      estimateMs: hour / 2,
      samples: 2,
      failedSamples: 0,
      credit: '0',
    });
    expect(check(first, bid(169 * hour + 1))).toMatchObject({ admitted: false, estimateMs: hour / 2 + 1 });
    expect(check(first, { ...second, failed: true })).toMatchObject({ admitted: false, samples: 2, failedSamples: 1 });
  });
  it('protects the recovery floor and still requires historical sale support', () => {
    const { xs, ts } = books();
    const fast = bidRisk(at, [bid(hour), bid(2 * hour)]);
    xs[500] = xs[501] = 990n;
    const below = { ...offer, floor: 11n, target: 12n };
    expect(openingArrival(below, xs, ts)).toMatchObject({ route: 'steady', admitted: true });
    expect(latencyOpening(below, xs, ts, fast)).toBeUndefined();
    expect(latencyOpening(offer, xs, ts, fast)).toMatchObject({
      admitted: true,
      minimum: '10',
      floor: '10',
      input: '10',
    });
    expect(latencyOpening(offer, xs.fill(990n), ts, fast)).toBeUndefined();
  });
});
