// @vitest-environment node
/** Check delayed repeat sizing against every eligible step in synthetic books. */
import { describe, expect, it, vi } from 'vitest';
import { cadenceRepeat, type CadenceState } from '../../../../scripts/bots/smart-cadence-rule';
import { opportunityRepeat } from '../../../../scripts/bots/smart-opportunity-rule';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof cadenceRepeat>[1];
const hour = 3_600_000;
const scale = 10n ** 20n;
const unit = 10n ** 18n;
const state: CadenceState = { close: unit ** 2n, lagMs: hour, samples: 13n, rises: 3n, falls: 1n, steady: true };
const book = {
  x: 1000n * unit,
  t: 1000n * unit,
  base: 2n * unit,
  preferred: (118n * unit) / 100n,
  available: 2n * unit,
  costs: {
    buyFee: unit / 10n - 17n,
    sellFee: unit / 10n + 17n,
    buyRate: 600000000000000000n,
    sellRate: 600000000000000018n,
    slip: unit / 2n,
  },
  reference: {
    price36: unit ** 2n,
    bufferPercent: 10n,
    budget: { cash: 11n * unit, peak: 11n * unit, costBps: 220n, impactBps: 30n, limitBps: 400n },
    regime: { tailBps: 1000n, delayBps: 150n, trendBps: 0n },
  },
} satisfies Book;

/** Round a nonnegative fractional debit to the next whole unit. */
function debit(n: bigint, d: bigint) {
  return n / d + (n % d ? 1n : 0n);
}

/** Reserve each direction independently from its empirical count and observed lag. */
function retries(s: CadenceState, b: Book) {
  const total = 2n * (s.samples + 1n) * BigInt(hour);
  const side = (count: bigint, fee: bigint) => {
    const weight = (2n * count + 1n) * BigInt(s.lagMs);
    return debit(fee * weight, total - weight);
  };
  return side(s.rises, b.costs.buyFee) + side(s.falls, b.costs.sellFee);
}

/**
 * Enumerate the grid and compare integer spare cash to the exact fractional shock.
 * At half liquidity, a single 5% sale has minimum token reserve 19H, hence
 * maximum gross K/(380H). Charge the integer fees forward on that gross payment.
 */
function exhaustive(s: CadenceState, b: Book) {
  const { budget, regime } = b.reference;
  if (!budget || !regime) return 0n;
  const { buyFee, sellFee, buyRate, sellRate, slip } = b.costs;
  const reserve = retries(s, b);
  const unspent = b.available - buyFee - sellFee;
  if (unspent < reserve || unspent < sellFee) return 0n;
  const cash = budget.cash - debit(109n * budget.peak, 125n) - buyFee - reserve;
  const k = (b.x / 2n) * (b.t / 2n);
  const steps = regime.tailBps < 1600n ? 25600n : 80n;
  let best = 0n;
  for (let j = steps / 2n; j <= steps; j++) {
    const q = (b.base * j) / steps;
    if (q > b.preferred || q < 5n * (buyFee + sellFee)) continue;
    if ((cash - q) * 36_000_000_000n < q * BigInt(s.lagMs) * regime.tailBps) continue;
    const input = q - debit(q * buyRate, scale);
    const held = (input * b.t) / (b.x + input);
    if (held <= debit(held * slip, scale)) continue;
    const gross = k / (380n * held);
    const net = gross - debit(gross * sellRate, scale);
    if (net - debit(net * slip, scale) >= q + buyFee + 2n * sellFee) best = q;
  }
  return best;
}

describe('Smart opportunity repeat sizing', () => {
  it('refuses missing risk inputs, impossible downside estimates and an exhausted cash reserve', () => {
    const { budget, regime } = book.reference;
    for (const reference of [
      { ...book.reference, budget: undefined },
      { ...book.reference, regime: undefined },
      { ...book.reference, regime: { ...regime, tailBps: -1n } },
      { ...book.reference, regime: { ...regime, tailBps: 10001n } },
      { ...book.reference, budget: { ...budget, cash: debit(109n * budget.peak, 125n) } },
    ]) {
      expect(opportunityRepeat(state, { ...book, reference })).toBe(0n);
    }
  });

  it('matches the exhaustive integer oracle across delay, tail, liquidity and grid changes', () => {
    let reduced = 0,
      refused = 0;
    for (const x of [40n * unit, 47n * unit + 1n, book.x]) {
      for (const lagMs of [300_001, hour / 2, hour - 1, hour]) {
        const s = { ...state, lagMs };
        let previous = book.preferred;
        for (const tailBps of [0n, 1n, 773n, 1599n, 1600n, 2500n, 4500n]) {
          const reference = { ...book.reference, regime: { ...book.reference.regime, tailBps } };
          const b = { ...book, x, t: book.t + 7n, base: book.base + 57n, reference };
          const q = opportunityRepeat(s, b);
          const original = cadenceRepeat(s, b);
          expect(q, `x=${x}, lag=${lagMs}, tail=${tailBps}`).toBe(exhaustive(s, b));
          expect(q).toBeLessThanOrEqual(previous);
          expect(q).toBeLessThanOrEqual(original);
          if (!tailBps) expect(q).toBe(original);
          if (q && q < original) reduced++;
          if (!q && original) refused++;
          previous = q;
        }
      }
    }
    expect(reduced).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('rounds the tail debit only once and respects one unit either side of the peak cash floor', () => {
    const s = { ...state, lagMs: hour / 3 + 17 };
    const base = book.base + 57n;
    const index = 13779n;
    const preferred = (base * index) / 25600n;
    const peak = book.reference.budget.peak + 1n;
    const shock = preferred * BigInt(s.lagMs) * book.reference.regime.tailBps;
    const denominator = BigInt(hour) * 10000n;
    expect(shock % denominator).not.toBe(0n);
    const threshold =
      debit(109n * peak, 125n) + preferred + book.costs.buyFee + retries(s, book) + debit(shock, denominator);
    const size = (cash: bigint) => {
      const budget = { ...book.reference.budget, cash, peak };
      return opportunityRepeat(s, { ...book, base, preferred, reference: { ...book.reference, budget } });
    };
    expect(size(threshold)).toBe(preferred);
    expect(size(threshold - 1n)).toBe((base * (index - 1n)) / 25600n);
  });

  it('keeps the tail provision out of the network fee budget and retains the five-times-fees minimum', () => {
    const { buyFee, sellFee } = book.costs;
    const preferred = 5n * (buyFee + sellFee);
    for (const s of [state, { ...state, rises: 6n, falls: 4n }]) {
      const extra = retries(s, book);
      const available = buyFee + sellFee + (extra > sellFee ? extra : sellFee);
      const b = { ...book, preferred, available };
      expect(opportunityRepeat(s, b)).toBe(preferred);
      expect(opportunityRepeat(s, { ...b, available: available - 1n })).toBe(0n);
      expect(
        opportunityRepeat(s, { ...b, costs: { ...b.costs, buyFee: buyFee + 1n }, available: book.available })
      ).toBe(0n);
    }
  });

  it('rejects a cash-limited repeat if the smaller quote leaves zero signed inventory', () => {
    const budget = { ...book.reference.budget, cash: 1400n, peak: 1400n };
    const b = {
      ...book,
      x: 10000n,
      t: 120n,
      base: 200n,
      preferred: 200n,
      costs: { ...book.costs, buyFee: 1n, sellFee: 1n },
      reference: { ...book.reference, budget },
    };
    expect(cadenceRepeat(state, b)).toBeGreaterThan(0n);
    expect(exhaustive(state, b)).toBe(0n);
    expect(opportunityRepeat(state, b)).toBe(0n);
    const higher = { ...budget, cash: 2500n, peak: 2500n };
    expect(opportunityRepeat(state, { ...b, reference: { ...b.reference, budget: higher } })).toBe(b.preferred);
  });
});
