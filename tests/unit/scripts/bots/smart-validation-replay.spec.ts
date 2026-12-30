// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { comparisonPanels, smartTenForwardObservation } from '../../../../scripts/bots/super-smart-compare';
import {
  boundedMarket,
  calendar,
  CAPITAL,
  CASH,
  fraction,
  HOUR,
  HOURS,
  panelDigest,
  PRIOR,
  replayReview,
  units,
  validationCandidate,
  xor,
} from '../../../../scripts/bots/smart-validation-replay';

vi.unmock('@/lib/substrate/sdk/assets/consts');

describe('Smart validation on archived XOR/DAI hourly reserves', () => {
  const { older, recent } = comparisonPanels('smart-ten-forward');
  const rates = { ...smartTenForwardObservation().fees, slippagePercent: '0.5' };

  it('preserves signed base units and rejects excess precision or a zero denominator', () => {
    expect(units('-0.000000000000000001')).toBe(-1n);
    expect(xor(CAPITAL - 1n)).toBe('9.999999999999999999');
    expect(units(xor(-CAPITAL - 1n))).toBe(-CAPITAL - 1n);
    expect(fraction(-CAPITAL / 5n)).toBe(-0.2);
    expect(() => fraction(1n, 0n)).toThrow();
    for (const invalid of ['-1.0000000000000000001', '--1', '1e-5', '-']) expect(() => units(invalid)).toThrow();
  });

  it('anchors on the final close of each separate archive and refuses missing or duplicate hours', () => {
    expect(panelDigest(older)).toBe('25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
    expect(panelDigest(recent)).toBe('15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
    expect(calendar(older).filter((r) => !r.phase)).toHaveLength(13);
    expect(calendar(recent).filter((r) => !r.phase)).toEqual([{ index: 672, phase: 0 }]);
    expect(calendar(boundedMarket(recent, 0, PRIOR + HOURS - 1))).toEqual([]);
    expect(calendar(boundedMarket(recent, 0, PRIOR + HOURS))).toEqual([{ index: PRIOR, phase: 0 }]);
    for (const timestamps of [[0, 0], [HOUR, 3 * HOUR], [1]])
      expect(() => calendar({ ...recent, timestamps })).toThrow(/hourly/);
    expect(() => boundedMarket(recent, -1, 100)).toThrow();
    expect(() => boundedMarket(recent, 5, 1009)).toThrow();
  });

  it('clips all data used for review and recomputes depth without the future', () => {
    const n = PRIOR + 1;
    const clipped = boundedMarket(recent, 0, n);
    const changed = structuredClone(recent);
    changed.xorReserves.fill(0n, n);
    changed.closeUnits.fill(0n, n);
    changed.medianXorDepth = 0;
    expect(panelDigest(changed)).not.toBe(panelDigest(recent));
    expect(boundedMarket(changed, 0, n)).toEqual(clipped);
    expect(clipped.medianXorDepth).toBeGreaterThan(0);
    expect(() => replayReview(clipped, recent, validationCandidate('smart-v22'), rates)).toThrow();
  });

  it('includes the failed impact review at zero and rejects an incompatible policy', () => {
    expect(() => validationCandidate('smart-v4')).toThrow();
    const candidate = validationCandidate('smart-v22');
    const start = 840;
    const review = replayReview(
      boundedMarket(older, start - PRIOR, start + 1),
      boundedMarket(older, start - PRIOR, start + HOURS),
      candidate,
      rates
    );
    expect(review.review).toBe('impact-limit');
    expect(Object.values(review.results)).toEqual(Array(6).fill(CASH));
  });

  it('reproduces cash, fees, drawdown and failures in the last complete historical grant', () => {
    const start = recent.timestamps.length - HOURS;
    const candidate = validationCandidate('smart-v22');
    expect(candidate.amount).toBe('3');
    const { review, results } = replayReview(
      boundedMarket(recent, start - PRIOR, start + 1),
      boundedMarket(recent, start - PRIOR, start + HOURS),
      candidate,
      rates
    );
    expect(review).toBe('accepted');
    expect(results.direct).toEqual({
      ...CASH,
      cash: 763861671465102738n,
      marked: 763861671465102738n,
      fees: 652980492571872948n,
      drawdown: 255n,
      fills: 6,
    });
    expect(results.failure).toMatchObject({ failures: 1, cash: 103473299940778346n });
    expect(results.delay).toMatchObject({ failures: 1, fills: 2, cash: 366533146498499443n });
    expect(results.fees.cash).toBe(441548605940779937n);
    expect(results.thin.drawdown).toBe(1280n);
    expect(results.half.cash).toBe(697912779127490004n);
  });
});
