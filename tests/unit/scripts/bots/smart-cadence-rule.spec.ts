/** Synthetic timing tests. Each sequence ends at the completed decision hour. */
import { describe, it, expect } from 'vitest';
import {
  cadenceState,
  cadenceTarget,
  purchaseLag,
  retryCost,
  steadyQuote,
} from '../../../../scripts/bots/smart-cadence-rule';

const hour = 3600000;
const price = 10n ** 36n;
const flat = Array<bigint>(168).fill(price);

describe('timing exposure after a confirmed buy', () => {
  it('ignores tolerated clock skew, uses only long lag and clears it on a subsequent fast buy', () => {
    expect(purchaseLag(hour, hour - 300000)).toBe(0);
    expect(purchaseLag(hour, hour + 300000)).toBe(0);
    expect(purchaseLag(hour, hour + 300001)).toBe(300001);
    expect(purchaseLag(hour, 4 * hour)).toBe(hour);
    expect(purchaseLag(4 * hour, 4 * hour + 1)).toBe(0);
    expect(() => purchaseLag(hour, hour - 300001)).toThrow();
    expect(() => purchaseLag(2.5, hour)).toThrow();
  });
  it('includes exact boundaries at the lag-scaled hourly limit and the unscaled current quote limit', () => {
    const sequence = flat.slice();
    sequence[167] = price + price / 100n;
    const half = cadenceState(sequence, hour / 2);
    expect(half.steady).toBe(true);
    expect(cadenceState(sequence, hour).steady).toBe(false);
    sequence[167]++;
    expect(cadenceState(sequence, hour / 2).steady).toBe(false);
    const frozen = cadenceState(flat, hour / 2);
    expect(steadyQuote(frozen, 201n, 200n)).toBe(true);
    expect(steadyQuote(frozen, 199n, 200n)).toBe(true);
    expect(steadyQuote(frozen, 202n, 200n)).toBe(false);
    expect(steadyQuote(frozen, 198n, 200n)).toBe(false);
    expect(steadyQuote(frozen, 1n, 0n)).toBe(false);
    expect(steadyQuote(cadenceState(sequence, hour), 101n, 100n)).toBe(false);
  });
  it('counts only transitions with an observed response and keeps rises distinct from falls', () => {
    const sample = flat.slice();
    sample[165] = 2n * price;
    sample[166] = 2n * price;
    expect(cadenceState(sample, hour)).toEqual({
      lagMs: hour,
      steady: false,
      close: price,
      samples: 165n,
      rises: 1n,
      falls: 1n,
    });
    sample[167] = 2n * price;
    const state = cadenceState(sample, hour);
    expect(state.samples).toBe(165n);
    expect(state.falls).toBe(0n);
    expect(state.rises).toBe(1n);
    expect(retryCost(state, 'buy', 329n)).toBe(3n);
    expect(retryCost(state, 'sell', 329n)).toBe(1n);
    expect(retryCost(state, 'buy', 330n)).toBe(4n);
    expect(retryCost({ ...state, lagMs: hour / 2 }, 'buy', 661n)).toBe(3n);
  });
  it('handles no analogues without dividing by zero and never inflates a lower sale target', () => {
    const state = cadenceState(
      flat.map((q, i) => (i % 2 ? q : 2n * q)),
      hour
    );
    expect(state.samples).toBe(0n);
    expect(retryCost(state, 'sell', 10n)).toBe(10n);
    expect(cadenceTarget(state, 150n, 100n, 10n)).toBe(120n);
    expect(cadenceTarget(state, 107n, 100n, 10n)).toBe(107n);
    expect(cadenceTarget(state, 150n, 100n, 0n)).toBe(101n);
    const adverse = { ...state, samples: 20n, rises: 20n };
    expect(retryCost(adverse, 'buy', 10n)).toBe(410n);
  });
  it('rejects stale or invalid dimensions and negative costs', () => {
    for (const series of [flat.slice(1), [...flat, price], [0n, ...flat.slice(1)]])
      expect(() => cadenceState(series, hour)).toThrow();
    for (const ms of [-1, 0, 300000, hour + 1]) expect(() => cadenceState(flat, ms)).toThrow();
    expect(() => retryCost(cadenceState(flat, hour), 'sell', -1n)).toThrow();
    expect(() => cadenceTarget(cadenceState(flat, hour), 0n, 0n, 1n)).toThrow();
  });
});
