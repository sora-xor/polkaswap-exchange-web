// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { quoteReference } from '@/features/bot-trading/quote-target';
import { resilientBid } from '@/features/bot-trading/resilient-order';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const unit = 10n ** 18n;
const price = 10n ** 36n;
const order = (12n * unit) / 10n;
const gain = (2n * order) / 3n + order / 10n;
const fees = 2n * 100020612589707326n;
const cutoff = 96 * 3600000;
const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;

/** Exercise the quiet repeat at each inclusive market limit, away from a two-day low. */
function scenario(policy: 'smart-v21' | 'smart-v22' = 'smart-v22') {
  const closes = Array.from({ length: 168 }, (_, i) => price + (BigInt(167 - i) * price) / 2000n);
  const ref = quoteReference(closes, rules, policy, false);
  const history = ref.momentum!.recovery!;
  const support = ref.smart!.support!;
  support.pullback!.low = price - 1n;
  history.high = (155n * price) / 100n;
  history.quartile = (110n * price) / 100n;
  support.events = { median: price, quartile: (99n * history.quartile) / 100n, falling: false };
  support.sustained.day = (115n * price) / 100n;
  support.sustained.second = (120n * price) / 100n;
  const regime = { trendBps: 500n, tailBps: 1000n, delayBps: 150n };
  const budget = { peak: 10n * unit, cash: 10n * unit, impactBps: 400n, limitBps: 500n, costBps: 221n };
  const signal = { minimum: 5n * unit, recovery: 5n * unit };
  const bid = (settled = gain, left = cutoff + 1, networkFees = fees) =>
    resilientBid({ ...ref, regime, budget }, left, 18, order, 2n * unit, 3n * unit, networkFees, signal, settled)
      .minimum;
  return { ref, support, history, regime, budget, bid };
}

/** Quiet and declining cases have 164 and 185 bp of rounded impact plus 111 bp of costs. */
function required(level: bigint, credit = 0n, impact = 164n, shock = 150n) {
  const rate = level * (10000n - impact - 111n - shock);
  const full = ((order + fees) * 10000n * price + rate - 1n) / rate;
  return full - (full * credit) / (order + fees);
}

describe('Smart v22 repeats in a quiet market', () => {
  it('requires two thirds plus the full downside, more than four days left and a new repeat approval', () => {
    const { ref, support, bid } = scenario();
    const eligible = bid();
    expect(eligible).toBe(required(support.events!.quartile, gain / 3n));
    expect(bid(gain - 1n)).toBeGreaterThan(eligible);
    expect(bid(gain, cutoff)).toBeGreaterThan(eligible);
    expect(scenario('smart-v21').bid()).toBeGreaterThan(eligible);
    ref.smart!.firstPurchase = true;
    expect(bid()).toBeGreaterThan(eligible);
  });

  it('requires both quartiles and both sustained highs but never credits the weekly high', () => {
    const { history, support, bid } = scenario();
    const original = bid();
    support.events!.quartile--;
    expect(bid()).toBeGreaterThan(original);
    support.events!.quartile = history.quartile;
    history.quartile = (99n * history.quartile) / 100n;
    expect(bid()).toBe(original);
    support.sustained.second = (105n * price) / 100n;
    expect(bid()).toBe(required(support.sustained.second, gain / 3n));
    support.sustained.day = (103n * price) / 100n;
    expect(bid()).toBe(required(support.sustained.day, gain / 3n));
    expect(bid(10n * unit)).toBe(required(history.high));
    delete support.events;
    expect(bid()).toBeGreaterThan(original);
  });

  it('keeps the trend within five percent in either direction and checks impact, downside and delay separately', () => {
    const { regime, budget, bid } = scenario();
    const eligible = bid();
    regime.trendBps = -500n;
    expect(bid()).toBe(eligible);
    for (const trend of [-501n, 501n]) {
      regime.trendBps = trend;
      expect(bid()).toBeGreaterThan(eligible);
    }
    regime.trendBps = 0n;
    expect(bid()).toBe(eligible);
    regime.tailBps++;
    expect(bid()).toBeGreaterThan(eligible);
    regime.tailBps--;
    regime.delayBps++;
    expect(bid()).toBeGreaterThan(eligible);
    regime.delayBps--;
    budget.impactBps++;
    expect(bid()).toBeGreaterThan(eligible);
  });
});

/** Set the close to the two-day low with an odd downside to test upward rounding. */
function decline(policy: 'smart-v21' | 'smart-v22' = 'smart-v22') {
  const state = scenario(policy);
  state.support.pullback!.low = state.support.close;
  state.regime.trendBps = -500n;
  state.regime.tailBps = 1999n;
  state.regime.delayBps = 400n;
  state.budget.impactBps = 450n;
  return state;
}

describe('Smart v22 repeats at the two-day low', () => {
  const left = 60 * 3600000 + 1;
  const threshold = fees / 4n;

  it('requires both gain checks, a falling market, more than 60 hours left and the new approval', () => {
    const { support, regime, bid } = decline();
    const eligible = bid(threshold, left);
    expect(bid(threshold - 1n, left)).toBeGreaterThan(eligible);
    expect(bid(threshold, left - 1)).toBeGreaterThan(eligible);
    expect(decline('smart-v21').bid(threshold, left)).toBeGreaterThan(eligible);
    const delay = order / 25n;
    expect(bid(delay - 1n, left, unit / 10n)).toBeGreaterThan(bid(delay, left, unit / 10n));
    regime.trendBps = 0n;
    expect(bid(threshold, left)).toBeGreaterThan(eligible);
    regime.trendBps = -1n;
    support.pullback!.low--;
    expect(bid(threshold, left)).toBeGreaterThan(eligible);
  });

  it('reserves half the downside at the weaker support and the full downside at the weekly high without credit', () => {
    const { support, history, bid } = decline();
    expect(bid(threshold, left)).toBe(required(support.events!.quartile, 0n, 185n, 1000n));
    support.sustained.day = (105n * price) / 100n;
    expect(bid(threshold, left)).toBe(required(support.sustained.day, 0n, 185n, 1000n));
    history.high = (115n * price) / 100n;
    expect(bid(order, left)).toBe(required(history.high, 0n, 185n, 1999n));
  });

  it('caps maximum impact, downside and delay independently', () => {
    const { regime, budget, bid } = decline();
    regime.tailBps = 2000n;
    const eligible = bid(order, left);
    regime.tailBps++;
    expect(bid(order, left)).toBeGreaterThan(eligible);
    regime.tailBps--;
    regime.delayBps++;
    expect(bid(order, left)).toBeGreaterThan(eligible);
    regime.delayBps--;
    budget.impactBps++;
    expect(bid(order, left)).toBeGreaterThan(eligible);
  });
});
