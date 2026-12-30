// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { quoteReference } from '@/features/bot-trading/quote-target';
import { resilientBid } from '@/features/bot-trading/resilient-order';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const unit = 10n ** 18n;
const price = 10n ** 36n;
const order = (12n * unit) / 10n;
const fees = 2n * 100020612589707326n;
const gain = (order * 15n) / 100n;
const windowMs = 96 * 3_600_000;
const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;

/** A falling market on the liquidity, downside and delay boundaries. */
function observation(policy: 'smart-v19' | 'smart-v20' = 'smart-v20') {
  const prices = Array.from({ length: 168 }, (_, i) => price + (BigInt(167 - i) * price) / 2000n);
  const ref = quoteReference(prices, rules, policy, false);
  const support = ref.smart!.support!;
  support.events = { median: price, quartile: (130n * price) / 100n, falling: true };
  support.sustained.day = (135n * price) / 100n;
  support.sustained.second = (140n * price) / 100n;
  ref.momentum!.recovery!.quartile = (132n * price) / 100n;
  ref.momentum!.recovery!.high = (165n * price) / 100n;
  const budget = { peak: 10n * unit, cash: 10n * unit, impactBps: 450n, limitBps: 500n, costBps: 221n };
  const regime = { trendBps: -1000n, tailBps: 1500n, delayBps: 300n };
  return { ...ref, budget, regime };
}

/** Return only the binding output threshold, in DAI base units. */
function minimum(ref: ReturnType<typeof observation>, settled = gain, remaining = windowMs + 1) {
  const signal = { minimum: 5n * unit, recovery: 5n * unit };
  return resilientBid(ref, remaining, 18, order, 2n * unit, 3n * unit, fees, signal, settled).minimum;
}

/** The 1.2 XOR lot has 185 bp impact and a rounded 111 bp one-way variable cost. */
function expected(level: bigint, shock: bigint, credit: bigint) {
  const rate = level * (10000n - 185n - 111n - shock);
  const full = ((order + fees) * 10000n * price + rate - 1n) / rate;
  return full - (full * credit) / (order + fees);
}

describe('Smart v20 repeats at the two-day low', () => {
  it('requires realized downside coverage, four full days to recover and a new approval', () => {
    const ref = observation();
    const eligible = minimum(ref);
    expect(eligible).toBe(expected((130n * price) / 100n, 300n, gain / 4n));
    expect(minimum(ref, gain - 1n)).toBeGreaterThan(eligible);
    expect(minimum(ref, gain, windowMs)).toBeGreaterThan(eligible);
    expect(minimum(observation('smart-v19'))).toBeGreaterThan(eligible);
    ref.smart!.firstPurchase = true;
    expect(minimum(ref)).toBeGreaterThan(eligible);
  });

  it('rejects missing evidence, a non-low, a flat trend or any breach of the risk limits', () => {
    // A gain above 20% isolates this bid from the earlier small-gain route.
    const eligible = minimum(observation(), order);
    for (const field of ['impact', 'tail', 'delay', 'trend', 'events', 'low']) {
      const ref = observation();
      if (field === 'impact') ref.budget.impactBps++;
      if (field === 'tail') ref.regime.tailBps++;
      if (field === 'delay') ref.regime.delayBps++;
      if (field === 'trend') ref.regime.trendBps = 0n;
      if (field === 'events') delete ref.smart!.support!.events;
      if (field === 'low') ref.smart!.support!.pullback!.low--;
      expect(minimum(ref, order), field).toBeGreaterThan(eligible);
    }
  });

  it('uses the lower of each pair and caps both credits at their share of the fees', () => {
    const ref = observation();
    const history = ref.momentum!.recovery!;
    const support = ref.smart!.support!;
    history.quartile = (129n * price) / 100n;
    expect(minimum(ref, order)).toBe(expected(history.quartile, 300n, fees / 4n));
    support.sustained.second = (125n * price) / 100n;
    expect(minimum(ref, order)).toBe(expected(support.sustained.second, 300n, fees / 8n));
    support.sustained.day = (123n * price) / 100n;
    expect(minimum(ref, order)).toBe(expected(support.sustained.day, 300n, fees / 8n));
  });

  it('charges both fees at the weekly high and rounds half an odd downside upward', () => {
    const ref = observation();
    ref.regime.tailBps = 1499n;
    const high = (133n * price) / 100n;
    ref.momentum!.recovery!.high = high;
    expect(minimum(ref, order)).toBe(expected(high, 750n, 0n));
  });
});
