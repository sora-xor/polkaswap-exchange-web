// @vitest-environment node
/** Synthetic forward-sale oracle for the timing experiment's repeat sizing rule. */
import { describe, expect, it, vi } from 'vitest';
import { cadenceRepeat, type CadenceState } from '../../../../scripts/bots/smart-cadence-rule';

// Only the pure capacity helpers are needed. Keep historical inputs out of this suite.
vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof cadenceRepeat>[1];
const unit = 10n ** 18n;
const scale = 100n * unit;
const hour = 3_600_000;
const state: CadenceState = { lagMs: hour, steady: true, close: unit ** 2n, samples: 13n, rises: 3n, falls: 1n };
const book = {
  x: 1000n * unit,
  t: 1000n * unit,
  preferred: (118n * unit) / 100n,
  base: 2n * unit,
  available: 2n * unit,
  reference: {
    price36: unit ** 2n,
    bufferPercent: 10n,
    regime: { delayBps: 100n, tailBps: 500n, trendBps: 0n },
    budget: { cash: 10n * unit, peak: 10n * unit, costBps: 220n, limitBps: 400n, impactBps: 30n },
  },
  costs: {
    buyFee: unit / 10n,
    sellFee: unit / 10n,
    buyRate: (6n * unit) / 10n,
    sellRate: (6n * unit) / 10n + 18n,
    slip: unit / 2n,
  },
} satisfies Book;

/** Pay for the adverse share relative to the remaining observations, rounding each side up. */
function provision(s: CadenceState, b: Book) {
  const charge = (adverse: bigint, fee: bigint) => {
    const weight = BigInt(s.lagMs) * (2n * adverse + 1n);
    const other = 2n * (s.samples + 1n) * BigInt(hour) - weight;
    return (weight * fee) / other + ((weight * fee) % other === 0n ? 0n : 1n);
  };
  return charge(s.rises, b.costs.buyFee) + charge(s.falls, b.costs.sellFee);
}

/** Charge the upward-rounded debit independently at each step of the swap. */
function credit(amount: bigint, rate: bigint) {
  return amount - (amount * rate + scale - 1n) / scale;
}

/**
 * At exactly 5% impact the token reserve is 19 times the full quoted inventory.
 * This maximizes gross output at fixed K. Apply the actual integer charges in
 * forward order and debit both network fees plus a failed sale.
 */
function netAfterSale(b: Book, q: bigint, depthDivisor = 2n) {
  const { x, t, costs } = b;
  const input = credit(q, costs.buyRate);
  const held = (input * t) / (x + input);
  if (!credit(held, costs.slip)) return -q;
  const reserve = 19n * held;
  const k = (x / depthDivisor) * (t / depthDivisor);
  const gross = (k * held) / (reserve * (reserve + held));
  return credit(credit(gross, costs.sellRate), costs.slip) - q - costs.buyFee - 2n * costs.sellFee;
}

/** Enumerate every step without using the production search, fee inversion or liquidity bound. */
function exhaustive(s: CadenceState, b: Book) {
  const { budget, regime } = b.reference;
  if (!budget || !regime) return 0n;
  const { buyFee, sellFee } = b.costs;
  const extra = provision(s, b);
  const left = b.available - buyFee - sellFee;
  if (left < sellFee || left < extra) return 0n;
  const steps = regime.tailBps >= 1600n ? 80n : 25600n;
  let best = 0n;
  for (let j = steps / 2n; j <= steps; j++) {
    const q = (b.base * j) / steps;
    if (q > b.preferred || q < 5n * (buyFee + sellFee)) continue;
    if (10000n * (budget.cash - q - buyFee - extra) < 8720n * budget.peak) continue;
    if (netAfterSale(b, q) >= 0n) best = q;
  }
  return best;
}

/** Compare every selected order, including rejections, with the independent forward simulation. */
function checked(s: CadenceState, b: Book) {
  const q = cadenceRepeat(s, b);
  expect(q).toBe(exhaustive(s, b));
  return q;
}

describe('Smart cadence repeat sizing', () => {
  it('reduces principal as observed lag and retry odds rise, without increasing a smaller proposal', () => {
    const amounts = [hour / 4, hour / 2, (3 * hour) / 4, hour].map((lagMs) => checked({ ...state, lagMs }, book));
    for (let i = 1; i < amounts.length; i++) expect(amounts[i]).toBeLessThan(amounts[i - 1]);
    expect(checked({ ...state, rises: 6n, falls: 4n }, book)).toBeLessThan(amounts[3]);
    const preferred = (105n * unit) / 100n;
    expect(checked(state, { ...book, preferred })).toBe(preferred);
    expect(checked(state, { ...book, preferred: preferred - 1n })).toBe(preferred - book.base / 25600n);
  });

  it('reserves at least one sale retry and rounds asymmetric fee provisions up separately', () => {
    const costs = { ...book.costs, buyFee: book.costs.buyFee - 17n, sellFee: book.costs.sellFee + 17n };
    const b = { ...book, costs };
    for (const [s, exceedsSaleFee] of [
      [state, false],
      [{ ...state, rises: 6n, falls: 4n }, true],
    ] as const) {
      const extra = provision(s, b);
      expect(extra > costs.sellFee).toBe(exceedsSaleFee);
      const available = costs.buyFee + costs.sellFee + (extra > costs.sellFee ? extra : costs.sellFee);
      expect(checked(s, { ...b, available })).toBeGreaterThan(0n);
      expect(checked(s, { ...b, available: available - 1n })).toBe(0n);
    }
  });

  it('keeps 87.2% of the peak after the purchase debit and both retry provisions', () => {
    const preferred = (105n * unit) / 100n;
    const { budget } = book.reference;
    const threshold = (872n * budget.peak) / 1000n + preferred + book.costs.buyFee + provision(state, book);
    const size = (cash: bigint) =>
      checked(state, { ...book, preferred, reference: { ...book.reference, budget: { ...budget, cash } } });
    expect(size(threshold)).toBe(preferred);
    expect(size(threshold - 1n)).toBe(preferred - book.base / 25600n);
  });

  it('switches from the fine grid to whole legacy steps at exactly 1600 basis points', () => {
    const size = (tailBps: bigint) =>
      checked(state, { ...book, reference: { ...book.reference, regime: { ...book.reference.regime, tailBps } } });
    const fine = size(1599n);
    const severe = size(1600n);
    expect(severe).toBeGreaterThan(0n);
    expect(severe).toBeLessThan(fine);
    expect(severe).toBe((fine / (book.base / 80n)) * (book.base / 80n));
  });

  it('rejects a full-depth opportunity at half depth and tightens on intermediate books', () => {
    const shallow = { ...book, x: 40n * unit };
    expect(netAfterSale(shallow, unit, 1n)).toBeGreaterThan(0n);
    expect(checked(state, shallow)).toBe(0n);
    const limited = checked(state, { ...book, x: 47n * unit + 1n, t: 997n * unit + 3n });
    expect(limited).toBeGreaterThan(unit);
    expect(limited).toBeLessThan(checked(state, book));
  });

  it('allows exact break-even at the impact and fixed-fee limits and rejects a one-unit deficit', () => {
    const b = {
      ...book,
      base: 100n,
      preferred: 50n,
      x: 1900n,
      t: 52n,
      costs: { buyFee: 5n, sellFee: 5n, buyRate: 0n, sellRate: 0n, slip: 0n },
    };
    expect(netAfterSale(b, 50n)).toBe(0n);
    expect(checked(state, b)).toBe(50n);
    expect(checked(state, { ...b, x: 1899n })).toBe(0n);
    expect(checked(state, { ...b, x: 4000n, t: 500n, costs: { ...b.costs, sellFee: 6n } })).toBe(0n);
  });

  it('searches past a zero-output midpoint but requires positive signed inventory after resizing', () => {
    const budget = { ...book.reference.budget, cash: 2500n, peak: 2500n };
    const b = {
      ...book,
      x: 10000n,
      t: 120n,
      base: 200n,
      preferred: 200n,
      reference: { ...book.reference, budget },
      costs: { ...book.costs, buyFee: 1n, sellFee: 1n },
    };
    expect(checked(state, { ...b, t: 60n, costs: { ...b.costs, slip: 0n } })).toBe(200n);
    expect(checked(state, b)).toBe(200n);
    const tight = { ...budget, cash: 1000n, peak: 1000n };
    expect(checked(state, { ...b, reference: { ...b.reference, budget: tight } })).toBe(0n);
  });

  it('refuses missing risk inputs and inconsistent peak cash', () => {
    const { budget } = book.reference;
    for (const reference of [
      { ...book.reference, budget: undefined },
      { ...book.reference, regime: undefined },
      { ...book.reference, budget: { ...budget, peak: 0n } },
      { ...book.reference, budget: { ...budget, peak: budget.cash - 1n } },
    ]) {
      expect(cadenceRepeat(state, { ...book, reference })).toBe(0n);
    }
  });
});
