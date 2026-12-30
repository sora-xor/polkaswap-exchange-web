// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { QuoteReference } from '@/features/bot-trading/quote-target';
import {
  executionExit,
  executionPressure,
  executionPrincipal,
  executionReserve,
  reserveFits,
  type ExitProposal,
} from '../../../../scripts/bots/smart-execution-rule';

const HOUR = 3_600_000;
const XOR = 10n ** 18n;
const FEE = 100020612589707326n;

/** Synthetic signal with independent cash and high-water mark. */
function quote(impactBps = 300n, delayBps = 100n, tailBps = 500n) {
  return {
    price36: 10n ** 36n,
    bufferPercent: 0n,
    budget: { cash: 10n * XOR, peak: 10n * XOR, limitBps: 500n, impactBps, costBps: 221n },
    regime: { delayBps, tailBps, trendBps: 0n },
  } satisfies QuoteReference;
}

/** Independent exhaustive search. Compare rational costs to available whole units before rounding. */
function largestStep(ref: ReturnType<typeof quote>, steps: bigint, preferred: bigint, elapsed: number) {
  const { impactBps, cash, peak } = ref.budget;
  const retryUnits = (BigInt(elapsed) + 359n) / 360n;
  let largest = 0n;
  for (let i = steps / 2n; i <= steps; i++) {
    const q = (i * 2n * XOR) / steps;
    if (q > preferred || q < 10n * FEE) continue;
    const available = cash - q - FEE - (peak * 8720n + 9999n) / 10000n;
    const input = q * impactBps;
    const pool = 3n * XOR * (10000n - impactBps);
    const impact = 1n + (10000n * input - 1n) / (input + pool);
    if (
      available >= FEE ||
      (available * (10000n + impact) >= q * (impact + ref.regime.delayBps) && available * 10000n >= FEE * retryUnits)
    )
      largest = q;
  }
  return largest;
}

describe('Smart execution reserve', () => {
  it('rounds the joint XYK and delay loss up and reserves at most one additional sale fee', () => {
    expect(executionReserve(10300n, 300n, 250n, 900n, 0)).toBe(550n);
    expect(executionReserve(10301n, 300n, 250n, 900n, 0)).toBe(551n);
    expect(executionReserve(10300n, 300n, 10000n, 900n, 0)).toBe(900n);
    expect(executionReserve(10300n, 300n, 10000n, 0n, 0)).toBe(0n);
    expect(executionReserve(1n, 1n, 0n, 20001n, 1)).toBe(3n);
    expect(executionReserve(1n, 1n, 0n, 20001n, HOUR / 2)).toBe(10001n);
    expect(executionReserve(1n, 1n, 0n, 20001n, HOUR + 1)).toBe(20001n);
  });

  it('rechecks actual quote impact and directional fees at the exact cash boundary', () => {
    const ref = quote(300n, 0n);
    ref.budget.peak = 100000n;
    ref.budget.cash = 98400n;
    expect(reserveFits(ref, 10100n, 100n, 1000n, 900n, 0)).toBe(true);
    expect(reserveFits(ref, 10100n, 101n, 1000n, 900n, 0)).toBe(false);
    expect(reserveFits(ref, 10100n, 100n, 1001n, 900n, 0)).toBe(false);
    expect(reserveFits(ref, 10100n, 100n, 1000n, 900n, HOUR)).toBe(false);
    ref.budget.peak++;
    expect(reserveFits(ref, 10100n, 100n, 1000n, 900n, 0)).toBe(false);
  });

  it.each([
    [300n, 1599n, true, 0, 25600n],
    [501n, 1599n, true, 1, 160n],
    [300n, 1600n, true, HOUR / 2, 160n],
    [300n, 1600n, false, HOUR, 80n],
    [300n, 1599n, false, HOUR / 2 + 1, 25600n],
  ] as const)(
    'matches exhaustive sizing at impact %s tail %s opening %s lag %s',
    (impact, tail, opening, lag, steps) => {
      const ref = quote(impact, 100n, tail);
      for (const preferred of [2n * XOR, 1050000000000000001n]) {
        const actual = executionPrincipal(ref, preferred, 2n * XOR, 3n * XOR, FEE, FEE, opening, lag);
        expect(actual).toBe(largestStep(ref, steps, preferred, lag));
        expect(actual).toBeGreaterThanOrEqual(10n * FEE);
        expect(actual).toBeLessThanOrEqual(preferred);
      }
    }
  );

  it('never upsizes when the completed lag, estimated impact, downside or fee increases', () => {
    const size = (ref: QuoteReference, lag = 0, fee = FEE) =>
      executionPrincipal(ref, 2n * XOR, 2n * XOR, 3n * XOR, FEE, fee, true, lag);
    for (const values of [
      [0, 1, HOUR / 4, HOUR / 2, HOUR, 2 * HOUR].map((lag) => size(quote(), lag)),
      [1n, 100n, 500n, 501n, 9999n].map((impact) => size(quote(impact))),
      [0n, 50n, 300n, 1000n, 10000n].map((delay) => size(quote(300n, delay))),
      [1n, FEE, 2n * FEE].map((fee) => size(quote(), 0, fee)),
    ]) {
      expect(values[0]).toBeGreaterThan(values.at(-1)!);
      expect(values.every((value, i) => !i || value <= values[i - 1])).toBe(true);
    }
    expect(size(quote(), 0, 2n * FEE)).toBe(0n);
    expect(executionPrincipal(quote(), XOR, 2n * XOR, 3n * XOR, FEE, FEE, true, 0)).toBe(0n);
  });

  it('fails closed with missing observations, invalid impact, or an invalid clock', () => {
    for (const ref of [{ ...quote(), budget: undefined }, { ...quote(), regime: undefined }, quote(10000n)]) {
      expect(executionPrincipal(ref, 2n * XOR, 2n * XOR, 3n * XOR, FEE, FEE, true, 0)).toBe(0n);
    }
    expect(executionPrincipal(quote(), 1n, 1n, 2n, 0n, 0n, true, 0)).toBe(0n);
    expect(reserveFits(undefined, XOR, 100n, FEE, FEE, 0)).toBe(false);
    expect(() => executionReserve(XOR, 0n, 1n, FEE, 0)).toThrow();
    expect(() => executionReserve(XOR, 50n, 10001n, FEE, 0)).toThrow();
    for (const bad of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => executionReserve(XOR, 50n, 1n, FEE, bad)).toThrow();
  });
});

describe('Smart execution pressure and sale target', () => {
  const sale: ExitProposal = {
    minimum: 1201n,
    order: 1003n,
    buyFee: 20n,
    sellFee: 31n,
    original: 100n,
    held: 100n,
    lot: 100n,
    proceeds: 0n,
    parts: 1,
    pressure: 10000n,
  };

  it('uses the greater of realized delay and lost liquidity, saturating at half depth or after any paid failure', () => {
    const product = 16n * XOR ** 2n;
    expect(executionPressure(product, 2n * XOR * (8n * XOR), 0, 0n)).toBe(0n);
    expect(executionPressure(product, product * 2n, 1, 0n)).toBe(1n);
    expect(executionPressure(16n, 15n, 0, 0n)).toBe(834n);
    expect(executionPressure(16n, 10n, HOUR / 4, 0n)).toBe(5000n);
    expect(executionPressure(16n, 10n, (3 * HOUR) / 4, 0n)).toBe(7500n);
    expect(executionPressure(16n, 4n, 0, 0n)).toBe(10000n);
    expect(executionPressure(16n, 1n, 0, 0n)).toBe(10000n);
    expect(executionPressure(product, product, 0, 1n)).toBe(10000n);
    expect(() => executionPressure(1n, 0n, 0, 0n)).toThrow();
    expect(() => executionPressure(1n, 1n, 0, -1n)).toThrow();
  });

  it('compresses whole-sale premium monotonically down to both-fee break-even without raising a lower target', () => {
    expect([0n, 1n, 5000n, 9999n, 10000n].map((pressure) => executionExit({ ...sale, pressure }))).toEqual([
      1201n,
      1201n,
      1128n,
      1055n,
      1054n,
    ]);
    expect(executionExit({ ...sale, minimum: 1000n })).toBe(1000n);
  });

  it('rounds cumulative split cost up and credits earlier net receipts exactly once', () => {
    const split = { ...sale, parts: 3 };
    const first = executionExit({ ...split, lot: 33n });
    expect(first).toBe(349n);
    const proceeds = first - sale.sellFee + 7n;
    const second = executionExit({ ...split, held: 67n, lot: 32n, proceeds });
    expect(second).toBe(331n);
    const received = proceeds + second - sale.sellFee;
    const last = executionExit({ ...split, held: 35n, lot: 35n, proceeds: received });
    expect(last).toBe(367n);
    expect(received + last - sale.sellFee).toBe(sale.order + sale.buyFee - 2n * sale.sellFee);
    expect(executionExit({ ...split, held: 35n, lot: 35n, proceeds: 2000n })).toBe(sale.sellFee);
  });

  it('limits a split concession to the extra fee or a downward-rounded quarter of principal', () => {
    const split = { ...sale, parts: 2, lot: 50n };
    expect(executionExit(split)).toBe(527n);
    expect(executionExit({ ...split, sellFee: 300n })).toBe(687n);
    expect(executionExit({ ...split, sellFee: 300n, pressure: 5000n })).toBe(944n);
  });

  it('rejects invalid original inventory, sold shares, proceeds, leg counts and pressure', () => {
    for (const changes of [
      { lot: 0n },
      { lot: 101n },
      { held: 101n },
      { proceeds: 1n },
      { sellFee: -1n },
      { parts: 2 },
      { lot: 40n },
      { held: 67n, lot: 32n, parts: 2 },
      { lot: 40n, parts: 4 },
      { pressure: 10001n },
    ])
      expect(() => executionExit({ ...sale, ...changes })).toThrow();
  });
});
