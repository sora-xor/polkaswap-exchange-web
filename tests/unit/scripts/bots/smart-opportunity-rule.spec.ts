/** Synthetic paths with known immediate and deferred liquidation values. */
import { describe, it, expect } from 'vitest';
import { projectedSale, compareExits, type ExitQuote } from '../../../../scripts/bots/smart-opportunity-rule';

const hour = 3600000n;
const book: ExitQuote = {
  x: 2000000n,
  t: 2000000n,
  held: 100000n,
  minimum: 0n,
  target: 90000n,
  basis: 85000n,
  fee: 1000n,
  available: 3000n,
  sellRate: 600000000000000018n,
  lagMs: Number(hour),
};
const minimum = (((95238n * (10n ** 20n - book.sellRate)) / 10n ** 20n) * 995n) / 1000n;
const sale = { ...book, minimum };
const reversal = Array.from({ length: 168 }, (_, i) => (i % 2 ? 4n : 1n));

describe('matched two-period missed-sale costs', () => {
  it('prices relative moves using integer reserves, sale impact and both rounded deductions', () => {
    expect(projectedSale(sale, 1n, 1n)).toEqual({ allowed: true, out: minimum });
    const unit = 10n ** 20n;
    const projected = projectedSale(sale, 1n, 4n);
    const gross = (4000000n * sale.held) / (1000000n + sale.held);
    expect(projected).toEqual({ allowed: false, out: (((gross * (unit - sale.sellRate)) / unit) * 995n) / 1000n });
    expect(projectedSale(sale, 9n, 36n)).toEqual(projected);
    expect(projectedSale({ ...sale, t: 1900000n }, 1n, 1n).allowed).toBe(true);
    expect(projectedSale({ ...sale, t: 1899999n }, 1n, 1n).allowed).toBe(false);
    expect(projectedSale({ ...sale, x: 1n }, 4n, 1n)).toEqual({ out: 0n, allowed: false });
  });
  it('charges the fee once if a reversal breaks the minimum, with no credit for unrealized upside', () => {
    const result = compareExits(sale, reversal);
    const missed = minimum - sale.fee - sale.basis;
    expect(result.pairs).toBe(83);
    expect(result.wait).toBe(true);
    expect(BigInt(result.submitFailures)).toBe(83n * hour);
    expect(BigInt(result.waitFailures)).toBe(0n);
    expect(BigInt(result.submitShortfall)).toBe(83n * hour * (missed + sale.fee));
    expect(BigInt(result.waitShortfall)).toBe(83n * hour * missed);
    expect(BigInt(result.worstOmissionSaving)).toBe(82n * hour * sale.fee);
    expect(BigInt(result.worstOmissionSquaredSaving)).toBe(82n * hour * ((missed + sale.fee) ** 2n - missed ** 2n));
  });
  it('prices the lost margin on the fast branch, protecting a valuable exit despite fewer failures', () => {
    const result = compareExits({ ...sale, lagMs: Number(hour / 2n) }, reversal);
    expect(BigInt(result.submitFailures)).toBeGreaterThan(BigInt(result.waitFailures));
    expect(BigInt(result.worstOmissionSaving)).toBeLessThan(0n);
    expect(result.wait).toBe(false);
  });
  it('cannot justify waiting on a single profitable comparison or an exhausted retry budget', () => {
    const prices = Array<bigint>(168).fill(1n);
    prices[167] = 4n;
    expect(compareExits(sale, prices)).toMatchObject({ pairs: 0, wait: false });
    prices[1] = 4n;
    expect(compareExits(sale, prices)).toMatchObject({ pairs: 1, wait: false, worstOmissionSaving: '0' });
    expect(compareExits({ ...sale, available: 1999n }, reversal).wait).toBe(false);
    expect(compareExits({ ...sale, basis: minimum - sale.fee }, reversal).wait).toBe(false);
    expect(compareExits(sale, Array<bigint>(168).fill(4n)).wait).toBe(false);
  });
  it('charges a lost exit against waiting when the next quote holds for an hour and then reverses', () => {
    const path = Array<bigint>(168).fill(1n);
    path[1] = 4n;
    path[2] = 4n;
    path[167] = 4n;
    const result = compareExits(sale, path);
    const end = projectedSale(sale, 4n, 1n);
    expect(result).toMatchObject({ pairs: 1, submitFailures: '0', waitFailures: String(hour), wait: false });
    expect(BigInt(result.waitShortfall)).toBe((minimum - end.out + sale.fee) * hour);
  });
  it('rejects an inconsistent quote, lookback, future lag or target', () => {
    expect(() => compareExits({ ...sale, minimum: minimum + 1n }, reversal)).toThrow();
    expect(() => compareExits({ ...sale, target: minimum + 1n }, reversal)).toThrow();
    expect(() => compareExits({ ...sale, lagMs: 0 }, reversal)).toThrow();
    expect(() => compareExits(sale, reversal.slice(1))).toThrow();
    expect(() => compareExits(sale, [...reversal, 1n])).toThrow();
  });
});
