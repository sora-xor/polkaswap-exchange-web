// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { QuoteReference } from '@/features/bot-trading/quote-target';
import { balancedSlice, fundedAfterDelay, retryMinimum } from '../../../../scripts/bots/smart-execution-recovery';

const HOUR = 3_600_000;
const XOR = 10n ** 18n;
const BASE = 2n * XOR;
const FEES = XOR / 5n;

/** Synthetic completed signal. Tail risk determines the repeat grid. */
function quote(tailBps = 500n): QuoteReference {
  return {
    price36: 10n ** 36n,
    bufferPercent: 0n,
    budget: { cash: 10n * XOR, peak: 10n * XOR, limitBps: 500n, impactBps: 300n, costBps: 221n },
    regime: { delayBps: 100n, trendBps: 0n, tailBps },
  };
}

describe('Smart recovery after a slow receipt', () => {
  it('preserves openings and undelayed proposals, including an existing veto', () => {
    expect(fundedAfterDelay(quote(), BASE, BASE, FEES, undefined, HOUR)).toBe(BASE);
    expect(fundedAfterDelay(quote(), BASE, BASE, FEES, -XOR, 0)).toBe(BASE);
    expect(fundedAfterDelay(quote(), 0n, BASE, FEES, XOR, HOUR)).toBe(0n);
  });

  it('enforces both fees and one quarter of principal at exact coverage and one base unit below', () => {
    const boundary = FEES + XOR / 4n;
    for (const [elapsed, gain] of [
      [HOUR / 4, boundary / 4n],
      [HOUR, boundary],
      [HOUR * 2, boundary],
    ] as const) {
      expect(fundedAfterDelay(quote(), BASE, BASE, FEES, gain, elapsed)).toBe(XOR);
      expect(fundedAfterDelay(quote(), BASE, BASE, FEES, gain - 1n, elapsed)).toBe(0n);
    }
    expect(fundedAfterDelay(quote(), XOR, BASE, FEES + 1n, XOR, HOUR)).toBe(0n);
  });

  it.each([
    [1599n, 25600n],
    [1600n, 80n],
  ] as const)('matches exhaustive rational coverage on the repeat grid at tail %s', (tail, steps) => {
    const gain = 456789012345678901n;
    const preferred = 1578123456789012345n;
    let previous = preferred;
    for (const elapsed of [1, HOUR / 2 + 1, (HOUR * 3) / 4, HOUR - 1, HOUR, HOUR + 1]) {
      let expected = 0n;
      for (let step = steps / 2n; step <= steps; step++) {
        const q = (BASE * step) / steps;
        const covered = (q + 4n * FEES) * BigInt(Math.min(elapsed, HOUR)) <= 4n * gain * BigInt(HOUR);
        if (covered && q >= 5n * FEES && q <= preferred) expected = q;
      }
      const actual = fundedAfterDelay(quote(tail), preferred, BASE, FEES, gain, elapsed);
      expect(actual).toBe(expected);
      expect(actual).toBeLessThanOrEqual(previous);
      previous = actual;
    }
  });

  it('retains the largest floored grid amount even when the base is indivisible', () => {
    const base = BASE + 3n;
    const preferred = (base * 12801n) / 25600n;
    expect(fundedAfterDelay(quote(), preferred, base, FEES, XOR, HOUR)).toBe(preferred);
    expect(fundedAfterDelay(quote(), preferred - 1n, base, FEES, XOR, HOUR)).toBe(base / 2n);
  });

  it('does not fund delayed repeats with losses, missing signals, invalid fees or a malformed clock', () => {
    for (const gain of [-1n, 0n, FEES]) expect(fundedAfterDelay(quote(), BASE, BASE, FEES, gain, HOUR)).toBe(0n);
    for (const ref of [
      { ...quote(), budget: undefined },
      { ...quote(), regime: undefined },
    ])
      expect(fundedAfterDelay(ref, BASE, BASE, FEES, XOR, HOUR)).toBe(0n);
    for (const lag of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => fundedAfterDelay(quote(), BASE, BASE, FEES, XOR, lag)).toThrow();
    expect(() => fundedAfterDelay(quote(), BASE, BASE, -1n, XOR, HOUR)).toThrow();
  });
});

describe('Smart recovery over multiple sales', () => {
  it('preserves a missing split and the capacity-limited first leg of a three-sale exit', () => {
    expect(balancedSlice(0n, 100n, 950n, true)).toBe(0n);
    expect(balancedSlice(49n, 100n, 950n, true)).toBe(49n);
    expect(balancedSlice(49n, 100n, 950n, false)).toBe(50n);
  });

  it('balances both sale legs only when each fits the 5% impact cap including integer dust', () => {
    expect(balancedSlice(60n, 101n, 1140n, true)).toBe(50n);
    expect(balancedSlice(49n, 100n, 949n, false)).toBe(49n);
    // Selling 17 leaves 18. The last sale needs a post-sale reserve of 342.
    expect(balancedSlice(16n, 35n, 324n, false)).toBe(16n);
    expect(balancedSlice(16n, 35n, 325n, false)).toBe(17n);
    expect(() => balancedSlice(35n, 35n, 325n, false)).toThrow();
    expect(() => balancedSlice(16n, 35n, 0n, false)).toThrow();
  });
});

describe('Smart whole-sale retry', () => {
  it('requires an observed failure, credits at most one current fee, and keeps a lower original target', () => {
    expect(retryMinimum(1201n, 1003n, 17n, 31n, 0n)).toBe(1201n);
    expect(retryMinimum(1201n, 1003n, 17n, 31n, 1n)).toBe(1050n);
    expect(retryMinimum(1201n, 1003n, 17n, 31n, 31n)).toBe(1020n);
    // The ledger adds every failed fee to the returned threshold.
    expect(retryMinimum(1201n, 1003n, 17n, 31n, 62n) + 62n).toBe(1082n);
    expect(retryMinimum(910n, 1003n, 17n, 31n, 62n)).toBe(910n);
  });

  it('rounds the protected 75% principal up before adding the buy, sell and failed fees', () => {
    expect(retryMinimum(1400n, 1003n, 17n, 300n, 300n)).toBe(753n + 17n + 300n);
    expect(retryMinimum(1400n, 1004n, 17n, 300n, 300n)).toBe(753n + 17n + 300n);
    expect(retryMinimum(1400n, 1005n, 17n, 300n, 300n)).toBe(754n + 17n + 300n);
    expect(() => retryMinimum(1400n, 0n, 17n, 300n, 1n)).toThrow();
    expect(() => retryMinimum(1400n, 1003n, 17n, 300n, -1n)).toThrow();
  });
});
