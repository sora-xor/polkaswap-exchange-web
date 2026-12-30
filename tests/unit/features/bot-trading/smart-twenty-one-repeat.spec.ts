// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import { quoteReference } from '@/features/bot-trading/quote-target';
import { resilientBid } from '@/features/bot-trading/resilient-order';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const hour = 3600000;
const unit = 10n ** 18n;
const price = 10n ** 36n;
const order = (12n * unit) / 10n;
const fees = 2n * 100020612589707326n;
const rules = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE)).rules;

/** Price a repeat using independently adjustable sustained highs and quartiles. */
function scenario(policy: 'smart-v20' | 'smart-v21' = 'smart-v21') {
  const prices = Array.from({ length: 168 }, (_, i) => price + (BigInt(167 - i) * price) / 2000n);
  const ref = quoteReference(prices, rules, policy, false);
  const support = ref.smart!.support!;
  const history = ref.momentum!.recovery!;
  support.events = { median: price, quartile: (140n * price) / 100n, falling: true };
  support.sustained.day = (110n * price) / 100n;
  support.sustained.second = (150n * price) / 100n;
  history.quartile = support.events.quartile;
  history.high = (165n * price) / 100n;
  const budget = { peak: 10n * unit, cash: 10n * unit, impactBps: 400n, limitBps: 500n, costBps: 221n };
  const regime = { trendBps: -1000n, tailBps: 500n, delayBps: 150n };
  const signal = { minimum: 5n * unit, recovery: 5n * unit };
  const bid = (gain: bigint, left = 120 * hour + 1) =>
    resilientBid({ ...ref, budget, regime }, left, 18, order, 2n * unit, 3n * unit, fees, signal, gain).minimum;
  return { bid, budget, regime, support, history };
}

/** Round projected cost up in DAI, then round the settled XOR credit down. */
function hurdle(price36: bigint, impact: bigint, shock: bigint, credit = 0n) {
  const rate = price36 * (10000n - impact - 111n - shock);
  const full = ((order + fees) * price * 10000n + rate - 1n) / rate;
  return full - (full * credit) / (order + fees);
}

describe('Smart v21 repeats with settled gains', () => {
  it('uses at most both fixed fees at the weaker high, only at the low with more than five days left', () => {
    const { bid, support } = scenario();
    const gain = fees / 2n;
    const ordinary = scenario('smart-v20').bid(gain);
    expect(bid(gain)).toBe(hurdle(support.sustained.day, 164n, 150n, gain));
    expect(bid(order)).toBe(hurdle(support.sustained.day, 164n, 150n, fees));
    expect(bid(gain)).toBeLessThan(ordinary);
    expect(bid(gain - 1n)).toBeGreaterThan(bid(gain));
    expect(bid(gain, 120 * hour)).toBe(ordinary);
    support.pullback!.low--;
    expect(bid(gain)).toBeGreaterThanOrEqual(ordinary);
  });

  it('charges the entire downside at the weaker quartile and enforces the calm-market limits', () => {
    const { bid, regime, budget, history } = scenario();
    const gain = fees / 2n;
    history.quartile = (116n * price) / 100n;
    const calm = bid(gain);
    expect(calm).toBe(hurdle(history.quartile, 164n, 500n));
    regime.tailBps++;
    expect(bid(gain)).toBeGreaterThan(calm);
    regime.tailBps--;
    regime.delayBps++;
    expect(bid(gain)).toBeGreaterThan(calm);
    regime.delayBps--;
    budget.impactBps++;
    expect(bid(gain)).toBeGreaterThan(calm);
  });

  it('requires both quartiles to agree, a gain covering twice the delay and an independent weekly recovery', () => {
    const { bid, regime, budget, support, history } = scenario();
    budget.impactBps = 350n;
    regime.tailBps = 1750n;
    regime.delayBps = 400n;
    support.pullback!.low--;
    history.quartile = (110n * price) / 100n;
    support.events!.quartile = (99n * history.quartile) / 100n;
    support.sustained.day = (118n * price) / 100n;
    const gain = (2n * order) / 25n;
    const aligned = bid(gain);
    expect(aligned).toBe(hurdle(support.sustained.day, 144n, 400n, gain / 8n));
    expect(bid(gain - 1n)).toBeGreaterThan(aligned);
    expect(bid(order / 4n)).toBeGreaterThan(aligned);
    expect(bid(gain, 120 * hour)).toBeGreaterThan(aligned);
    support.events!.quartile--;
    expect(bid(gain)).toBeGreaterThan(aligned);
    support.events!.quartile++;
    history.high = (125n * price) / 100n;
    expect(bid(gain)).toBeGreaterThan(aligned);
  });

  it('shortens the wait only with 25% coverage, low delay and a new approval', () => {
    const { bid, regime } = scenario();
    const gain = order / 4n;
    regime.delayBps = 200n;
    const left = 72 * hour + 1;
    const shorter = bid(gain, left);
    expect(bid(gain - 1n, left)).toBeGreaterThan(shorter);
    expect(bid(gain, left - 1)).toBeGreaterThan(shorter);
    expect(scenario('smart-v20').bid(gain, left)).toBeGreaterThan(shorter);
    regime.delayBps++;
    expect(bid(gain, left)).toBeGreaterThan(shorter);
  });
});
