// @vitest-environment node
/** Check chronology, fee attribution, and the effect of duplicated quote hours. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { calibration, expiryCalibration, openingResult } from '../../../../scripts/bots/smart-expiry-calibration';
import type { ExpiryOffer } from '../../../../scripts/bots/smart-expiry-rule';
import { toCodec } from '@/features/bot-trading/amounts';
const hour = 3_600_000;
const u = (s: string) => toCodec(s, 18);

it('scores recovery by expiry and reduces the weight of overlapping quote cohorts', () => {
  const hit = { at: hour, estimate: { paths: 3, recovered: 3 }, outcome: 'recovered' } as const;
  const miss = { ...hit, at: 2 * hour, outcome: 'open' } as const;
  const r = calibration([hit, hit, hit, miss]);
  expect(r.byStart).toEqual({ actual: '0.75', expected: '1', brier: '0.25' });
  expect(r.byQuoteHour).toEqual({ actual: '0.5', expected: '1', brier: '0.5' });
  expect(calibration([]).byStart).toBeNull();
  expect(calibration([{ ...hit, estimate: { paths: 2, recovered: 1 }, outcome: 'loss' }]).byStart?.brier).toBe('0.25');
  expect(() => calibration([{ ...hit, estimate: { paths: 1, recovered: 2 } }])).toThrow();
});

/** Buy one XOR worth of DAI, pay for a failed sale, then close the first lot at breakeven. */
function sample(): Parameters<typeof openingResult>[0] {
  const counts = { paths: 10, recovered: 6, cash: '5', hours: 20, withoutBest: '2', failures: 4 };
  const original = {
    full: { ordinary: counts, failed: counts },
    half: { ordinary: counts, failed: { ...counts, recovered: 4 } },
  };
  const offer: ExpiryOffer = {
    action: 'opening',
    at: hour,
    admitted: true,
    alternative: false,
    route: 'standard',
    span: 24,
    confirmed: 2,
    input: u('1'),
    target: u('9'),
    minimum: u('10'),
    fee: u('0.1'),
    prior: u('10'),
    earlier: u('10'),
    credit: '0',
    surprise: '0',
    lagMs: 0,
    elapsedMs: hour,
    floor: u('8'),
    estimateMs: hour,
    samples: 0,
    failedSamples: 0,
    sizing: {
      originalInput: u('1'),
      originalHeld: u('10'),
      remainingMs: 335 * hour,
      proposed: u('1'),
      original,
      smaller: undefined,
      reduced: false,
    },
  };
  const purchase = {
    side: 'buy' as const,
    timestamp: 2 * hour,
    quotedAt: hour,
    input: '1',
    output: '10',
    fee: '0.1',
    swapFeeXor: '0.03',
  };
  return {
    arm: 'expiry',
    scenario: 'delayHalf',
    phase: 0,
    startMs: 0,
    panel: 'recent',
    decisions: [offer],
    events: [],
    heldDai: '0',
    fills: [
      purchase,
      { ...purchase, side: 'sell', input: '10', output: '1.3', quotedAt: 6 * hour, timestamp: 7 * hour },
    ],
    failed: [{ side: 'sell', quotedAt: 3 * hour, timestamp: 4 * hour, fee: '0.1', reason: 'slippage' }],
  };
}
it('charges failed sales once, separates cash loss and expiry, and excludes an unfilled proposal', () => {
  const t = sample();
  expect(openingResult(t)).toMatchObject({
    observed: { outcome: 'recovered', cashXor: '0', failures: 1, forced: { recovered: 4 } },
  });
  t.fills[1].output = '1.299999999999999999';
  expect(openingResult(t)).toMatchObject({ observed: { outcome: 'loss', cashXor: '-0.000000000000000001' } });
  t.fills.pop();
  t.heldDai = '10';
  expect(openingResult(t)).toMatchObject({ observed: { outcome: 'open', cashXor: '-1.2' } });
  t.fills = [];
  t.failed = [{ side: 'buy', quotedAt: hour, timestamp: 2 * hour, fee: '0.1', reason: 'slippage' }];
  expect(openingResult(t)).not.toHaveProperty('observed');
  t.decisions = [];
  expect(openingResult(t)).toBeUndefined();
});
it('recomputes all four delayed forecast panels and the separate assessment after failed exits', () => {
  const report = expiryCalibration();
  expect(report).toHaveLength(4);
  for (const r of report) {
    expect(r.afterFailure.observations).toBeLessThanOrEqual(r.ordinary.observations);
    expect(r.reduced).toBeLessThanOrEqual(r.requalified);
    expect(r.requalified).toBeLessThanOrEqual(r.proposed);
    expect(r.proposed).toBeLessThanOrEqual(r.submitted);
  }
  expect(report).toEqual(JSON.parse(readFileSync('docs/reports/smart-expiry/calibration.json', 'utf8')));
});
