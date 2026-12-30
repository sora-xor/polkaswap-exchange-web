// @vitest-environment node
/** Synthetic repeat orders with independently rounded debits and realized gain credit. */
import { describe, expect, it, vi } from 'vitest';
import type { CadenceState } from '../../../../scripts/bots/smart-cadence-rule';
import { continuationRepeat } from '../../../../scripts/bots/smart-continuation-size';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof continuationRepeat>[1];
const hour = 3_600_000;
const unit = 10n ** 18n;
const rate = 100n * unit;
const state: CadenceState = { lagMs: hour / 2, steady: true, close: unit ** 2n, samples: 13n, rises: 3n, falls: 1n };
const book = {
  x: 1000n * unit,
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

/** Charge every fractional debit as a whole base unit. */
function debit(n: bigint, d: bigint) {
  return n / d + (n % d ? 1n : 0n);
}

/** Round each directional retry provision before adding them. */
function retries(s: CadenceState, b: Book) {
  const side = (count: bigint, fee: bigint) => {
    const weight = (2n * count + 1n) * BigInt(s.lagMs);
    return debit(weight * fee, (2n * s.samples + 2n) * BigInt(hour) - weight);
  };
  return side(s.rises, b.costs.buyFee) + side(s.falls, b.costs.sellFee);
}

/**
 * Check every grid point against the uncredited cash floor, then the provision.
 * A 5% sale at half depth maximizes gross at reserve 19H. Charge fees forward
 * on K/(380H) using the full quote H, while requiring positive signed output.
 */
function exhaustive(s: CadenceState, b: Book, capital: bigint) {
  const { budget, regime } = b.reference;
  if (!budget || !regime || capital <= 0n) return 0n;
  const { buyFee, sellFee, buyRate, sellRate, slip } = b.costs;
  const reserve = retries(s, b);
  const available = b.available - buyFee - sellFee;
  if (available < sellFee || available < reserve) return 0n;
  const gain = budget.cash > capital ? budget.cash - capital : 0n;
  const credit = gain - debit(gain * BigInt(s.lagMs), BigInt(hour));
  const k = (b.x / 2n) * (b.t / 2n);
  const steps = regime.tailBps < 1600n ? 25600n : 80n;
  let best = 0n;
  for (let j = steps / 2n; j <= steps; j++) {
    const q = (b.base * j) / steps;
    if (q > b.preferred || q < 5n * (buyFee + sellFee)) continue;
    const spare = budget.cash - buyFee - q - debit(109n * budget.peak, 125n);
    if (spare < 0n || (spare + credit - reserve) * 36_000_000_000n < q * BigInt(s.lagMs) * regime.tailBps) continue;
    const input = q - debit(q * buyRate, rate);
    const held = (input * b.t) / (b.x + input);
    if (held <= debit(held * slip, rate)) continue;
    const gross = k / (380n * held);
    const net = gross - debit(gross * sellRate, rate);
    if (net - debit(net * slip, rate) >= q + buyFee + 2n * sellFee) best = q;
  }
  return best;
}

describe('Smart continuation repeat sizing', () => {
  it('matches all eligible grid points across liquidity, lag, downside and gain changes', () => {
    const { cash } = book.reference.budget;
    for (const x of [40n * unit, 47n * unit + 1n, book.x]) {
      for (const tailBps of [0n, 1599n, 1600n, 4500n]) {
        const reference = { ...book.reference, regime: { ...book.reference.regime, tailBps } };
        const b = { ...book, x, reference };
        for (const lagMs of [1, hour / 2, hour - 1, hour]) {
          const s = { ...state, lagMs };
          let last = 0n;
          for (const gain of [-unit, 0n, unit / 10n + 1n, unit]) {
            const q = continuationRepeat(s, b, cash - gain);
            expect(q, `x=${x}, lag=${lagMs}, tail=${tailBps}, gain=${gain}`).toBe(exhaustive(s, b, cash - gain));
            expect(q).toBeGreaterThanOrEqual(last);
            if (gain === 0n || (lagMs === hour && gain > 0n)) expect(q).toBe(last);
            last = q;
          }
        }
      }
    }
  });

  it('floors half-lag gain credit and never uses surplus gain to spend the protected cash', () => {
    const { cash, peak } = book.reference.budget;
    const step = (j: bigint) => (j * book.base) / 25600n;
    const preferred = step(16500n);
    const room = cash - debit(109n * peak, 125n) - book.costs.buyFee;
    const needed = preferred + retries(state, book) + debit(preferred, 20n) - room;
    expect(needed).toBeGreaterThan(0n);
    const capital = cash - 2n * needed;
    expect(continuationRepeat(state, { ...book, preferred }, capital)).toBe(preferred);
    expect(continuationRepeat(state, { ...book, preferred }, capital + 1n)).toBe(step(16499n));
    const full = continuationRepeat(state, book, unit);
    expect(full).toBeLessThanOrEqual(room);
    expect(full).toBeGreaterThan(room - book.base / 25600n - 1n);
  });

  it('keeps both the actual retry budget and five-times-fees minimum independent of gains', () => {
    const { buyFee, sellFee } = book.costs;
    const preferred = 5n * (buyFee + sellFee);
    for (const s of [state, { ...state, lagMs: 3_240_000, rises: 8n, falls: 4n }]) {
      const extra = retries(s, book);
      const available = buyFee + sellFee + (extra > sellFee ? extra : sellFee);
      const b = { ...book, base: 2n * unit, preferred, available };
      expect(continuationRepeat(s, b, unit)).toBe(preferred);
      expect(continuationRepeat(s, { ...b, available: available - 1n }, unit)).toBe(0n);
      const costs = { ...book.costs, buyFee: buyFee + 1n };
      expect(continuationRepeat(s, { ...b, costs, available: book.available }, unit)).toBe(0n);
    }
  });

  it('rejects zero signed inventory after resizing and nonpositive starting capital', () => {
    for (const capital of [0n, -1n]) expect(continuationRepeat(state, book, capital)).toBe(0n);
    const b = { ...book, x: 10000n, t: 120n, base: 200n, preferred: 200n };
    const costs = { ...b.costs, buyFee: 1n, sellFee: 1n };
    const size = (cash: bigint) => {
      const budget = { ...book.reference.budget, cash, peak: cash };
      return continuationRepeat(state, { ...b, costs, reference: { ...book.reference, budget } }, 1n);
    };
    expect(size(1250n)).toBe(0n);
    expect(size(2500n)).toBe(200n);
  });
});
