/** Integer-only synthetic books. No market fixtures, account state or historical outcomes. */
import { describe, expect, it } from 'vitest';
import { compareExits, profitableReserve, selectMargin } from '../../../../scripts/bots/smart-margin-rule';

const rate = 10n ** 20n;
const costs = { buyFee: 2n, sellFee: 3n, buyRate: 0n, sellRate: 0n, slip: 0n };
const terms = { costs, limitBps: 500n };
const original = { q: 100n, held: 10n };
const smaller = { q: 90n, held: 9n };
const preserved = { q: 89n, held: 9n };
type Offer = NonNullable<Parameters<typeof selectMargin>[0]>;

/** A separately admitted opening with its original signed DAI minimum and hard limit. */
function opening({ q, held }: typeof original): Offer {
  const minimum = String(held);
  return {
    at: 503 * 3_600_000,
    action: 'opening',
    admitted: true,
    lagMs: 0,
    input: String(q),
    minimum,
    fee: '2',
    prior: minimum,
    target: minimum,
    floor: minimum,
    limit: '100',
    route: 'standard',
    alternative: false,
    span: 24,
    confirmed: 2,
    earlier: minimum,
    surprise: '0',
    elapsedMs: 3_600_000,
    estimateMs: 3_600_000,
    samples: 1,
    credit: '0',
    failedSamples: 1,
  };
}

/** Two isolated sale opportunities, the last of which settles on the final observed book. */
function books(span = 24, last = 4361n) {
  const xs = Array<bigint>(503).fill(2n);
  const ts = Array<bigint>(503).fill(381n);
  xs[501 - span] = xs[502 - span] = 4361n;
  xs[501] = xs[502] = last;
  return { xs, ts };
}

describe('minimum profitable XOR reserve', () => {
  it('finds the exact first profitable unit through both fee floors and the constant-product quotient', () => {
    for (const [q, held, t, sellRate, slip] of [
      [100n, 10n, 380n, 0n, 0n],
      [13n, 7n, 211n, rate / 5n, rate / 7n],
      [19n, 1n, 145n, rate - 1n, rate - 3n],
      [10n ** 24n + 3n, 10n ** 21n + 7n, 10n ** 26n + 11n, 6n * 10n ** 17n, 5n * 10n ** 17n],
    ]) {
      const required = profitableReserve({ q, held }, t, { ...costs, sellRate, slip });
      // Forward execution subtracts each individually rounded-up charge.
      const net = (x: bigint) => {
        const gross = (held * x) / (t + held);
        const afterFee = gross - (gross * sellRate + rate - 1n) / rate;
        return afterFee - (afterFee * slip + rate - 1n) / rate - q - costs.buyFee - costs.sellFee;
      };
      expect(net(required)).toBe(1n);
      expect(net(required - 1n)).toBeLessThanOrEqual(0n);
    }
    expect(profitableReserve(original, 380n, costs)).toBe(4134n);
  });

  it('rejects invalid principals, inventory, reserves, fee amounts and fractional rates', () => {
    for (const lot of [
      { ...original, q: 0n },
      { ...original, held: -1n },
    ])
      expect(() => profitableReserve(lot, 380n, costs)).toThrow();
    expect(() => profitableReserve(original, 0n, costs)).toThrow();
    for (const change of [
      { buyFee: 0n },
      { sellFee: -1n },
      { slip: -1n },
      { slip: rate },
      { sellRate: -1n },
      { sellRate: rate },
    ])
      expect(() => profitableReserve(original, 380n, { ...costs, ...change })).toThrow();
  });
});

describe('same-hour sale coverage', () => {
  it('detects a raised full-depth threshold and an actual half-depth loss from fixed fees', () => {
    const result = compareExits(original, smaller, [4241n, 4241n], [381n, 381n], terms);
    expect(result.full).toEqual({ pairs: 1, lost: 0, raised: 1, extraFeeSpan: 0 });
    expect(result.half).toEqual({ pairs: 1, lost: 1, raised: 1, extraFeeSpan: 0 });
    // The original receives exactly its basis at this smaller half-depth reserve.
    expect(compareExits(original, undefined, [4239n, 4241n], [381n, 381n], terms).half.pairs).toBe(0);
  });

  it('cannot replace a lost settlement with a different profitable hour even if totals match', () => {
    const xs = [4323n, 4322n, 4173n, 4172n];
    const ts = xs.map(() => 380n);
    // The first pair holds at 110 for the original but drops from 100 to 99 for the smaller lot.
    // At the last pair the reverse holds, with 107 dropping to 106 and 96 unchanged.
    expect(compareExits(preserved, undefined, xs, ts, terms).full.pairs).toBe(1);
    expect(compareExits(original, preserved, xs, ts, terms).full).toEqual({
      pairs: 1,
      lost: 1,
      raised: 0,
      extraFeeSpan: 0,
    });
  });

  it('applies impact at signing only and halves each odd reserve before pricing', () => {
    // At signing the half-depth impact is exactly 10/(190+10). The inclusion book exceeds it.
    const pair = (t: bigint, limitBps = 500n) =>
      compareExits(original, undefined, [4361n, 4361n], [t, 3n], { costs, limitBps });
    expect(pair(381n).half.pairs).toBe(1);
    expect(pair(379n).half.pairs).toBe(0);
    expect(pair(381n, 499n).half.pairs).toBe(0);
    expect(pair(379n).full.pairs).toBe(1);
  });

  it('rejects incomplete books, zero half reserves and invalid replacement sizes or impact limits', () => {
    const pair = [380n, 380n];
    for (const xs of [[2n], [2n, 1n], [2n, 3n, 4n]])
      expect(() => compareExits(original, smaller, xs, pair, terms)).toThrow();
    for (const lot of [original, { ...smaller, held: 0n }, { ...smaller, held: 11n }])
      expect(() => compareExits(original, lot, pair, pair, terms)).toThrow();
    for (const limitBps of [0n, 501n])
      expect(() => compareExits(original, smaller, pair, pair, { costs, limitBps })).toThrow();
  });
});

describe('margin-aware opening selection', () => {
  const first = opening(original);
  const reduced = opening(smaller);
  it('keeps separately qualified terms, prioritizing a lost pair over a higher break-even reserve', () => {
    const { xs, ts } = books();
    const result = selectMargin(first, reduced, xs, ts, terms, 90n);
    expect(result?.offer).toBe(first);
    expect(result?.margin).toMatchObject({
      original: '100',
      originalHeld: '10',
      reduced: '90',
      reducedHeld: '9',
      preferredCap: '90',
      reason: 'raised',
    });
    const edge = books(24, 4241n);
    expect(selectMargin(first, reduced, edge.xs, edge.ts, terms, 90n)?.margin?.reason).toBe('lost');
    const better = opening(preserved);
    const choice = selectMargin(first, better, xs, ts, terms, 90n);
    expect(choice?.offer).toBe(better);
    expect(choice?.margin?.reason).toBe('preserved');
  });

  it('restores an otherwise vetoed bid only with strict extra fee room at both depths a day apart', () => {
    const restore = (span: number, last: bigint) => {
      const { xs, ts } = books(span, last);
      return selectMargin(first, undefined, xs, ts, terms, 90n);
    };
    expect(restore(23, 4361n)).toBeUndefined();
    // 4359 halves to 2179 and yields 108, exactly principal plus one buy and two sale fees.
    expect(restore(24, 4359n)).toBeUndefined();
    const result = restore(24, 4360n);
    expect(result?.offer).toBe(first);
    expect(result?.margin).toMatchObject({
      reason: 'restored',
      evidence: { full: { pairs: 2, extraFeeSpan: 24 }, half: { pairs: 2, extraFeeSpan: 24 } },
    });
  });

  it('retains an eligible preference when there is no binding reduction and never invents a bid', () => {
    const { xs, ts } = books();
    expect(selectMargin(undefined, undefined, xs, ts, terms, 90n)).toBeUndefined();
    expect(selectMargin(undefined, reduced, xs, ts, terms, 90n)).toEqual({ offer: reduced });
    expect(selectMargin(first, first, xs, ts, terms, 100n)).toEqual({ offer: first });
    expect(selectMargin(first, undefined, xs, ts, terms, 100n)).toBeUndefined();
  });

  it('rejects different clocks, unapproved terms, mismatched fees, caps and truncated histories', () => {
    const { xs, ts } = books();
    for (const change of [{ at: first.at + 1 }, { fee: '3' }, { limit: '89' }, { admitted: false }, { input: '91' }])
      expect(() => selectMargin(first, { ...reduced, ...change }, xs, ts, terms, 90n)).toThrow();
    expect(() => selectMargin({ ...first, admitted: false }, reduced, xs, ts, terms, 90n)).toThrow();
    expect(() => selectMargin(first, reduced, xs.slice(1), ts, terms, 90n)).toThrow();
    expect(() => selectMargin(first, undefined, xs, ts, terms, -1n)).toThrow();
  });
});
