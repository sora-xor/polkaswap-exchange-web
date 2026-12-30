/** Boundary examples use integer base units so a one-unit underpayment is observable. */
import { describe, expect, it } from 'vitest';
import { exitSupport, profitableHurdle, stressedSale } from '../../../../scripts/bots/smart-resilience-rule';

const fee = { buyRate: 0n, sellRate: 0n, slip: 0n, buyFee: 1n, sellFee: 1n };
const hour = 3600000;
const books = () => Array<bigint>(503).fill(990n);
const test = (xs: bigint[], alternative = false, sunk = 0n) =>
  exitSupport(10n, 10n, fee, xs, Array<bigint>(503).fill(1000n), sunk, alternative, 500n);

describe('opening evidence under half-depth exits', () => {
  it('floors reserves and both charges independently, enforces the exact limit and rejects malformed terms', () => {
    const costs = { ...fee, sellRate: 10n ** 18n, slip: 5n * 10n ** 17n };
    expect(stressedSale(10n, 403n, 381n, costs, 500n)).toBe(8n);
    expect(stressedSale(10n, 403n, 379n, costs, 500n)).toBe(0n);
    expect(stressedSale(10n, 403n, 381n, costs, 499n)).toBe(0n);
    expect(() => stressedSale(10n, 403n, 381n, costs, 501n)).toThrow();
    expect(() => stressedSale(10n, 403n, 381n, { ...fee, slip: 10n ** 20n }, 500n)).toThrow();
    expect(() => test(books().slice(1))).toThrow();
  });
  it('requires two separate profitable quotes that actually clear their signed minima at inclusion', () => {
    const xs = books();
    xs[0] = xs[1] = xs[24] = 1326n;
    xs[25] = 1224n;
    expect(test(xs)).toBeUndefined();
    xs[25] = 1326n;
    expect(test(xs)).toEqual({ span: 24, confirmed: 0, alternative: false });
    expect(test(xs, false, 1n)).toBeUndefined();
    xs[25] = 990n;
    xs[23] = 1326n;
    expect(test(xs)).toBeUndefined();
    xs[23] = 1428n;
    xs[24] = 1326n;
    expect(test(xs)).toBeUndefined();
  });
  it('uses only the last 168 pairs for a supplemental bid, including the extra fee and preceding quote', () => {
    const xs = books();
    xs.fill(1428n, 333, 376);
    expect(test(xs, true)).toBeUndefined();
    xs[376] = 1428n;
    expect(test(xs, true)).toEqual({ span: 41, confirmed: 42, alternative: true });
    xs[501] = 1100n;
    expect(test(xs, true)).toBeUndefined();
    xs[501] = 990n;
    xs.fill(1326n, 333, 377);
    expect(test(xs, true)).toBeUndefined();
    expect(test(xs)).toBeDefined();
  });
  it('never treats a large downward jump between profitable books as a successful settlement', () => {
    const xs = books();
    for (const i of [1, 100, 300]) {
      xs[i] = 1530n;
      xs[i + 1] = 1428n;
    }
    expect(test(xs)).toBeUndefined();
    xs[2] = xs[101] = 1530n;
    expect(test(xs)?.span).toBe(99);
  });
});
describe('margin on profitable exits', () => {
  const state = { lagMs: hour, steady: true, close: 1n, samples: 4n, falls: 2n, rises: 1n };
  const quote = { at: hour * 3, held: 20n, cost: 100n, fee: 10n, minimum: 120n };
  const prior = { ...quote, at: hour * 2 };
  const slip = 10n ** 18n;
  it('preserves both original eligibility and the reserve at equality', () => {
    expect(profitableHurdle(150n, quote, prior, hour, 0, slip, state)).toBe(120n);
    expect(profitableHurdle(115n, quote, prior, hour, 0, slip, state)).toBe(115n);
    expect(profitableHurdle(150n, quote, { ...prior, minimum: 119n }, hour, 0, slip, state)).toBe(150n);
    expect(profitableHurdle(150n, { ...quote, minimum: 119n }, prior, hour, 0, slip, state)).toBe(150n);
    expect(profitableHurdle(150n, quote, prior, hour, 0, slip, { ...state, falls: 3n })).toBe(150n);
  });
  it('cannot advance on a receipt gap, a fast buy, a changed basis or unconfirmed lag', () => {
    expect(profitableHurdle(150n, quote, prior, hour, prior.at, slip, state)).toBe(150n);
    expect(profitableHurdle(150n, quote, prior, 0, 0, slip, state)).toBe(150n);
    expect(profitableHurdle(150n, quote, { ...prior, cost: 101n }, hour, 0, slip, state)).toBe(150n);
    expect(profitableHurdle(150n, quote, prior, hour, 0, slip, undefined)).toBe(150n);
    expect(profitableHurdle(150n, quote, undefined, hour, 0, slip, state)).toBe(150n);
  });
});
