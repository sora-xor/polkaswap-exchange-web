/** Integer boundary and safety invariants for the offline delayed-receipt experiment. */
import { describe, expect, it } from 'vitest';
import type { RecoveryTerms } from '../../../../scripts/bots/smart-recovery-model';
import {
  acceptsBid,
  bidCap,
  confirmsQuote,
  recoveryOption,
  saleHurdle,
  trailingBid,
} from '../../../../scripts/bots/smart-patience-rule';

const h = 3_600_000;
const unit = 10n ** 18n;
const slip = unit / 2n;
const terms: RecoveryTerms = {
  x: 100n * unit,
  t: 50n * unit,
  available: unit * 2n,
  ceiling: (unit * 3n) / 2n,
  maximum: 3n * unit,
  lotCap: 10n * unit,
  opening: true,
  gain: 0n,
  limitBps: 400n,
  remainingMs: 24 * h,
  costs: {
    buyFee: unit / 10n,
    sellFee: unit / 10n,
    buyRate: (6n * unit) / 10n,
    sellRate: (6n * unit) / 10n + 18n,
    slip,
  },
};
const missed = { principal: (unit * 11n) / 10n, fee: terms.costs.buyFee, minimum: unit };
describe('Smart after a slow receipt', () => {
  it('compares relative changes symmetrically to the exact tolerance at each delay', () => {
    for (const [lag, limit] of [
      [h, 10050n],
      [h / 2, 10100n],
      [h / 4, 10200n],
    ] as const) {
      expect(confirmsQuote(10000n, limit, lag, slip)).toBe(true);
      expect(confirmsQuote(limit, 10000n, lag, slip)).toBe(true);
      expect(confirmsQuote(limit + 1n, 10000n, lag, slip)).toBe(false);
    }
    expect(confirmsQuote(0n, 0n, h, slip)).toBe(false);
    expect(() => confirmsQuote(1n, 1n, h + 1, slip)).toThrow();
  });
  it('floors the pool charge, XYK quote and haircut separately before checking stability', () => {
    const { x, t, costs } = terms;
    const input = unit + 123n;
    const net = (input * 994n) / 1000n;
    expect(trailingBid(input, x, t, costs)).toEqual((((net * t) / (x + net)) * 995n) / 1000n);
    expect(trailingBid(1n, x, t, costs)).toBe(0n);
    expect(() => trailingBid(input, 0n, t, costs)).toThrow();
  });
  it('creates at most one recovery opportunity on a delayed slippage receipt', () => {
    expect(recoveryOption(1, 0, 'slippage', h, missed)).toEqual(missed);
    expect(recoveryOption(2, 0, 'slippage', h, missed)).toBeUndefined();
    expect(recoveryOption(1, 1, 'slippage', h, missed)).toBeUndefined();
    expect(recoveryOption(1, 0, 'failed', h, missed)).toBeUndefined();
    expect(recoveryOption(1, 0, 'slippage', 300000, missed)).toBeUndefined();
    expect(() => recoveryOption(0, 0, 'slippage', h, missed)).toThrow();
  });
  it('never expands the one-step capacity envelope for a replacement', () => {
    const xs = Array<bigint>(503).fill(terms.x),
      ts = Array<bigint>(503).fill(terms.t);
    expect(bidCap(terms, xs, ts)).toBe(terms.ceiling);
    expect(bidCap(terms, xs, ts, missed)).toBe(unit);
    expect(bidCap(terms, xs, ts, { ...missed, principal: missed.fee })).toBe(0n);
    ts[501] = terms.t / 5n;
    const cap = bidCap(terms, xs, ts, missed);
    expect(cap).toBeLessThan(unit);
    expect(cap).toBe(bidCap(terms, xs, ts));
    expect(() => bidCap({ ...terms, opening: false }, xs, ts, missed)).toThrow();
  });
  it('requires weak dominance in both promised inventory and cumulative expenditure', () => {
    const test = (q: bigint, output: bigint, previous = unit) =>
      acceptsBid(q, output, missed.fee, previous, h, slip, missed);
    expect(test(unit, unit)).toBe(true);
    expect(test(unit, unit - 1n)).toBe(false);
    expect(test(unit + 1n, unit)).toBe(false);
    expect(test(unit, unit, 2n * unit)).toBe(false);
    expect(acceptsBid(unit + 1n, unit, missed.fee, unit, h, slip)).toBe(true);
  });
});
describe('advancing a whole sale without widening slippage', () => {
  const now = { at: h * 3, fee: 100n, cost: 1200n, held: 7n, minimum: 1400n };
  const last = { ...now, at: now.at - h };
  it('rounds the premium upward, leaves strictly positive proceeds, and keeps lower targets', () => {
    const limit = (lag: number, target = 1499n) => saleHurdle(target, now, last, lag, h, slip);
    expect(limit(h)).toBe(1301n);
    expect(limit(h / 2)).toBe(1400n);
    expect(limit(h / 2, 1501n)).toBe(1501n);
    expect(limit(300000)).toBe(1499n);
    expect(limit(h, 1200n)).toBe(1200n);
    expect(limit(h, 1300n)).toBe(1300n);
    expect(saleHurdle(1499n, now, { ...last, minimum: 1399n }, h / 2, h, slip)).toBe(1499n);
  });
  it('never carries approval across an intervening receipt, changed fees, missing close or different inventory', () => {
    for (const prior of [
      undefined,
      { ...last, at: h },
      { ...last, at: last.at + 1 },
      { ...last, fee: 101n },
      { ...last, cost: 1300n },
      { ...last, held: 6n },
      { ...last, minimum: 1500n },
    ])
      expect(saleHurdle(1499n, now, prior, h, h, slip)).toBe(1499n);
    expect(saleHurdle(1499n, now, last, h, last.at, slip)).toBe(1499n);
    expect(() => saleHurdle(1499n, now, last, h, now.at, slip)).toThrow();
  });
});
