// @vitest-environment node
/** Synthetic checks for the first buy. Value the attainable sale directly, independently of the sizing rule. */
import { describe, expect, it, vi } from 'vitest';
import { openingSize } from '../../../../scripts/bots/smart-opening-size';

vi.mock('../../../../scripts/bots/super-smart-compare', () => ({}));
vi.mock('../../../../scripts/bots/smart-validation-replay', () => ({}));

type Book = Parameters<typeof openingSize>[0];
const unit = 10n ** 18n;
const rate = 100n * unit;
const budget = { cash: 11n * unit, peak: 11n * unit + 1n, costBps: 220n, impactBps: 400n, limitBps: 400n };
const regime = { tailBps: 0n, delayBps: 0n, trendBps: 0n };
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

/** Round a nonnegative integer square root up without converting reserves to Number. */
function ceilingRoot(n: bigint) {
  let x = n;
  while (x > 0n) {
    const next = (x + n / x) / 2n;
    if (next >= x) break;
    x = next;
  }
  return x * x === n ? x : x + 1n;
}

/** Charge fees as rounded-up debits, then compare the realized proceeds with break-even. */
function credit(value: bigint, fee: bigint) {
  return value - (value * fee + rate - 1n) / rate;
}

/** Enumerate the grid using the forward gross-output bound at the 5% impact limit. */
function exhaustive(b: Book) {
  const { budget, regime } = b.reference;
  const { buyRate, sellRate, slip, buyFee, sellFee } = b.costs;
  if (!budget || !regime || b.available < buyFee + 4n * sellFee) return 0n;
  const { delayBps, tailBps } = regime;
  const s = 10000n - (delayBps > tailBps ? delayBps : tailBps);
  const k = (b.x / 2n) * (b.t / 2n);
  // Rationalize K*s / (3610000 + 1900*sqrt(s)). Rounding the subtracted radical
  // up is exact for the final downward rounding of the quotient by integer H.
  const a = 3610000n,
    c = 1900n;
  const upper = (k * s * a - ceilingRoot((k * s * c) ** 2n * s)) / (a * a - c * c * s);
  const steps = tailBps >= 1600n || budget.impactBps > budget.limitBps ? 160n : 25600n;
  let best = 0n;
  for (let j = steps / 2n; j <= steps; j++) {
    const q = (b.base * j) / steps;
    if (q > b.preferred || q < 5n * (buyFee + sellFee)) continue;
    if (125n * (budget.cash - q - buyFee) < 109n * budget.peak) continue;
    const paid = credit(q, buyRate);
    const quote = (paid * b.t) / (b.x + paid);
    if (!credit(quote, slip)) continue;
    const held = (paid * b.t * 10000n) / ((b.x + paid) * (10000n - delayBps));
    const proceeds = credit(credit(upper / held, sellRate), slip);
    if (proceeds > q + buyFee + 2n * sellFee) best = q;
  }
  return best;
}

describe('Smart opening size', () => {
  it('matches the largest feasible principal across 200 synthetic books on both opening grids', () => {
    for (const reserve of [30n, 48n, 52n, 65n, 1000n]) {
      for (const tailBps of [0n, 1599n, 1600n, 9999n]) {
        for (const delayBps of [0n, 250n, 975n, 2200n, 9999n]) {
          for (const impactBps of [400n, 401n]) {
            const reference = {
              ...book.reference,
              budget: { ...budget, impactBps },
              regime: { ...regime, tailBps, delayBps },
            };
            const b = { ...book, x: reserve * unit + 1n, reference };
            expect(openingSize(b), `reserve=${reserve}, tail=${tailBps}, delay=${delayBps}, impact=${impactBps}`).toBe(
              exhaustive(b)
            );
          }
        }
      }
    }
  });

  it('accepts equality at the exact liquidity boundary, including a retry and one base unit of profit', () => {
    const costs = { buyFee: 1n, sellFee: 1n, buyRate: 0n, sellRate: 0n, slip: 0n };
    const b = { ...book, x: 380n, t: 56n, base: 20n, preferred: 10n, costs };
    // H=1 and G=14. At zero shock K must reach 380*14.
    expect(openingSize(b)).toBe(10n);
    expect(openingSize({ ...b, x: 379n })).toBe(0n);
    // With 90.25% retention, the required product rises to 20*21*14.
    const reference = { ...b.reference, regime: { ...regime, tailBps: 975n } };
    expect(openingSize({ ...b, reference, x: 392n, t: 60n })).toBe(10n);
    expect(openingSize({ ...b, reference, x: 391n, t: 60n })).toBe(0n);
  });

  it('preserves fractional inventory until after applying the delay and requires a positive signed buy', () => {
    const costs = { buyFee: 1n, sellFee: 1n, buyRate: 0n, sellRate: 0n, slip: 0n };
    const b = { ...book, x: 450n, t: 90n, base: 20n, preferred: 10n, costs };
    // The same shock applied only to the exit fits. A delayed buy can acquire two units instead of one.
    expect(openingSize({ ...b, reference: { ...b.reference, regime: { ...regime, tailBps: 500n } } })).toBe(10n);
    expect(openingSize({ ...b, reference: { ...b.reference, regime: { ...regime, delayBps: 500n } } })).toBe(0n);
    expect(openingSize({ ...b, x: 5000n, t: 501n, costs: { ...costs, slip: 1n } })).toBe(0n);
  });

  it('enforces the cash floor, proposal ceiling, four sale fees and economic minimum to the base unit', () => {
    const { buyFee, sellFee } = book.costs;
    const available = buyFee + 4n * sellFee;
    const peak = 10n * unit;
    const cash = (872n * unit) / 100n + unit + buyFee;
    const reference = { ...book.reference, budget: { ...budget, peak, cash } };
    const b = { ...book, base: 2n * unit, preferred: unit, reference, available };
    expect(openingSize(b)).toBe(unit);
    expect(openingSize({ ...b, available: available - 1n })).toBe(0n);
    expect(openingSize({ ...b, preferred: unit - 1n })).toBe(0n);
    expect(openingSize({ ...b, reference: { ...reference, budget: { ...reference.budget, cash: cash - 1n } } })).toBe(
      0n
    );
    expect(openingSize({ ...b, available: book.available, costs: { ...book.costs, sellFee: sellFee + 1n } })).toBe(0n);
  });

  it('rejects malformed books, unavailable risk inputs and exhausted price retention', () => {
    for (const change of [{ x: 0n }, { t: -1n }, { base: 0n }, { preferred: book.base + 1n }, { preferred: -1n }])
      expect(openingSize({ ...book, ...change })).toBe(0n);
    for (const change of [{ buyFee: -1n }, { sellFee: -1n }, { buyRate: rate }, { sellRate: -1n }, { slip: rate }])
      expect(openingSize({ ...book, costs: { ...book.costs, ...change } })).toBe(0n);
    expect(openingSize({ ...book, reference: { ...book.reference, budget: undefined } })).toBe(0n);
    expect(openingSize({ ...book, reference: { ...book.reference, regime: undefined } })).toBe(0n);
    for (const field of ['tailBps', 'delayBps'] as const)
      for (const value of [-1n, 10000n, 10001n])
        expect(openingSize({ ...book, reference: { ...book.reference, regime: { ...regime, [field]: value } } })).toBe(
          0n
        );
  });
});
