// @vitest-environment node
/** Check the continuous price ceiling using only synthetic constant-product books. */
import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import { clearsAtHigh } from '../../../../scripts/bots/smart-capacity-rule';

// The price calculation has no dependency on the execution experiment.
vi.mock('../../../../scripts/bots/smart-execution-capacity', () => ({}));

/**
 * Bisect the minimum admissible reserve Y, then evaluate the forward sale at both
 * ends of its enclosure. A rational Y has denominator dividing highX, so equality
 * lands on the grid. For irrational Y require both endpoints to pay the same whole
 * amount. This checks the precision of the enclosure on every generated case.
 */
function maximumReceipt(k: bigint, held: bigint, highX: bigint, highT: bigint) {
  const scale = highX << 64n;
  const square = (k * highT * scale * scale) / highX;
  let lo = 0n;
  let hi = (k * highT + 1n) * scale;
  while (hi - lo > 1n) {
    const mid = (hi + lo) / 2n;
    if (mid * mid <= square) lo = mid;
    else hi = mid;
  }
  const numerator = k * held * scale * scale;
  const upper = numerator / (lo * (lo + held * scale));
  if (lo * lo !== square) assert.equal(numerator / (hi * (hi + held * scale)), upper);
  return upper;
}

describe('Smart common-book proceeds under a spot price ceiling', () => {
  it('includes exact equality even for fractional reserves and excludes one unit above it', () => {
    // Choose Y = a / b and K = a(a + bH). The exact receipt is b²H at price K / Y².
    for (const a of [1n, 2n, 19n, 101n]) {
      for (const b of [1n, 3n, 7n, 31n]) {
        for (const held of [1n, 29n, 1009n]) {
          const k = a * (a + b * held);
          const gross = b * b * held;
          const highX = (a + b * held) * b * b;
          expect(clearsAtHigh(k, held, gross, highX, a)).toBe(true);
          expect(clearsAtHigh(k, held, gross + 1n, highX, a)).toBe(false);
          expect(clearsAtHigh(k, held, gross, highX - 1n, a)).toBe(false);
          expect(clearsAtHigh(k, held, gross, highX, a + 1n)).toBe(false);
        }
      }
    }
  });

  it('neither floors nor rounds up irrational reserves and rejects an unreachable gross target', () => {
    // At price one, using Y = 1 for √2 admits a bad sale and Y = 2 for √3 rejects a good sale.
    expect(clearsAtHigh(2n, 2n, 1n, 1n, 1n)).toBe(false);
    expect(clearsAtHigh(3n, 3n, 1n, 1n, 1n)).toBe(true);
    expect(clearsAtHigh(10n ** 60n, 1n, 1n, 1n, 1n)).toBe(false);
    expect(clearsAtHigh(10n ** 60n, 1n, 2n, 1n, 1n)).toBe(false);
  });

  it('preserves one-unit distinctions after independent denomination and price-ratio scaling', () => {
    // At K = 10 and price 45/2, selling one token returns exactly nine units.
    for (const [cash, token] of [
      [10n ** 18n, 10n ** 6n],
      [10n ** 6n, 10n ** 18n],
    ]) {
      const k = 10n * cash * token;
      const gross = 9n * cash;
      const highX = (45n * cash) << 200n;
      const highT = (2n * token) << 200n;
      expect(clearsAtHigh(k, token, gross, highX, highT)).toBe(true);
      expect(clearsAtHigh(k - 1n, token, gross, highX, highT)).toBe(false);
      expect(clearsAtHigh(k, token, gross + 1n, highX, highT)).toBe(false);
      expect(clearsAtHigh(k, token, gross, highX - 1n, highT)).toBe(false);
      expect(clearsAtHigh(k, token, gross, highX, highT + 1n)).toBe(false);
    }
  });

  it('matches both sides of the forward receipt boundary across synthetic books', () => {
    for (let k = 1n; k <= 23n; k++) {
      for (const held of [1n, 2n, 7n, 19n, 97n]) {
        for (let highX = 1n; highX <= 13n; highX++) {
          for (let highT = 1n; highT <= 11n; highT++) {
            const gross = maximumReceipt(k, held, highX, highT);
            const book = `K=${k}, held=${held}, high=${highX}/${highT}, gross=${gross}`;
            if (gross > 0n) assert.equal(clearsAtHigh(k, held, gross, highX, highT), true, book);
            assert.equal(clearsAtHigh(k, held, gross + 1n, highX, highT), false, book);
          }
        }
      }
    }
  });

  it('requires every input to be a strictly positive bigint', () => {
    for (let i = 0; i < 5; i++) {
      for (const invalid of [0n, -1n, 1, '1', undefined]) {
        const args: Parameters<typeof clearsAtHigh> = [10n, 1n, 9n, 45n, 2n];
        args[i] = invalid as bigint;
        expect(() => clearsAtHigh(...args)).toThrow();
      }
    }
  });
});
