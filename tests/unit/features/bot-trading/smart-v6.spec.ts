// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import {
  acceptsRecoveryBid,
  minimumExitOutput,
  quoteReference,
  quoteTermKeys,
  smartEntryQuote,
  smartRepeatReference,
  superSmartOrder,
  validOpeningIncrease,
} from '@/features/bot-trading/quote-target';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import latestHour from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');
const { latest, older } = comparisonPanels('smart-six');
const candidate = { ...studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)), quotePolicy: 'smart-v6' as const };
const fees = { ...latestHour.fees, slippagePercent: '0.5' };
const X = 10n ** 18n;
const maximum = 3n * X;
const base = 2n * X;
const hour = 3600000;
const fee = BigInt(fees.networkFeeCodec);
const gain = 12264018651617531n;
const budget = { cash: 10n * X + gain, peak: 10n * X + gain, limitBps: 400n, impactBps: 252n, costBps: 221n };
const slip = { numerator: 5n, denominator: 1000n };
type Policy = 'smart-v5' | 'smart-v6';

/** Construct the signal at offset hours from the most recent close, with no later prices. */
function signal(offset = 35, policy: Policy = 'smart-v6') {
  const end = latest.closeUnits.length - offset + 1;
  return {
    ...quoteReference(latest.closeUnits.slice(end - 168, end), candidate.rules, policy, false),
    budget: { ...budget },
  };
}

/** Replay with identical fees, impact limits, marks and latency for each side of a comparison. */
function replay(policy: Policy, start: number, days: number, historical = false) {
  return replayQuantCandidate(
    historical ? older : latest,
    { ...candidate, quotePolicy: policy },
    start,
    start + days * 24,
    fees,
    undefined,
    {
      impactLimit: historical ? 5n : 4n,
      lagHours: historical ? 2 : 1,
      conservativeMarks: true,
    }
  );
}

describe('Smart rebound and thin pool sizing', () => {
  it('retains the terms of saved v6 reviews', () => {
    expect(candidate.quotePolicy).toBe('smart-v6');
    expect(quoteTermKeys('smart-v6')).toEqual([
      'bots.studio.smartLiquidTarget',
      'bots.studio.smartReboundTarget',
      'bots.studio.smartTimingTarget',
      'bots.studio.smartOpeningTarget',
      ...quoteTermKeys('smart-v5').slice(3),
    ]);
    expect(quoteTermKeys('smart-v5')).not.toContain('bots.studio.smartReboundTarget');
  });

  it('uses the last complete pre-drop window only for a funded repeat and keeps current liquidity', () => {
    const current = signal(34);
    const prior = signal();
    const close = prior.smart!.support!.close;
    const previous = vi.fn(() => prior);
    const chosen = smartRepeatReference(current, close, gain, maximum, previous);
    expect(chosen.smart).toBe(prior.smart);
    expect(chosen.regime!.tailBps).toBe(701n);
    expect(prior.regime!.tailBps).toBe(476n);
    expect(chosen.budget).toBe(current.budget);
    expect(chosen.regime!.delayBps).toBeGreaterThanOrEqual(current.regime!.delayBps);
    expect(chosen.regime!.delayBps).toBeGreaterThanOrEqual(prior.regime!.delayBps);
    for (const amount of [-1n, 0n, base / 10n])
      expect(smartRepeatReference(current, close, amount, maximum, previous)).toBe(current);
    expect(previous).toHaveBeenCalledTimes(1);
    const legacy = signal(34, 'smart-v5');
    expect(smartRepeatReference(legacy, close, gain, maximum, previous)).toBe(legacy);
    expect(smartRepeatReference(current, close, gain, maximum, () => signal(35, 'smart-v5'))).toBe(current);
    prior.smart!.support!.events!.falling = true;
    expect(smartRepeatReference(current, close, gain, maximum, previous)).toBe(current);
  });

  it('does not discard a volatility veto or borrow missing run evidence when prior profit is small', () => {
    const current = signal(34);
    const before = signal();
    const close = before.smart!.support!.close;
    for (const unsafe of [
      { ...current, bufferPercent: 25n },
      { ...current, regime: { ...current.regime!, tailBps: 1001n } },
      { ...current, regime: { ...current.regime!, delayBps: 251n } },
    ])
      expect(smartRepeatReference(unsafe, close, gain, maximum, () => before)).toBe(unsafe);
    delete before.smart!.support!.events;
    expect(smartRepeatReference(current, close, gain, maximum, () => before)).toBe(current);
  });

  it('limits an enlarged opening in a falling market without raising the approved ceiling', () => {
    const i = 638;
    const opening = (p: Policy) => ({
      ...quoteReference(latest.closeUnits.slice(i - 167, i + 1), candidate.rules, p, true),
      budget: { ...budget, cash: 10n * X, peak: 10n * X, impactBps: 265n },
    });
    const now = opening('smart-v6');
    const reduced = (11n * base) / 10n;
    expect(superSmartOrder(maximum, opening('smart-v5'), undefined, 2n * fee)).toBe((235n * X) / 100n);
    expect(superSmartOrder(maximum, now, undefined, 2n * fee)).toBe(reduced);
    expect(validOpeningIncrease(reduced, maximum, 2n * fee, 'smart-v6')).toBe(true);
    expect(validOpeningIncrease(reduced + 1n, maximum, 2n * fee, 'smart-v6')).toBe(false);
    expect(validOpeningIncrease(reduced, maximum, 2n * fee, 'smart-v5')).toBe(false);
    expect(validOpeningIncrease(reduced, maximum, base / 4n, 'smart-v6')).toBe(false);
  });

  it('requires both types of recovery evidence, a cost cushion, and a fresh quote above the hard floor', () => {
    const offer = 8714681655988208234n;
    const bid = (r: ReturnType<typeof signal>, left = 34, earned = gain) =>
      smartEntryQuote(r, left * hour, 18, base, fee, fee, earned, slip, maximum).minimum;
    const eligible = (r: ReturnType<typeof signal>, left = 34, earned = gain) =>
      acceptsRecoveryBid(r, left * hour, 18, base, fee, fee, offer, earned, maximum);
    const now = signal();
    expect(bid(now)).toBe(8671630117284221593n);
    expect(bid(now)).toBeLessThan(offer);
    expect(eligible(now)).toBe(true);
    const old = signal(35, 'smart-v5');
    expect(bid(old)).toBe(8901723629408976276n);
    expect(eligible(old)).toBe(false);
    for (const r of [
      { ...now, budget: { ...budget, impactBps: 301n } },
      { ...now, budget: { ...budget, costBps: 251n } },
      { ...now, regime: { ...now.regime!, tailBps: 1001n } },
      { ...now, regime: { ...now.regime!, delayBps: 251n } },
    ]) {
      expect(bid(r)).toBeGreaterThan(offer);
      expect(eligible(r)).toBe(false);
    }
    expect(eligible(now, 24)).toBe(false);
    expect(eligible(now, 49)).toBe(false);
    expect(eligible(now, 34, 0n)).toBe(false);
    expect(eligible(now, 34, base / 10n)).toBe(false);
    now.smart!.support!.events!.quartile = now.smart!.support!.close;
    expect(eligible(now)).toBe(false);
  });

  it('only trims a pressured base repeat when tail and impact exhaust the 25% allowance', () => {
    const at = 2174;
    const r = {
      ...quoteReference(older.closeUnits.slice(at - 167, at + 1), candidate.rules, 'smart-v6', false),
      budget: { ...budget, limitBps: 500n, impactBps: 409n },
    };
    const size = (tailBps: bigint) =>
      superSmartOrder(maximum, { ...r, regime: { ...r.regime!, tailBps } }, 654831665808185382n, fee * 2n);
    expect(size(2090n)).toBe(base);
    expect(size(2091n)).toBe((195n * X) / 100n);
    expect(size(r.regime!.tailBps)).toBe((195n * X) / 100n);
  });

  it('rounds the half percent up on a lightly funded repeat and retains the older and expiry floors', () => {
    const order = base - 1n;
    const exit = (age: number, left: number, first = false, earned = gain, policy: Policy = 'smart-v6') =>
      minimumExitOutput(order, fee, fee + 1n, policy, left * hour, age * hour, first, earned, false, maximum - 2n);
    const cost = order + 2n * fee + 1n;
    const half = cost + 10000000000000000n;
    expect(exit(24, 72)).toBe(half);
    expect(exit(23, 72)).toBeGreaterThan(half);
    expect(exit(24, 73)).toBeGreaterThan(half);
    expect(exit(24, 48)).toBeGreaterThan(half);
    expect(exit(24, 72, false, 0n)).toBeGreaterThan(half);
    expect(exit(24, 72, false, gain, 'smart-v5')).toBeGreaterThan(half);
    expect(exit(84, 12)).toBe(cost);
  });

  it('avoids the delayed March opening with an unsold balance and sizes down before the May liquidity shock', () => {
    expect(replay('smart-v5', 732, 7, true).xorBalance).toBe('7.899979387410292674');
    expect(replay('smart-v6', 732, 7, true).trades).toBe(0);
    const old = replay('smart-v5', 2168, 7, true);
    const current = replay('smart-v6', 2168, 7, true);
    expect([old.fills[2].input, old.drawdownPercent]).toEqual(['2', '24.04']);
    expect([current.fills[2].input, current.drawdownPercent]).toEqual(['1.95', '6.55']);
    expect(current.trades).toBe(12);
    expect(current.equity.at(-1)?.value).toBe('12.615850279559269807');
    expect(current.xorBalance).toBeUndefined();
  });

  it('closes two profitable cycles in the recent week and keeps the fortnight unchanged', () => {
    const n = latest.timestamps.length;
    const old = replay('smart-v5', n - 168, 7);
    const week = replay('smart-v6', n - 168, 7);
    expect([old.trades, old.drawdownPercent, old.equity.at(-1)?.value]).toEqual([2, '3.11', '10.012264018651617531']);
    expect([week.trades, week.drawdownPercent, week.equity.at(-1)?.value]).toEqual([
      4,
      '3.13',
      '10.096916404832141262',
    ]);
    expect(week.fills.filter((f) => f.side === 'sell').map((f) => f.roundTripNetXor)).toEqual([
      '0.012264018651617531',
      '0.084652386180523731',
    ]);
    for (const p of ['smart-v5', 'smart-v6'] as const) {
      const full = replay(p, n - 336, 14);
      expect([full.trades, full.drawdownPercent, full.equity.at(-1)?.value]).toEqual([
        14,
        '3.56',
        '12.049518130389865407',
      ]);
    }
  });
});
