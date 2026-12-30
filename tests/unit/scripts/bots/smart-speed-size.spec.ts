// @vitest-environment node
/** Synthetic repeat sizing checked independently on both v22 grids. */
import { describe, expect, it, vi } from 'vitest';
import type { CadenceState } from '../../../../scripts/bots/smart-cadence-rule';
import { speedRepeat } from '../../../../scripts/bots/smart-speed-size';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof speedRepeat>[1];
const hour = 3_600_000;
const unit = 10n ** 18n;
const rate = 100n * unit;
const state: CadenceState = { lagMs: hour, steady: true, close: unit ** 2n, samples: 13n, rises: 3n, falls: 1n };
const book = {
  x: 1000n * unit + 1n,
  t: 1000n * unit + 7n,
  base: 2n * unit + 57n,
  preferred: 2n * unit,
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
    budget: { cash: 11n * unit, peak: 11n * unit + 1n, costBps: 220n, impactBps: 30n, limitBps: 400n },
    regime: { tailBps: 1000n, delayBps: 150n, trendBps: 0n },
  },
} satisfies Book;

/** Independently round a nonnegative fractional debit against the trader. */
function debit(n: bigint, d: bigint) {
  return n / d + (n % d ? 1n : 0n);
}

/** Compute the required fee balance, including the larger of a retry and estimated adverse odds. */
function budgetFor(s: CadenceState, b: Book) {
  const needed = (count: bigint, fee: bigint) => {
    const weight = (2n * count + 1n) * BigInt(s.lagMs);
    return debit(fee * weight, (2n * s.samples + 2n) * BigInt(hour) - weight);
  };
  const { buyFee, sellFee } = b.costs;
  const reserve = needed(s.rises, buyFee) + needed(s.falls, sellFee);
  return buyFee + sellFee + (reserve > sellFee ? reserve : sellFee);
}

/** Enumerate all grid points. At the 5% sale boundary the gross recovery ceiling is K/(380 H). */
function exhaustive(s: CadenceState, b: Book, capital: bigint) {
  const { budget, regime } = b.reference;
  if (!budget || !regime || b.available < budgetFor(s, b)) return 0n;
  const { buyRate, sellRate, slip, buyFee, sellFee } = b.costs;
  const gain = budget.cash > capital ? budget.cash - capital : 0n;
  const x = b.x / 2n;
  const y = b.t / 2n;
  const reduced = x - debit(x * regime.tailBps, 10000n);
  const afterSale = (gross: bigint) => {
    const net = gross - debit(gross * sellRate, rate);
    return net - debit(net * slip, rate);
  };
  const steps = regime.tailBps < 1600n ? 25600n : 80n;
  let best = 0n;
  for (let j = steps / 2n; j <= steps; j++) {
    const q = (b.base * j) / steps;
    if (q > b.preferred || q < 5n * (buyFee + sellFee)) continue;
    if ((budget.cash - buyFee - q) * 125n < 109n * budget.peak) continue;
    const input = q - debit(q * buyRate, rate);
    const full = (input * b.t) / (b.x + input);
    const signed = full - debit(full * slip, rate);
    const cover = q + buyFee + 2n * sellFee;
    if (!signed || afterSale((x * y) / (380n * full)) < cover) continue;
    const proceeds = 19n * full > y ? 0n : afterSale((signed * reduced) / (signed + y));
    if (debit((cover - proceeds) * BigInt(s.lagMs), BigInt(hour)) <= gain) best = q;
  }
  return best;
}

describe('Smart speed repeat sizing', () => {
  it('matches every feasible step across odd reserves, grid changes, lags and settled gains', () => {
    const { cash } = book.reference.budget;
    for (const x of [30n * unit, 44n * unit + 1n, 50n * unit + 1n, book.x]) {
      for (const tailBps of [0n, 1599n, 1600n, 10000n]) {
        const reference = { ...book.reference, regime: { ...book.reference.regime, tailBps } };
        const b = { ...book, x, reference };
        for (const lagMs of [1, hour / 2, hour]) {
          const s = { ...state, lagMs };
          for (const gain of [1n, unit / 5n, (2n * unit) / 5n, unit]) {
            const capital = cash - gain;
            expect(speedRepeat(s, b, capital), `x=${x}, tail=${tailBps}, lag=${lagMs}, gain=${gain}`).toBe(
              exhaustive(s, b, capital)
            );
          }
        }
      }
    }
  });

  it('finds isolated feasible sizes when signed DAI jumps by a base unit', () => {
    const costs = { ...book.costs, buyFee: 1n, sellFee: 1n };
    const b = { ...book, x: 10000n, t: 1200n, base: 200n, preferred: 200n, costs };
    const cash = book.reference.budget.cash;
    // At principal 102, 103 and 104 the losses are respectively 34, 27 and 28.
    expect(speedRepeat(state, b, cash - 26n)).toBe(0n);
    expect(speedRepeat(state, b, cash - 27n)).toBe(103n);
    expect(speedRepeat(state, b, cash - 28n)).toBe(111n);
    expect(speedRepeat({ ...state, lagMs: hour / 2 }, b, cash - 13n)).toBe(0n);
    expect(speedRepeat({ ...state, lagMs: hour / 2 }, b, cash - 14n)).toBe(111n);
    expect(speedRepeat(state, { ...b, t: 50n }, 1n)).toBe(0n);
  });

  it('keeps liquidity, economic minimum and hard fee constraints even with abundant gains', () => {
    const b = { ...book, base: unit * 2n, preferred: unit };
    for (const s of [state, { ...state, rises: 10n }]) {
      const available = budgetFor(s, b);
      expect(speedRepeat(s, { ...b, available }, unit)).toBe(unit);
      expect(speedRepeat(s, { ...b, available: available - 1n }, unit)).toBe(0n);
    }
    const costs = { ...b.costs, sellFee: b.costs.sellFee + 1n };
    expect(speedRepeat(state, { ...b, costs }, unit)).toBe(0n);
    expect(speedRepeat(state, { ...b, x: 30n * unit }, unit)).toBe(0n);
  });

  it('rejects invalid inputs and repeats without realized gains', () => {
    const { cash } = book.reference.budget;
    for (const capital of [-1n, 0n, cash, cash + 1n]) expect(speedRepeat(state, book, capital)).toBe(0n);
    for (const lagMs of [0, -1, 0.5, hour + 1]) expect(speedRepeat({ ...state, lagMs }, book, unit)).toBe(0n);
    for (const x of [0n, -1n]) expect(speedRepeat(state, { ...book, x }, unit)).toBe(0n);
  });
});
