import { describe, expect, it } from 'vitest';
import {
  PAIR_EXIT_BPS,
  PAIR_IMPACT_BPS,
  PAIR_MARGIN_BPS,
  PAIR_POOL_SHARE_BPS,
  PAIR_WINDOW,
  decidePair,
  pairAverage,
  pairBuy,
  pairExitCap,
  pairFeesAhead,
  pairOrder,
  pairPoolAt,
  pairPrice,
  pairRecovery,
  pairRoot,
  pairSaleImpact,
  pairSell,
  pairTarget,
  paysForLot,
  planPairEntry,
  type PairPool,
} from '@/features/bot-trading/pair-rule';

const XOR = 10n ** 18n;
const costs = { buyFee: XOR / 10n, sellFee: XOR / 10n, slippageBps: 50n };
/** The XOR/DAI pool of September 2026, in rounded reserves. */
const pool: PairPool = { xor: 80n * XOR, token: 430n * XOR };
/** An average that is `percent` above the pool's price now. */
const above = (percent: bigint, base = pool) => (pairPrice(base) * (100n + percent)) / 100n;

describe('Smart pair rule', () => {
  it('takes exact integer square roots', () => {
    for (const value of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 36n, 10n ** 36n - 1n, (1n << 200n) + 12_345n]) {
      const root = pairRoot(value);
      expect(root * root <= value && (root + 1n) * (root + 1n) > value).toBe(true);
    }
    expect(() => pairRoot(-1n)).toThrow('bots.errors.amount');
  });

  it('averages only the last 48 closes and refuses a short or invalid history', () => {
    const closes = Array.from({ length: PAIR_WINDOW }, (_, index) => BigInt(index + 1));
    expect(pairAverage(closes.slice(1))).toBeUndefined();
    expect(pairAverage(closes)).toBe(24n);
    expect(pairAverage([10n ** 30n, ...closes])).toBe(24n);
    expect(() => pairAverage([...closes.slice(1), 0n])).toThrow('bots.errors.history');
  });

  it('charges the pool fee on the XOR side of both swaps and rounds against the bot', () => {
    const tokens = pairBuy(pool, 2n * XOR);
    const net = (2n * XOR * 9_940n) / 10_000n;
    expect(tokens).toBe((pool.token * net) / (pool.xor + net));
    const back = pairSell({ xor: pool.xor + net, token: pool.token - tokens }, tokens);
    // Reversing the swap at once returns the input less two pool fees.
    expect(back < (net * 9_941n) / 10_000n && back > (net * 9_939n) / 10_000n).toBe(true);
    expect([pairBuy(pool, 0n), pairSell(pool, 0n)]).toEqual([0n, 0n]);
    expect(() => pairBuy({ xor: 0n, token: 1n }, 1n)).toThrow('bots.errors.quote');
  });

  it('moves a pool to another price without changing its liquidity', () => {
    const moved = pairPoolAt(pool, above(44n));
    const drift = pairPrice(moved) - above(44n);
    expect((drift < 0n ? -drift : drift) * 10n ** 15n < above(44n)).toBe(true);
    const before = pool.xor * pool.token;
    const after = moved.xor * moved.token;
    expect((before > after ? before - after : after - before) * 10n ** 15n < before).toBe(true);
    // 1.44 is the square of 1.2, and the result is rounded down.
    expect(moved.xor <= 96n * XOR && moved.xor > 96n * XOR - 1_000n).toBe(true);
  });

  it('sizes the order that earns most, as a search over all sizes finds it', () => {
    for (const percent of [8n, 15n, 25n, 40n, 80n]) {
      const average = above(percent);
      const recovered = pairPoolAt(pool, average);
      const profit = (input: bigint) => pairSell(recovered, pairBuy(pool, input)) - input;
      const best = pairOrder(pool, average);
      const step = XOR / 100n;
      let searched = step;
      for (let input = step; input <= 40n * XOR; input += step) if (profit(input) > profit(searched)) searched = input;
      expect(best >= searched - step && best <= searched + step).toBe(true);
    }
  });

  it('grows the order with the dip and with the depth of the pool', () => {
    expect(pairOrder(pool, above(10n)) < pairOrder(pool, above(20n))).toBe(true);
    const deep = { xor: pool.xor * 3n, token: pool.token * 3n };
    const ratio = Number((pairOrder(deep, above(20n, deep)) * 1_000n) / pairOrder(pool, above(20n)));
    expect(ratio).toBeGreaterThanOrEqual(2_999);
    expect(ratio).toBeLessThanOrEqual(3_001);
  });

  it('asks for nothing at or above the average, or for a dip that only pays the pool fees', () => {
    expect(pairOrder(pool, pairPrice(pool))).toBe(0n);
    expect(pairOrder(pool, above(-5n))).toBe(0n);
    expect(pairOrder(pool, above(1n))).toBe(0n);
  });

  it('buys only when a return to the average pays for the whole round trip', () => {
    expect(planPairEntry(pool, above(10n), 8n * XOR, costs)).toBeNull();
    const plan = planPairEntry(pool, above(35n), 8n * XOR, costs)!;
    expect(plan.order % (XOR / 100n)).toBe(0n);
    expect(plan.recovered >= pairTarget(plan.order, costs.buyFee)).toBe(true);
    expect(plan.minimumTokens).toBe((pairBuy(pool, plan.order) * 9_950n) / 10_000n);
    expect(plan.recovered).toBe(pairRecovery(pool, above(35n), plan.minimumTokens, costs));
    // The same dip in a shallow pool cannot carry the fixed network fees.
    expect(planPairEntry({ xor: 20n * XOR, token: 100n * XOR }, undefined, 8n * XOR, costs)).toBeNull();
    const shallow = { xor: 20n * XOR, token: 100n * XOR };
    expect(planPairEntry(shallow, above(35n, shallow), 8n * XOR, costs)).toBeNull();
  });

  it('keeps every order within the spendable XOR and its share of the pool', () => {
    expect(planPairEntry(pool, above(60n), 3n * XOR, costs)!.order).toBe(3n * XOR);
    const huge = planPairEntry(pool, above(300n), 100n * XOR, costs)!;
    expect(huge.order <= (pool.xor * PAIR_POOL_SHARE_BPS) / 10_000n).toBe(true);
    expect(planPairEntry(pool, above(60n), XOR - 1n, costs)).toBeNull();
  });

  it('never buys more than the pool can take back at the average', () => {
    // 12% of a shallow pool is too much after a deep fall: at the average the pool holds far fewer tokens.
    const shallow = { xor: 60n * XOR, token: 300n * XOR };
    const average = above(200n, shallow);
    const back = pairPoolAt(shallow, average);
    const cap = pairExitCap(shallow, average);
    expect(pairSaleImpact(back, pairBuy(shallow, cap))).toBe(PAIR_EXIT_BPS);
    expect(pairSaleImpact(back, pairBuy(shallow, (cap * 101n) / 100n)) > PAIR_EXIT_BPS).toBe(true);
    expect(
      pairSaleImpact(back, pairBuy(shallow, (shallow.xor * PAIR_POOL_SHARE_BPS) / 10_000n)) > PAIR_IMPACT_BPS
    ).toBe(true);
    const { order, minimumTokens } = planPairEntry(shallow, average, 8n * XOR, costs)!;
    expect(order <= cap && order > cap - XOR / 100n).toBe(true);
    const lot = { tokens: minimumTokens, principal: order, buyFee: costs.buyFee };
    expect(decidePair(pairPoolAt(shallow, average + average / 10n ** 12n), average, lot, 0n, costs)?.side).toBe('sell');
    // Far above its average a pool asks for nothing, and the cap has no meaning there.
    expect(planPairEntry(pool, pairPrice(pool) / 100n, 8n * XOR, costs)).toBeNull();
    // An ordinary dip stays below that size.
    expect(pairExitCap(pool, above(35n)) > (pool.xor * PAIR_POOL_SHARE_BPS) / 10_000n).toBe(true);
  });

  it('keeps the fees of a sale and of one failed sale back before a purchase', () => {
    expect(pairFeesAhead({ buyFee: 3n, sellFee: 5n }, false)).toBe(13n);
    expect(pairFeesAhead({ buyFee: 3n, sellFee: 5n }, true)).toBe(5n);
  });

  it('refuses invalid costs instead of trading at a free or negative price', () => {
    for (const bad of [
      { ...costs, buyFee: -1n },
      { ...costs, sellFee: -1n },
      { ...costs, slippageBps: 10_000n },
    ])
      expect(() => planPairEntry(pool, above(35n), 8n * XOR, bad)).toThrow('bots.errors.policy');
  });

  it('accepts a sale only for a gain after every fee, including failed attempts', () => {
    const lot = { principal: 4n * XOR, buyFee: XOR / 10n };
    const target = pairTarget(lot.principal, lot.buyFee);
    expect(target).toBe((41n * XOR * (10_000n + PAIR_MARGIN_BPS)) / 100_000n);
    const output = target + costs.sellFee;
    expect(paysForLot(lot, output, costs.sellFee)).toBe(true);
    expect(paysForLot(lot, output - 1n, costs.sellFee)).toBe(false);
    const failed = { ...lot, failedFees: XOR / 5n };
    expect(paysForLot(failed, output, costs.sellFee)).toBe(false);
    expect(paysForLot(failed, output + (XOR * 206n) / 1_000n, costs.sellFee)).toBe(true);
    expect(() => pairTarget(0n, 1n)).toThrow('bots.errors.amount');
  });

  describe('decision', () => {
    const average = above(35n);
    const plan = planPairEntry(pool, average, 8n * XOR, costs)!;
    const lot = { tokens: plan.minimumTokens, principal: plan.order, buyFee: costs.buyFee };

    it('plans the same purchase as the sizing does, and none without spendable XOR or an average', () => {
      expect(decidePair(pool, average, null, 8n * XOR, costs)).toEqual({ side: 'buy', entry: plan });
      expect(decidePair(pool, average, null, 0n, costs)).toBeNull();
      expect(decidePair(pool, undefined, null, 8n * XOR, costs)).toBeNull();
    });

    it('sells the whole position at the average and holds it below', () => {
      const back = pairPoolAt(pool, average + average / 10n ** 12n);
      const sale = decidePair(back, average, lot, 0n, costs);
      expect(sale).toEqual({ side: 'sell', minimum: (pairSell(back, lot.tokens) * 9_950n) / 10_000n });
      expect(decidePair(pairPoolAt(pool, (average * 99n) / 100n), average, lot, 0n, costs)).toBeNull();
      expect(decidePair(back, undefined, lot, 0n, costs)).toBeNull();
      // The average can fall to the pool. That alone never sells at a loss.
      expect(decidePair(pool, pairPrice(pool), lot, 0n, costs)).toBeNull();
    });

    it('never buys again while it holds a position', () => {
      expect(decidePair(pool, average, lot, 8n * XOR, costs)).toBeNull();
    });

    it('waits when the pool has become too shallow for the sale', () => {
      const back = pairPoolAt(pool, above(80n));
      expect(decidePair(back, average, lot, 0n, costs)?.side).toBe('sell');
      const drained = { xor: back.xor / 6n, token: back.token / 6n };
      expect(pairSaleImpact(drained, lot.tokens) > PAIR_IMPACT_BPS).toBe(true);
      expect(decidePair(drained, average, { ...lot, principal: XOR / 10n }, 0n, costs)).toBeNull();
    });

    it('rounds the impact of a sale up and rejects an empty position', () => {
      expect(pairSaleImpact({ xor: 1n, token: 9n }, 1n)).toBe(1_000n);
      expect(pairSaleImpact({ xor: 1n, token: 10n }, 1n)).toBe(910n);
      expect(() => decidePair(pool, average, { ...lot, tokens: 0n }, 0n, costs)).toThrow('bots.errors.amount');
    });
  });
});
