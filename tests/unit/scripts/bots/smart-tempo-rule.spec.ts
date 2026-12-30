/** Synthetic clocks and reserve series. No development grant or settlement data is loaded. */
import { describe, expect, it } from 'vitest';
import { openingArrival } from '../../../../scripts/bots/smart-arrival-rule';
import { openingDelay, priceTiming, tempoOpening, type TempoReceipt } from '../../../../scripts/bots/smart-tempo-rule';

const hour = 3_600_000;
const day = 24 * hour;
const at = 30 * day;
const neutral = { estimateMs: hour / 2, samples: 0 };

/** Make the timestamp of inclusion independent from when it became observable. */
function receipt(age: number, lag = 0, knownAt = at - 1): TempoReceipt {
  return { quotedAt: at - age - lag, includedAt: at - age, knownAt };
}

describe('opening delay from reconciled receipts', () => {
  it('excludes evidence first known at the quote instant and any later results', () => {
    expect(openingDelay(at)).toEqual(neutral);
    expect(openingDelay(at, [receipt(hour, 0, at), receipt(hour, hour, at + 1)])).toEqual(neutral);
    expect(openingDelay(at, [receipt(hour)])).toEqual({ estimateMs: 918_368, samples: 1 });
  });

  it('ignores invalid receipts and rejects an invalid decision time', () => {
    const valid = receipt(hour);
    const invalid = [
      { ...valid, quotedAt: -1 },
      { ...valid, quotedAt: valid.includedAt + 1 },
      { ...valid, includedAt: at },
      { ...valid, knownAt: -1 },
      { ...valid, knownAt: valid.includedAt - 1 },
    ];
    for (const value of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      for (const field of ['quotedAt', 'includedAt', 'knownAt']) invalid.push({ ...valid, [field]: value });
      expect(() => openingDelay(value)).toThrow();
    }
    expect(() => openingDelay(-1)).toThrow();
    expect(openingDelay(at, invalid)).toEqual(neutral);
    expect(openingDelay(at, [...invalid, valid])).toEqual(openingDelay(at, [valid]));
  });

  it('expires by inclusion age at fourteen days even if reconciliation is recent', () => {
    expect(openingDelay(at, [receipt(14 * day), receipt(14 * day + 1)])).toEqual(neutral);
    expect(openingDelay(at, [receipt(14 * day - 1)])).toEqual({ estimateMs: 1_687_500, samples: 1 });
  });

  it('keeps the slowest receipt per quote hour and the freshest on a tie, independent of order', () => {
    const slow = receipt(hour, hour);
    const fresher = receipt(hour / 2, hour);
    const fast = receipt(hour * 1.25);
    const duplicates = [slow, fast, fresher, fast, slow];
    const expected = { estimateMs: 2_690_722, samples: 1 };
    expect(openingDelay(at, duplicates)).toEqual(expected);
    expect(openingDelay(at, duplicates.reverse())).toEqual(expected);
    expect(openingDelay(at, [fast, slow])).toEqual({ estimateMs: 2_681_633, samples: 1 });
  });

  it('floors hyperbolic weights, caps lag at one hour and rounds the final delay up', () => {
    // The unrounded weight would return 910,299. Flooring it gives 84,444,964.
    expect(openingDelay(at, [receipt(2_000_298)])).toEqual({ estimateMs: 910_300, samples: 1 });
    // At one day and one hour the weights are respectively 1/2 and 24/25 of the prior mass.
    const weighted = [receipt(day), receipt(hour, 3 * hour)];
    expect(openingDelay(at, weighted)).toEqual({ estimateMs: 2_136_586, samples: 2 });
    expect(openingDelay(at, weighted)).toEqual(openingDelay(at, [receipt(day), receipt(hour, hour)]));
  });
});

const bid = {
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

/** Two profitable pairs separated by a day, followed by a fresh improvement of two fee units. */
function books() {
  const xs = Array<bigint>(503).fill(990n);
  xs[334] = xs[335] = xs[358] = xs[359] = 1428n;
  xs[500] = xs[501] = 1090n;
  return { xs, ts: Array<bigint>(503).fill(1000n) };
}

describe('reversal cost and price improvement credit', () => {
  const { xs, ts } = books();
  const offer = openingArrival(bid, xs, ts)!;
  it('admits exact equality and rejects an additional millisecond without changing signed terms', () => {
    expect(offer).toMatchObject({ surprise: '2', admitted: false });
    expect(priceTiming(offer, neutral)).toEqual({ ...offer, ...neutral, credit: '0', admitted: true });
    expect(priceTiming(offer, { estimateMs: hour / 2 + 1, samples: 1 }).admitted).toBe(false);
    expect(priceTiming(offer, { estimateMs: hour, samples: 1 }).admitted).toBe(false);
    expect(priceTiming(offer, { estimateMs: 0, samples: 1 }).admitted).toBe(true);
  });

  it('credits only the unelapsed fraction and caps the integer improvement by the surprise', () => {
    const improved = { ...offer, input: '100', minimum: '100', target: '97', surprise: '5' };
    expect(priceTiming(improved, neutral)).toMatchObject({ admitted: true, credit: '3' });
    expect(priceTiming(improved, { estimateMs: hour / 2 + 1, samples: 1 }).admitted).toBe(false);
    expect(priceTiming({ ...improved, target: '94' }, neutral).credit).toBe('5');
    expect(priceTiming({ ...improved, target: '101' }, neutral).credit).toBe('0');
    const large = 10n ** 30n;
    expect(priceTiming({ ...improved, input: String(large + 1n), surprise: String(large) }, neutral).credit).toBe(
      String((3n * large) / 100n)
    );
  });

  it('rejects invalid sample counts, delays and amounts', () => {
    for (const estimateMs of [-1, hour + 1, 0.5])
      expect(() => priceTiming(offer, { ...neutral, estimateMs })).toThrow();
    for (const samples of [-1, 1.5]) expect(() => priceTiming(offer, { ...neutral, samples })).toThrow();
    for (const field of ['fee', 'minimum', 'target', 'input'])
      expect(() => priceTiming({ ...offer, [field]: '0' }, neutral)).toThrow();
    expect(() => priceTiming({ ...offer, surprise: '-1' }, neutral)).toThrow();
  });
});

describe('opening eligibility with observed delays', () => {
  it('reconsiders the same quote only when a slow receipt is known', () => {
    const { xs, ts } = books();
    const original = tempoOpening(bid, xs, ts);
    expect(original).toMatchObject({ ...neutral, admitted: true, surprise: '2' });
    expect(tempoOpening(bid, xs, ts, [receipt(hour, hour, at)])).toEqual(original);
    expect(tempoOpening(bid, xs, ts, [receipt(hour, hour)])).toMatchObject({ admitted: false, samples: 1 });
  });

  it('preserves the original floor even for a steady bid with fast receipts and rejects missing sale support', () => {
    const { xs, ts } = books();
    xs[500] = xs[501] = 990n;
    const lower = { ...bid, floor: 11n, target: 12n };
    expect(openingArrival(lower, xs, ts)).toMatchObject({ route: 'steady', admitted: true });
    expect(tempoOpening(lower, xs, ts, [receipt(hour)])).toBeUndefined();
    expect(tempoOpening(bid, xs, ts, [receipt(hour)])).toMatchObject({ admitted: true, floor: '10' });
    expect(tempoOpening(bid, xs.fill(990n), ts, [receipt(hour)])).toBeUndefined();
  });
});
