// @vitest-environment node
/** Independent synthetic checks for the opening loss budget, including disconnected feasible sizes. */
import { describe, expect, it, vi } from 'vitest';
import { lossLimitedOpening } from '../../../../scripts/bots/smart-opening-loss';
import { openingSize } from '../../../../scripts/bots/smart-opening-size';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof openingSize>[0];
const unit = 10n ** 18n;
const budget = { cash: 11n * unit, peak: 11n * unit + 1n, costBps: 220n, impactBps: 400n, limitBps: 400n };
const regime = { tailBps: 1000n, delayBps: 0n, trendBps: 0n };
const book = {
  x: 1000n * unit + 1n,
  t: 2500n * unit + 7n,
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
  reference: { price36: unit ** 2n, bufferPercent: 10n, budget, regime },
} satisfies Book;

/** Round every fractional debit up separately. */
function credit(value: bigint, fee: bigint, scale = 100n * unit) {
  return value - (value * fee + scale - 1n) / scale;
}

/** Value each grid lot directly. Compare the remaining equity with the exact fraction 4761/5000. */
function exhaustive(b: Book) {
  const cap = openingSize(b);
  const { budget, regime } = b.reference;
  if (!cap || !budget || !regime) return 0n;
  const { tailBps, delayBps } = regime;
  const steps = tailBps >= 1600n || budget.impactBps > budget.limitBps ? 160n : 25600n;
  const { buyRate, sellRate, slip, buyFee, sellFee } = b.costs;
  const x = credit(b.x / 2n, tailBps > delayBps ? tailBps : delayBps, 10000n);
  const t = b.t / 2n;
  let best = 0n;
  for (let i = steps / 2n; i <= steps; i++) {
    const q = (b.base * i) / steps;
    if (q > cap || q < 5n * (buyFee + sellFee)) continue;
    const paid = credit(q, buyRate);
    const full = (paid * b.t) / (b.x + paid);
    const signed = credit(full, slip);
    if (!signed) continue;
    const gross = 20n * full <= t + full ? (signed * x) / (t + signed) : 0n;
    const equity = budget.cash - q - buyFee - 2n * sellFee + credit(credit(gross, sellRate), slip);
    if (5000n * equity >= 4761n * budget.peak) best = q;
  }
  return best;
}

/** A peak of 2001 requires 1906 base units after the stress. */
function smallBook(room: bigint, impactBps = 400n) {
  return {
    ...book,
    x: 10000n,
    t: 1200n,
    base: 200n,
    preferred: 200n,
    costs: { ...book.costs, buyFee: 1n, sellFee: 1n },
    reference: { ...book.reference, budget: { ...budget, peak: 2001n, cash: 1906n + room, impactBps } },
  };
}

describe('Smart opening loss limit', () => {
  it('matches exhaustive search on 192 books with both grids and either source of adverse price movement', () => {
    for (const reserve of [40n, 50n, 65n, 1000n]) {
      for (const tailBps of [0n, 1000n, 1599n, 1600n]) {
        for (const delayBps of [0n, 975n, 2000n]) {
          for (const impactBps of [400n, 401n]) {
            for (const cash of [budget.cash, budget.cash - unit / 10n]) {
              const reference = {
                ...book.reference,
                budget: { ...budget, impactBps, cash },
                regime: { ...regime, tailBps, delayBps },
              };
              const b = { ...book, x: reserve * unit + 1n, reference };
              expect(lossLimitedOpening(b)).toBe(exhaustive(b));
            }
          }
        }
      }
    }
  });

  it('finds isolated valid sizes after a signed inventory jump on each grid', () => {
    for (const impact of [400n, 401n]) {
      // Losses at principal 102, 103 and 104 are 34, 27 and 28 respectively.
      expect(openingSize(smallBook(27n, impact))).toBeGreaterThan(111n);
      expect(lossLimitedOpening(smallBook(26n, impact))).toBe(0n);
      expect(lossLimitedOpening(smallBook(27n, impact))).toBe(103n);
      expect(lossLimitedOpening(smallBook(28n, impact))).toBe(111n);
    }
  });

  it('halves the XOR reserve before the adverse move and rounds each haircut independently', () => {
    const odd = { x: 5723n, t: 15001n, preferred: 100n };
    // 255 quoted DAI base units become 253 signed. The stressed output is 81.
    // Combining both reserve reductions into a single floor would credit 82.
    expect(openingSize({ ...smallBook(21n), ...odd })).toBe(100n);
    expect(lossLimitedOpening({ ...smallBook(21n), ...odd })).toBe(0n);
    expect(lossLimitedOpening({ ...smallBook(22n), ...odd })).toBe(100n);
  });

  it('retains the original veto for blocked sales, missing risk inputs, dust and insufficient fees', () => {
    for (const b of [
      { ...book, x: 20n * unit },
      { ...book, reference: { ...book.reference, budget: undefined } },
      { ...book, reference: { ...book.reference, regime: undefined } },
      { ...smallBook(50n), t: 99n },
      { ...book, available: 0n },
    ]) {
      expect(openingSize(b)).toBe(0n);
      expect(lossLimitedOpening(b)).toBe(0n);
    }
  });
});
