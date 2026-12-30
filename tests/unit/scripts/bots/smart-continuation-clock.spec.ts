/** Synthetic receipts and executable minima only. All amounts are integer base units. */
import { describe, expect, it, vi } from 'vitest';
import { continuationValue, forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import type { ExitQuote } from '../../../../scripts/bots/smart-opportunity-rule';

// The clock uses no capacity study or historical input.
vi.mock('../../../../scripts/bots/smart-execution-capacity', () => ({}));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MASS = 10n ** 18n;
const slow = settledClock(undefined, 0, HOUR);
const fast = settledClock(undefined, HOUR, HOUR);
const now = HOUR + 1;
const quote: ExitQuote = {
  x: 2420n,
  t: 1900n,
  held: 100n,
  sellRate: 0n,
  minimum: 120n,
  target: 100n,
  basis: 90n,
  fee: 5n,
  available: 15n,
  lagMs: HOUR,
};

/** One offer per decision hour and a final inclusion book. */
const offer = (out: bigint, allowed = true) => ({ out, allowed });

describe('settled execution clock', () => {
  it('uses settled durations, floors five minutes to zero and caps long delays at one hour', () => {
    const first = settledClock(undefined, 0, 300_000);
    const second = settledClock(first, HOUR, HOUR + 300_001);
    const third = settledClock(second, 2 * HOUR, 4 * HOUR);
    expect(first).toEqual({ count: 1, totalMs: 0, lastMs: 0, at: 300_000 });
    expect(second).toEqual({ count: 2, totalMs: 300_001, lastMs: 300_001, at: HOUR + 300_001 });
    expect(third).toEqual({ count: 3, totalMs: HOUR + 300_001, lastMs: HOUR, at: 4 * HOUR });
  });

  it('does not use a pending, future or out-of-order receipt to advance the clock', () => {
    expect(() => settledClock(slow, now, Number.NaN)).toThrow();
    expect(() => settledClock(slow, now, HOUR)).toThrow();
    expect(() => settledClock(slow, HOUR, 2 * HOUR)).toThrow();
    expect(() => forecastMs(slow, HOUR - 1)).toThrow();
    expect(() => forecastMs({ ...slow, totalMs: 0 }, now)).toThrow();
    expect(slow).toEqual({ count: 1, totalMs: HOUR, lastMs: HOUR, at: HOUR });
  });

  it('shrinks toward the smoothed mean as receipts age, rounding exposure upward', () => {
    expect(forecastMs(slow, HOUR)).toBe(HOUR);
    expect(forecastMs(fast, HOUR)).toBe(0);
    expect(forecastMs(fast, now)).toBe(1);
    expect(forecastMs(slow, HOUR + DAY)).toBe(3_150_000);
    expect(forecastMs(fast, HOUR + DAY)).toBe(450_000);
    const latest = settledClock(slow, now, now);
    expect(forecastMs(latest, now)).toBe(0);
    expect(forecastMs(latest, now + DAY)).toBe(900_000);
  });
});

describe('one synthetic continuation path', () => {
  it('requires an eligible, funded quote strictly after the last receipt', () => {
    const offers = [offer(120n), offer(120n)];
    expect(() => continuationValue(quote, slow, slow.at, offers, false)).toThrow();
    for (const change of [{ available: 4n }, { target: 0n }, { target: 121n }]) {
      expect(() => continuationValue({ ...quote, ...change }, slow, now, offers, false)).toThrow();
    }
  });

  it('retries only after the receipt hour and pays both fees once', () => {
    // The 110 quote would clear the raised target, but the 120 attempt is still pending at that close.
    const offers = [offer(120n), offer(110n), offer(105n), offer(105n)];
    expect(continuationValue(quote, slow, now, offers, false)).toEqual({
      failures: MASS,
      retryMass: MASS,
      sold: MASS,
      loss: 20n * MASS,
      square: 400n * MASS,
    });
    const fresh = [offer(120n), offer(110n), offer(110n)];
    expect(continuationValue(quote, slow, now, fresh, true)).toEqual({
      failures: 0n,
      retryMass: 0n,
      sold: MASS,
      loss: 10n * MASS,
      square: 100n * MASS,
    });
  });

  it('raises the target by the paid fee and blocks both retries and marks if the budget is gone', () => {
    const offers = [offer(120n), offer(110n), offer(104n), offer(130n)];
    expect(continuationValue(quote, slow, now, offers, false)).toMatchObject({
      failures: MASS,
      retryMass: 0n,
      sold: 0n,
      loss: 30n * MASS,
    });
    const exhausted = { ...quote, available: quote.fee };
    expect(continuationValue(exhausted, slow, now, offers, false)).toMatchObject({
      failures: MASS,
      retryMass: 0n,
      sold: 0n,
      loss: 120n * MASS,
    });
  });

  it('marks a waiting lot net of the exit fee, caps it at basis and gives blocked exits zero credit', () => {
    const wait = (out: bigint, allowed = true) =>
      continuationValue(quote, slow, now, [offer(120n), offer(out, allowed)], true);
    expect(wait(70n).loss).toBe(50n * MASS);
    expect(wait(200n).loss).toBe(25n * MASS);
    expect(wait(200n, false).loss).toBe(115n * MASS);
  });

  it('keeps fast successes out of the delayed failure branch', () => {
    for (const [clock, failed] of [
      [fast, MASS / 8n],
      [slow, (7n * MASS) / 8n],
    ] as const) {
      const value = continuationValue(quote, clock, HOUR + DAY, [offer(120n), offer(119n)], false);
      expect(value).toEqual({
        failures: failed,
        retryMass: 0n,
        sold: MASS - failed,
        loss: 30n * failed,
        square: 900n * failed,
      });
    }
  });

  it('updates the retry forecast with the paid failure while leaving the observed clock intact', () => {
    // Two one-hour receipts, the latest one hour old, imply 149/150 slow mass on the retry.
    const secondFailure = (149n * MASS + 149n) / 150n;
    const filled = MASS - secondFailure;
    const value = continuationValue(quote, slow, now, [offer(120n), offer(110n), offer(105n), offer(104n)], false);
    expect(value).toEqual({
      failures: MASS + secondFailure,
      retryMass: MASS,
      sold: filled,
      loss: 20n * filled + 35n * secondFailure,
      square: 400n * filled + 1225n * secondFailure,
    });
    expect(slow.count).toBe(1);
  });
});
