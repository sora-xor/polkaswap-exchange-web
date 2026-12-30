/** Synthetic path tests for the continuation estimate, its omission check and the clock generator. */
import { describe, it, expect } from 'vitest';
import { compareContinuation, forecastMs, settledClock } from '../../../../scripts/bots/smart-continuation-rule';
import { projectedSale } from '../../../../scripts/bots/smart-opportunity-rule';
import { latencySchedule } from '../../../../scripts/bots/smart-continuation-clocks';

const hour = 3600000;
const clock = settledClock(undefined, 0, hour);
const now = hour + 1;
const quote = {
  x: 10000000n,
  t: 10000000n,
  held: 100000n,
  minimum: 1n,
  target: 98000n,
  basis: 96000n,
  fee: 1000n,
  available: 5000n,
  sellRate: 0n,
  lagMs: forecastMs(clock, now),
};
quote.minimum = projectedSale(quote, 1n, 1n).out;

describe('causal continuation pricing', () => {
  it('prices retries through the last valid offer and rejects a single cluster of evidence', () => {
    const tape = Array<bigint>(168).fill(1n);
    tape[167] = 4n;
    expect(compareContinuation(quote, tape, clock, now, 24)).toMatchObject({ pairs: 0, wait: false });
    tape[5] = 4n;
    tape[7] = 4n;
    const local = compareContinuation(quote, tape, clock, now, 24);
    expect(local).toMatchObject({ pairs: 2, wait: false, worstOmissionSaving: '0', worstOmissionSquaredSaving: '0' });
    expect(BigInt(local.submitFailures)).toBeGreaterThan(BigInt(local.waitFailures));
    tape[71] = 4n;
    tape[131] = 4n;
    const distributed = compareContinuation(quote, tape, clock, now, 24);
    expect(distributed).toMatchObject({ pairs: 4, wait: true, hours: 24 });
    expect(BigInt(distributed.worstOmissionSaving)).toBeGreaterThan(0n);
    expect(BigInt(distributed.worstOmissionSquaredSaving)).toBeGreaterThan(0n);
    expect(compareContinuation({ ...quote, available: 1999n }, tape, clock, now, 24).wait).toBe(false);
  });
  it('retains a valuable immediate sale and blocks inconsistent valuations', () => {
    const tape = Array<bigint>(168).fill(1n);
    const fixed = compareContinuation(quote, tape, clock, now, 24);
    expect(fixed).toMatchObject({
      pairs: 143,
      wait: false,
      submitShortfall: '0',
      waitShortfall: '0',
      submitRetries: '0',
      waitRetries: '0',
    });
    expect(fixed.mass).toBe(fixed.submitSold);
    expect(fixed.mass).toBe(fixed.waitSold);
    for (const hours of [0, 25, 3.5]) expect(() => compareContinuation(quote, tape, clock, now, hours)).toThrow();
    expect(() => compareContinuation(quote, tape.slice(1), clock, now, 24)).toThrow();
    expect(() => compareContinuation({ ...quote, lagMs: 0 }, tape, clock, now, 24)).toThrow();
    expect(() => compareContinuation({ ...quote, minimum: quote.minimum + 1n }, tape, clock, now, 24)).toThrow();
    expect(() => compareContinuation(quote, tape, clock, clock.at, 24)).toThrow();
  });
  it('advances only along surviving branches when future quotes can recover', () => {
    const tape = Array<bigint>(168).fill(100n);
    for (const j of [2, 50, 100, 167]) {
      tape[j] = 130n;
      if (j < 167) tape[j + 2] = 140n;
    }
    const r = compareContinuation(quote, tape, clock, now, 24);
    expect(BigInt(r.submitRetries)).toBeGreaterThan(0n);
    expect(BigInt(r.submitFailures)).toBeGreaterThan(BigInt(r.submitSold));
    expect(BigInt(r.submitSold)).toBeLessThanOrEqual(BigInt(r.mass));
    expect(BigInt(r.waitSold)).toBeLessThanOrEqual(BigInt(r.mass));
  });
  it('pairs complementary UTC shocks and switches only once at grant midpoint', () => {
    const closes = Array.from({ length: 336 }, (_, i) => hour * (25 + i));
    for (const period of [6, 12, 24, 48, 168] as const) {
      const a = latencySchedule(closes, period, false);
      const b = latencySchedule(closes, period, true);
      for (const t of closes) expect(a.get(t)!.inclusionMinutes + b.get(t)!.inclusionMinutes).toBe(60);
    }
    const half = latencySchedule(closes, 168, false);
    expect(half.get(closes[167])!.inclusionMinutes).toBe(60);
    expect(half.get(closes[168])!.inclusionMinutes).toBe(0);
    expect(latencySchedule(closes, 24, false).get(closes[0])!.inclusionMinutes).toBe(0);
    expect(() => latencySchedule(closes.slice(1), 6, false)).toThrow();
    closes[5] = closes[4];
    expect(() => latencySchedule(closes, 24, false)).toThrow();
  });
});
