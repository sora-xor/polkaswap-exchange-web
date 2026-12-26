// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { smartIntrahour } from '../../../../scripts/bots/smart-intrahour';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import timing from '../../../fixtures/bot-trading/xorDaiSmartTiming20261216.json';
import advance from '../../../fixtures/bot-trading/xorDaiSmartSix20261216.json';
import next from '../../../fixtures/bot-trading/xorDaiSmartEight20261216.json';
import forward from '../../../fixtures/bot-trading/xorDaiSmartNine20261216.json';
import sixth from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const units = (value: string) => BigInt(toCodec(value, 18));
const percent = units('100');
const { fees } = advance;
const buyKeep = percent - units(fees.swapFeePercent);
const sellKeep = percent - units(fees.sellSwapFeePercent);
const network = BigInt(fees.networkFeeCodec) + BigInt(fees.sellNetworkFeeCodec);
const perSwap = network / 2n;
const maximum = units('3');
const slippedKeep = percent - units('0.5');
const { latest } = comparisonPanels('smart-six');
const quarter = 900_000;
const first = latest.timestamps.length - 168;
const start = latest.timestamps[first];
const { pools } = smartIntrahour(15, timing.quarter, advance.quarter);
type Pool = readonly [bigint, bigint];

/** Combine all four execution offsets after each of the 167 eligible hourly signals. */
const week = Array.from({ length: 167 * 4 }, (_, index) => {
  const pair = pools.get(start + (index + 1) * quarter);
  if (!pair) throw new Error('Missing quarter-hour pool');
  return pair;
});

/**
 * Ignore intermediate rounding to overestimate the payout from the two monotone XYK swaps.
 * For any real principal z > 0, proceeds are a*z/(d+b*z). Paying both network fees F
 * leaves positive profit only if b*z² - (a-d-b*F)*z + d*F < 0. The minimum must be
 * at a positive z and the discriminant strictly positive. If the vertex lies past a
 * supplied principal cap, the polynomial must instead be negative at the cap.
 */
function possible([x, t]: Pool, [sellX, sellT]: Pool, keep: bigint, totalFee: bigint, cap?: bigint): boolean {
  const retained = buyKeep * keep;
  const scale = percent * percent;
  const a = retained * sellKeep * keep * t * sellX;
  const d = scale * scale * x * sellT;
  const b = scale * (percent * buyKeep * sellT + retained * t);
  const linear = a - d - b * totalFee;
  if (cap !== undefined && linear > 2n * b * cap) return cap * (linear - b * cap) > d * totalFee;
  return linear > 0n && linear * linear > 4n * b * d * totalFee;
}

/** Floor each step. For a second purchase, put the first purchase's net XOR ahead of it. */
function purchase([x, t]: Pool, principal: bigint, keep: bigint, previous = 0n): bigint {
  const spent = (previous * buyKeep) / percent;
  const tokens = (x * t) / (x + spent);
  const net = (principal * buyKeep) / percent;
  return (((net * tokens) / (x + spent + net)) * keep) / percent;
}

/** Apply the replay's prior-sale depletion before the new payout, pool fee and haircut. */
function liquidation([x, t]: Pool, dai: bigint, keep: bigint, sold = 0n): bigint {
  const xor = (x * t) / (t + sold);
  const gross = (dai * xor) / (t + sold + dai);
  return (((gross * sellKeep) / percent) * keep) / percent;
}

/** Independently witness a profitable pair at the reviewed maximum using every replay floor. */
function gain(entry: Pool, exit: Pool, keep: bigint): bigint {
  return liquidation(exit, purchase(entry, maximum, keep), keep) - maximum - network;
}

/**
 * Hindsight bound for non-overlapping, whole-lot round trips on the sampled reserves.
 * Replacing any first profitable interval by the earliest finishing one leaves at least
 * as many later opportunities. Enforce a new timestamp after each sale. Ignore signals,
 * impact limits, session cutoffs and capital constraints. Splits and overlapping lots
 * are outside this calculation.
 */
function countProfitableTrips(prices: Pool[], keep: bigint, totalFee = network, cap?: bigint, gap = 1): number {
  let startAt = 0;
  let count = 0;
  for (let sell = gap; sell < prices.length; sell++) {
    for (let buy = startAt; buy <= sell - gap; buy++) {
      if (!possible(prices[buy], prices[sell], keep, totalFee, cap)) continue;
      if (totalFee === network) expect(gain(prices[buy], prices[sell], keep)).toBeGreaterThan(0n);
      count++;
      startAt = sell + gap;
      break;
    }
  }
  return count;
}

/**
 * Find the largest equal fee per leg allowing four pairs in the continuous-size relaxation.
 * Higher fees can only remove intervals. No profitable trip fits inside a constant reserve
 * run, so keep up to two timestamps per run for a sale followed by another purchase.
 * Recheck the exact boundary against every observation below.
 */
function fourthPairFeeCeiling(prices: Pool[], keep: bigint): bigint {
  const runs = prices.filter((pool, i) => pool !== prices[i - 1] || pool !== prices[i - 2]);
  let low = 0n;
  let high = network / 2n;
  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    if (countProfitableTrips(runs, keep, 2n * mid) >= 4) low = mid;
    else high = mid;
  }
  return low;
}

/**
 * With cumulative input u ahead of a fill, marginal output is xy/(x+u)². After
 * taking positive square roots, comparison reduces to a linear inequality in u.
 * Dominance at both endpoints therefore bounds the sum of both depleted fills.
 */
function dominates(a: Pool, b: Pool, limit: bigint, sale: boolean): boolean {
  const [x, y] = sale ? [a[1], a[0]] : a;
  const [v, w] = sale ? [b[1], b[0]] : b;
  return [0n, limit].every((u) => x * y * (v + u) ** 2n >= v * w * (x + u) ** 2n);
}

/**
 * Screen three distinct hourly fills on a single lot with a 3 XOR aggregate cap.
 * Both portions must profit after sharing the common swap's cost in proportion to DAI.
 * Each alone must therefore cover at least its own fee on fresh curves. For split sales,
 * buying a fraction of the principal alone gets at least that fraction of the tokens by
 * concavity. For split buys, selling one portion alone gets at least its share of gross XOR.
 * The better marginal curve must also allow the whole principal to cover all three fees.
 * Keep a second fill within a constant reserve run only if it spans two hours.
 */
function splitCandidates(hourly: Pool[], side: 'buy' | 'sell'): [number, number, number][] {
  // An unchanged hourly curve can cross the boundary of two separate captures.
  const repeated = (i: number) => i < hourly.length && hourly[i].every((v, j) => v === hourly[i - 1]?.[j]);
  const starts = hourly.flatMap((_, i) => (repeated(i) ? [] : [i]));
  const sale = side === 'sell';
  const candidates: [number, number, number][] = [];
  for (const first of starts) {
    for (const last of starts) {
      if (first >= last || !possible(hourly[first], hourly[last], slippedKeep, perSwap, maximum)) continue;
      for (const middle of starts) {
        const [left, right] = sale ? [middle, last] : [first, middle];
        const [buy, sell] = sale ? [first, middle] : [middle, last];
        if (left > right || buy >= sell || (left === right && !repeated(left + 1))) continue;
        if (!possible(hourly[buy], hourly[sell], slippedKeep, perSwap, maximum)) continue;
        const limit = sale ? purchase(hourly[first], maximum, slippedKeep) : maximum;
        const a = hourly[left];
        const b = hourly[right];
        const best = dominates(a, b, limit, sale) ? a : b;
        if (best === b && !dominates(b, a, limit, sale)) throw new Error('Crossing marginal curves');
        if (possible(sale ? hourly[first] : best, sale ? best : hourly[last], slippedKeep, 3n * perSwap, maximum))
          candidates.push([first, middle, last]);
      }
    }
  }
  return candidates;
}

/**
 * Bound both receipts for every pair of integer principals without sampling order sizes.
 * Over each rectangle, maximize total proceeds, then each portion's share independently.
 * Discard the rectangle if even these optimistic bounds cannot recover both principals
 * and their fees. Otherwise halve its longer axis until reaching a single pair.
 */
function mayProfitOnBothBuys(first: Pool, second: Pool, exit: Pool): boolean {
  function visit(lowA: bigint, highA: bigint, lowB: bigint, highB: bigint): boolean {
    if (lowA + lowB > maximum) return false;
    const minA = purchase(first, lowA, slippedKeep);
    const maxA = purchase(first, highA, slippedKeep);
    const minB = purchase(second, lowB, slippedKeep, highA);
    const maxB = purchase(second, highB, slippedKeep, lowA);
    const proceeds = liquidation(exit, maxA + maxB, slippedKeep) - perSwap;
    if (
      proceeds <= lowA + lowB + network ||
      proceeds * maxA <= (lowA + perSwap) * (maxA + minB) ||
      proceeds * maxB <= (lowB + perSwap) * (maxB + minA)
    )
      return false;
    if (highA === lowA && highB === lowB) return true;
    if (highA - lowA > highB - lowB) {
      const mid = (lowA + highA) / 2n;
      return visit(lowA, mid, lowB, highB) || visit(mid + 1n, highA, lowB, highB);
    }
    const mid = (lowB + highB) / 2n;
    return visit(lowA, highA, lowB, mid) || visit(lowA, highA, mid + 1n, highB);
  }
  return visit(1n, maximum, 1n, maximum);
}

describe('XOR/DAI whole-lot profit ceiling for the 168 closes ending 16 December 2026 at 03 UTC', () => {
  it('matches every hourly pool, the final block and both directional fee observations', () => {
    expect(start).toBe(Date.UTC(2026, 11, 9, 4));
    expect(latest.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, 3));
    expect(advance.quarter.endAt).toBe(advance.close.timestamp);
    expect(advance.quarter.lastBlock).toBe(advance.close.blockHash);
    expect(fees.genesisHash).toBe(advance.quarter.genesisHash);
    expect(fees.denominator).toBe(advance.quarter.denominator);
    expect(fees.assetOutAddress).toBe(latest.asset.address);
    expect(fees.amountIn).toBe('3');
    expect(fees.blockNumber).toBeGreaterThanOrEqual(advance.close.blockHeight);
    expect(fees.finalizedAt).toBeGreaterThanOrEqual(advance.close.timestamp);
    expect(fees.finalizedAt).toBeLessThanOrEqual(fees.queriedAt);
    expect(fees.queriedAt - advance.close.timestamp).toBeLessThan(300_000);
    expect(BigInt(fees.networkFeeCodec)).toBe(units(fees.networkFeeXor));
    expect(BigInt(fees.sellNetworkFeeCodec)).toBe(units(fees.sellNetworkFeeXor));
    expect(network).toBe(200_041_225_179_414_652n);
    expect(percent - buyKeep).toBe(600_000_000_000_000_000n);
    expect(percent - sellKeep).toBe(600_000_000_000_000_018n);
    for (let i = first; i < latest.timestamps.length; i++) {
      expect(pools.get(latest.timestamps[i])).toEqual([latest.xorReserves[i], latest.tokenReserves[i]]);
    }
  });

  it.each([
    [15, 3, 3],
    [30, 2, 3],
    [45, 1, 2],
    [60, 3, 3],
    [120, 3, 3],
  ] as const)('bounds profitable trips at a fixed %i-minute delay', (minutes, slipped, ideal) => {
    const prices = week.filter((_, index) => index >= minutes / 15 - 1 && (index + 1) % 4 === (minutes / 15) % 4);
    expect(prices).toHaveLength(minutes === 120 ? 166 : 167);
    expect(countProfitableTrips(prices, percent - units('0.5'))).toBe(slipped);
    expect(countProfitableTrips(prices, percent)).toBe(ideal);
  });

  it('allows at most three profitable pairs even when each leg can use any captured quarter hour', () => {
    expect(countProfitableTrips(week, percent - units('0.5'))).toBe(3);
    expect(countProfitableTrips(week, percent)).toBe(3);
  });
});

describe.each([
  ['04', 'smart-eight', next],
  ['05', 'smart-nine-forward', forward],
  ['06', 'smart-ten-forward', sixth],
] as const)('XOR/DAI profit bounds for the 168 closes ending 16 December 2026 at %s UTC', (hour, panel, capture) => {
  const { latest: market } = comparisonPanels(panel);
  const { pools: extended } = smartIntrahour(
    15,
    timing.quarter,
    advance.quarter,
    next.quarter,
    ...(panel === 'smart-eight' ? [] : [forward.quarter]),
    ...(panel === 'smart-ten-forward' ? [sixth.quarter] : [])
  );
  const firstClose = market.timestamps.at(-168)!;
  const prices = Array.from({ length: 167 * 4 }, (_, index) => {
    const pair = extended.get(firstClose + (index + 1) * quarter);
    if (!pair) throw new Error('Missing quarter-hour pool');
    return pair;
  });
  const hourly = prices.filter((_, i) => i % 4 === 3);

  it('matches the new hourly panel and uses the same measured costs in both directions', () => {
    expect(firstClose).toBe(Date.UTC(2026, 11, 9, Number(hour) + 1));
    expect(market.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 16, Number(hour)));
    expect(capture.close.timestamp).toBe(market.timestamps.at(-1));
    expect(capture.finalizedHeight).toBeGreaterThan(capture.close.blockHeight);
    expect(capture.close.blockTime).toBeLessThanOrEqual(capture.close.timestamp);
    expect(capture.close.nextBlockTime).toBeGreaterThan(capture.close.timestamp);
    expect(capture.quarter.endAt).toBe(capture.close.timestamp);
    expect(capture.quarter.lastBlock).toBe(capture.close.blockHash);
    expect(capture.fees.genesisHash).toBe(capture.quarter.genesisHash);
    expect(capture.fees.denominator).toBe(capture.quarter.denominator);
    expect(capture.fees.assetOutAddress).toBe(market.asset.address);
    expect(capture.fees.amountIn).toBe('3');
    expect(capture.fees.blockNumber).toBeGreaterThanOrEqual(capture.close.blockHeight);
    expect(capture.fees.finalizedAt).toBeGreaterThanOrEqual(capture.close.timestamp);
    expect(capture.fees.finalizedAt).toBeLessThanOrEqual(capture.fees.queriedAt);
    expect(capture.fees.queriedAt - capture.fees.finalizedAt).toBeLessThan(300_000);
    expect(BigInt(capture.fees.networkFeeCodec)).toBe(units(capture.fees.networkFeeXor));
    expect(BigInt(capture.fees.sellNetworkFeeCodec)).toBe(units(capture.fees.sellNetworkFeeXor));
    expect(BigInt(capture.fees.networkFeeCodec)).toBe(network / 2n);
    expect(BigInt(capture.fees.sellNetworkFeeCodec)).toBe(network / 2n);
    expect(percent - units(capture.fees.swapFeePercent)).toBe(buyKeep);
    expect(percent - units(capture.fees.sellSwapFeePercent)).toBe(sellKeep);
    for (let i = market.timestamps.length - 168; i < market.timestamps.length; i++) {
      expect(extended.get(market.timestamps[i])).toEqual([market.xorReserves[i], market.tokenReserves[i]]);
    }
  });

  it.each([
    [15, 3],
    [30, 2],
    [45, 1],
    [60, 3],
    [120, 3],
  ] as const)('bounds whole pairs up to 3 XOR at %i minutes and 0.5%% slippage per swap', (minutes, count) => {
    const offset = minutes / 15 - 1;
    const samples = prices.filter((_, i) => i >= offset && (i - offset) % 4 === 0);
    const gap = minutes === 120 ? 2 : 1;
    expect(samples).toHaveLength(168 - gap);
    expect(countProfitableTrips(samples, slippedKeep, network, maximum, gap)).toBe(count);
  });

  it('cannot cover both hourly sale portions after proportional cost, depletion and three fees', () => {
    const candidates = splitCandidates(hourly, 'sell');
    expect(candidates).toHaveLength(1);
    const [i, j, k] = candidates[0];
    expect([i, j, k].map((n) => firstClose + (n + 1) * 4 * quarter)).toEqual([
      Date.UTC(2026, 11, 14, 18),
      Date.UTC(2026, 11, 15, 17),
      Date.UTC(2026, 11, 15, 18),
    ]);
    expect(possible(hourly[i], hourly[j], slippedKeep, 3n * perSwap, units('2.15'))).toBe(false);
    // With the first portion ahead of it, the remainder receives no more XOR per DAI
    // than a full sale on the late curve. Even the full lot cannot afford two fees.
    expect(possible(hourly[i], hourly[k], slippedKeep, network, maximum)).toBe(false);
    const dai = purchase(hourly[i], maximum, slippedKeep);
    const sold = (2n * dai) / 3n;
    const firstOut = liquidation(hourly[j], sold, slippedKeep);
    const remainder = liquidation(hourly[k], dai - sold, slippedKeep, sold);
    expect((firstOut - perSwap) * dai).toBeGreaterThan((maximum + perSwap) * sold);
    expect(firstOut + remainder - maximum - 3n * perSwap).toBe(-2_664_559_793_399_729n);
  });

  it('cannot profit on both hourly buys sharing a sale pro rata after prior buy depletion', () => {
    const candidates = splitCandidates(hourly, 'buy');
    expect(candidates).toHaveLength(5);
    for (const [i, j, k] of candidates) {
      expect(mayProfitOnBothBuys(hourly[i], hourly[j], hourly[k])).toBe(false);
    }
  });

  // Counterfactual quarter-hour execution, without Smart's hourly cadence or entry rules.
  // Keep the captured reserves, cumulative sale depletion, allowance for fees and 5% exit limit.
  it.each([
    ['2', [1n, 2n], '0.008548620980666337', '0.084652386180523731'],
    ['3', [5n, 10n, 16n], '0.012607060169830736', '0.164399499832312632'],
  ] as const)(
    'earns less on individually profitable intrahour portions than selling the %s XOR lot at the first opportunity',
    (amount, cumulative, splitNet, wholeNet) => {
      const entry = extended.get(Date.UTC(2026, 11, 14, 18))!;
      const exits = [0, 30, 45].map((minute) => extended.get(Date.UTC(2026, 11, 15, 17, minute))!);
      const principal = units(amount);
      const dai = purchase(entry, principal, slippedKeep);
      let sold = 0n;
      let net = -principal - perSwap;
      for (const [i, weight] of cumulative.entries()) {
        const input = (dai * weight) / cumulative.at(-1)! - sold;
        const payout = liquidation(exits[i], input, slippedKeep, sold);
        expect(100n * input).toBeLessThanOrEqual(5n * (exits[i][1] + sold + input));
        expect((payout - perSwap) * dai).toBeGreaterThan((principal + perSwap) * input);
        net += payout - perSwap;
        sold += input;
      }
      expect(sold).toBe(dai);
      expect(net).toBe(units(splitNet));
      expect(100n * dai).toBeLessThanOrEqual(5n * (exits[0][1] + dai));
      const immediate = liquidation(exits[0], dai, slippedKeep) - principal - network;
      expect(immediate).toBe(units(wholeNet));
      // Even pricing every portion on the best curve cannot earn back one extra fee here.
      expect(exits.every((exit) => dominates(exits[1], exit, dai, true))).toBe(true);
      expect(liquidation(exits[1], dai, slippedKeep) - principal - 3n * perSwap).toBeLessThan(immediate);
    }
  );

  it.each([
    ['0.5', 28_916_350_319_753_508n],
    ['0', 38_946_285_780_942_124n],
  ] as const)(
    'allows at most three pairs across all quarter hours with %s percent slippage and caps a fourth at %s base units per leg',
    (slippage, expected) => {
      const keep = percent - units(slippage);
      expect(countProfitableTrips(prices, keep)).toBe(3);
      expect(countProfitableTrips(prices, keep, network, maximum)).toBe(3);
      const perLeg = fourthPairFeeCeiling(prices, keep);
      expect(perLeg).toBe(expected);
      // At hypothetical fees this is only an upper bound. A rounded fill need not exist.
      // The reviewed 3 XOR cap still permits the same continuous-size boundary.
      expect(countProfitableTrips(prices, keep, 2n * perLeg, maximum)).toBe(4);
      expect(countProfitableTrips(prices, keep, 2n * (perLeg + 1n))).toBe(3);
    }
  );
});
