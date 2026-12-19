// @vitest-environment node
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { replayQuantCandidate } from '@/features/bot-trading/quant-loop';
import { defaultStudioState, STUDIO_SMART_RECIPE, studioCandidate } from '@/features/bot-trading/quant-studio';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import quarters from '../../../fixtures/bot-trading/xorDaiQuarterHourly20261215.json';
import lastHour from '../../../fixtures/bot-trading/xorDaiSmart20261215.json';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { capturedMarket, smartMarket, smartRiskMarket } from './quant-hourly-market';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const XOR = 10n ** 18n;
const INITIAL = 10n * XOR;
const MAX_ORDER = 3n * XOR;
const BUY_FEE = BigInt(fees.networkFeeCodec);
const SELL_FEE = BigInt(fees.sellNetworkFeeCodec);
const BOTH_FEES = BUY_FEE + SELL_FEE;
const MAX_TRIPS = 9;
const FORTNIGHT = 14 * 24;
type Pool = { x: bigint; y: bigint };
type Curve = { a: bigint; b: bigint; d: bigint };

/**
 * Relax intermediate floors in the fixed historical XYK replay. Each leg
 * retains 99.4% on the XOR side and 99.5% of its output after slippage.
 * Monotonicity in the previous leg's output makes a*z/(d+b*z) an upper
 * bound on XOR proceeds before network fees. Better live fills are outside
 * this model, as are prices between the observed boundaries.
 */
function curve(buy: Pool, sell: Pool): Curve {
  const retain = 994n * 995n;
  return {
    a: retain * retain * sell.x * buy.y,
    b: 1_000_000n * (994_000n * sell.y + retain * buy.y),
    d: 1_000_000_000_000n * buy.x * sell.y,
  };
}

/**
 * Relax the peak to pre-buy cash and allow liquidation even when routing limits
 * would block it. Every held close must pass. The feasible sizes form a prefix:
 * the loss is the smaller of z + buy fee and z + both fees - proceeds(z).
 * Both functions are convex and include zero in their sublevel sets at these
 * allowances. The floor cannot change feasibility for integer z and allowance.
 */
function sizeLimit({ a, b, d }: Curve, cap: bigint, allowance: bigint): bigint {
  if (cap + BUY_FEE <= allowance) return cap;
  const fits = (z: bigint) => {
    const proceeds = (a * z) / (d + b * z);
    return z + BUY_FEE - (proceeds > SELL_FEE ? proceeds - SELL_FEE : 0n) <= allowance;
  };
  if (fits(cap)) return cap;
  let lo = 0n;
  let hi = cap;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Payout minus stake is concave. When increasing through the cap its best
 * integer upper bound is the final floor there. Otherwise the continuous
 * maximum is (a+d-2*sqrt(a*d))/b. Newton iteration from a+d gives the floor
 * of sqrt(4*a*d), so subtracting that integer can only increase the bound.
 */
function upperProfit({ a, b, d }: Curve, cap: bigint): bigint {
  if (a <= d) return -BOTH_FEES;
  const den = d + b * cap;
  if (a * d >= den * den) return (a * cap) / den - cap - BOTH_FEES;
  const square = 4n * a * d;
  let root = a + d;
  for (;;) {
    const next = (root + square / root) / 2n;
    if (next >= root) return (a + d - root) / b - BOTH_FEES;
    root = next;
  }
}

/**
 * The first close can only signal. Two subsequent identical closes suffice per
 * run: an earlier lot may exit on the first and a new lot enter on the last.
 * A whole trip within a constant run cannot profit after costs. Repeated marks
 * impose the same limit, so removing interior duplicates preserves the bound.
 */
function executionRuns(window: Pool[]) {
  const runs: (Pool & { repeated: boolean })[] = [];
  for (const pool of window.slice(1)) {
    const prior = runs.at(-1);
    if (prior?.x === pool.x && prior.y === pool.y) prior.repeated = true;
    else runs.push({ ...pool, repeated: false });
  }
  return runs;
}

/**
 * Offline hindsight relaxation for exactly k positive, non-overlapping round
 * trips. best[i][k] bounds settled gains before the last close of run i. Higher cash
 * only expands the drawdown allowance. Each buy can choose any size through
 * 3 XOR, ignoring signal, impact, late-entry and profit-target restrictions.
 * Ignoring peaks above pre-buy cash only relaxes the constraint. An unreachable
 * count keeps the -1 sentinel. Sell proceeds enter the next close's state.
 */
function bounds(window: Pool[], basisPoints: bigint, opening = MAX_ORDER): bigint[] {
  const bars = executionRuns(window);
  const best = Array.from({ length: bars.length + 1 }, () => Array<bigint>(MAX_TRIPS + 1).fill(-1n));
  best[0][0] = 0n;
  for (let i = 0; i < bars.length; i++) {
    const prior = best[i];
    for (let k = 0; k <= MAX_TRIPS; k++) {
      if (prior[k] > best[i + 1][k]) best[i + 1][k] = prior[k];
    }
    const allowed = prior.map((gain) => ((INITIAL + gain) * basisPoints) / 10_000n);
    const sizes = prior.map((gain, k) => (gain < 0n ? 0n : k === 0 ? opening : MAX_ORDER));
    for (let j = i; j < bars.length; j++) {
      const payout = curve(bars[i], bars[j]);
      // An exit at the first close of j can fund a later buy in j only if it repeats.
      const after = best[bars[j].repeated ? j : j + 1];
      for (let k = 0; k < MAX_TRIPS; k++) {
        if (!sizes[k]) continue;
        sizes[k] = sizeLimit(payout, sizes[k], allowed[k]);
        if (i === j) continue;
        const profit = upperProfit(payout, sizes[k]);
        if (profit > 0n && prior[k] + profit > after[k + 1]) after[k + 1] = prior[k] + profit;
      }
    }
  }
  return best[bars.length];
}

const pairs = quarters.runs.flatMap(([count, x, y]) => Array.from({ length: Number(count) }, () => [x, y]));
const fine = pairs.map(([x, y]) => ({ x: BigInt(x), y: BigInt(y) }));

it('binds the two hourly windows to the same verified 15-minute reserves and fee budget', () => {
  expect(createHash('sha256').update(JSON.stringify(pairs)).digest('hex')).toBe(quarters.pairsSHA256);
  expect(quarters.stepMs).toBe(900_000);
  expect(quarters.endAt).toBe(Date.UTC(2026, 11, 15, 15));
  expect(quarters.endAt).toBe(quarters.startAt + (pairs.length - 1) * quarters.stepMs);
  expect(quarters.lastBlock).toBe(lastHour.blockHash);
  expect(pairs.at(-1)).toEqual(lastHour.pair);
  expect(pairs).toHaveLength((FORTNIGHT + 1) * 4 + 1);
  expect(9n * BOTH_FEES).toBeLessThanOrEqual(2n * XOR);
  expect(10n * BOTH_FEES).toBeGreaterThan(2n * XOR);
  expect((INITIAL * 346n) / 10_000n).toBeGreaterThan(BOTH_FEES);
});

it('requires a prior close and allows an exit and later re-entry during a repeated run', () => {
  const low = { x: 100n * XOR, y: 500n * XOR };
  const middle = { x: 125n * XOR, y: 400n * XOR };
  const high = { x: 160n * XOR, y: 320n * XOR };
  expect(bounds([low, high], 392n)[1]).toBe(-1n);
  expect(bounds([low, low, middle, high], 392n)[2]).toBe(-1n);
  const twice = bounds([low, low, middle, middle, high], 392n);
  expect(twice[2]).toBeGreaterThan(0n);
  expect(bounds([low, low, middle, middle, middle, middle, high], 392n)).toEqual(twice);
});

it('reduces the size ceiling when a later liquidation mark would exceed the drawdown allowance', () => {
  const opening = { x: 100n * XOR, y: 500n * XOR };
  const allowance = (INITIAL * 346n) / 10_000n;
  const initial = sizeLimit(curve(opening, opening), MAX_ORDER, allowance);
  const trough = curve(opening, { x: 90n * XOR, y: 550n * XOR });
  const limit = sizeLimit(trough, initial, allowance);
  expect(limit).toBeLessThan(initial);
  const loss = (z: bigint) => z + BOTH_FEES - (trough.a * z) / (trough.d + trough.b * z);
  expect(loss(limit)).toBeLessThanOrEqual(allowance);
  expect(loss(limit + 1n)).toBeGreaterThan(allowance);
});

it('bounds exact integer payouts even when marginal profit turns negative inside the cap', () => {
  const buy = { x: 50n * XOR, y: 200n * XOR };
  const sale = { x: 55n * XOR, y: 180n * XOR };
  const payout = curve(buy, sale);
  const { a, b, d } = payout;
  expect(a).toBeGreaterThan(d);
  expect(a * d).toBeLessThan((d + b * MAX_ORDER) ** 2n);
  const upper = upperProfit(payout, MAX_ORDER);
  let best = -BOTH_FEES;
  for (let z = 0n; z <= MAX_ORDER; z += XOR / 1000n) {
    const input = (z * 994n) / 1000n;
    const lot = (((input * buy.y) / (buy.x + input)) * 995n) / 1000n;
    const gross = (lot * sale.x) / (sale.y + lot);
    const gain = (((gross * 994n) / 1000n) * 995n) / 1000n - z - BOTH_FEES;
    if (gain > best) best = gain;
  }
  expect(best).toBeGreaterThan(0n);
  expect(best).toBeLessThanOrEqual(upper);
  expect(upper - best).toBeLessThan(XOR / 10_000_000n);
});

// Gains above 10 XOR in base units for six, seven, eight and nine profitable trips.
// Both rolling windows have the same relaxed optima. The two samples overlap.
const limits = [
  {
    bp: 346n,
    hourly: [1_991_698_061_378_200_073n, 1_757_589_067_342_339_743n, 1_476_647_023_930_821_889n, -1n],
    quarter: [2_195_717_506_071_667_181n, 1_961_222_969_487_733_423n, 1_678_306_170_066_604_684n, -1n],
  },
  {
    bp: 392n,
    hourly: [2_252_282_048_284_811_173n, 2_018_948_734_896_025_681n, 1_720_532_400_837_127_951n, -1n],
    quarter: [2_468_943_915_849_890_825n, 2_235_610_602_461_105_333n, 1_937_194_268_402_207_603n, -1n],
  },
  {
    bp: 10_000n,
    hourly: [2_345_029_217_324_287_552n, 2_111_695_903_935_502_060n, 1_813_279_569_876_604_330n, -1n],
    quarter: [2_577_338_788_161_153_856n, 2_344_005_474_772_368_364n, 2_045_589_140_713_470_634n, -1n],
  },
];

it.each([14, 15])('bounds settled gains by profitable trip count through %i UTC', (hour) => {
  const hourly = hour === 14 ? capturedMarket('orbit') : smartMarket();
  expect(hourly.timestamps.at(-1)).toBe(Date.UTC(2026, 11, 15, hour));
  const bars = hourly.xorReserves.map((x, i) => ({ x, y: hourly.tokenReserves[i] })).slice(-FORTNIGHT);
  const end = fine.length - (15 - hour) * 4;
  const quarter = fine.slice(end - FORTNIGHT * 4, end);
  expect(quarter.filter((_, i) => i % 4 === 3)).toEqual(bars);
  const candidate = studioCandidate(defaultStudioState(STUDIO_SMART_RECIPE));
  const replay = replayQuantCandidate(
    hourly,
    { ...candidate, quotePolicy: 'super-smart-orbit' },
    hourly.timestamps.length - FORTNIGHT,
    hourly.timestamps.length,
    {
      networkFeeXor: fees.networkFeeXor,
      sellNetworkFeeXor: fees.sellNetworkFeeXor,
      swapFeePercent: '0.6',
      sellSwapFeePercent: '0.6',
      slippagePercent: '0.5',
    },
    undefined,
    { impactLimit: 4n }
  );
  expect(replay.trades).toBe(hour === 14 ? 12 : 10);
  expect(replay.drawdownPercent).toBe(hour === 14 ? '3.46' : '3.92');
  expect(replay.fills.at(-1)?.side).toBe('sell');
  const settled = BigInt(toCodec(replay.equity.at(-1)!.value, 18)) - INITIAL;
  for (const limit of limits) {
    const h = bounds(bars, limit.bp);
    const q = bounds(quarter, limit.bp);
    expect(h.slice(6)).toEqual(limit.hourly);
    expect(q.slice(6)).toEqual(limit.quarter);
    // A seventh profitable trip cannot match the 14:00 result at its drawdown,
    // even on quarter-hours. Eight hourly trips trail both old results at any drawdown.
    if (hour === 14 && limit.bp === 346n) {
      expect(settled).toBeLessThanOrEqual(h[6]);
      for (const gain of [...h.slice(7), ...q.slice(7)]) expect(gain).toBeLessThan(settled);
    }
    for (const gain of h.slice(8)) expect(gain).toBeLessThan(settled);
  }
});

it('bounds extra profitable hourly cycles at the new Smart drawdown, without signal or impact restrictions', () => {
  const market = smartRiskMarket();
  const pools = market.xorReserves.map((x, i) => ({ x, y: market.tokenReserves[i] }));
  const current = bounds(pools.slice(-FORTNIGHT), 356n);
  expect(current.slice(7)).toEqual([
    2_232_524_738_671_264_890n,
    1_999_191_425_282_479_398n,
    1_712_338_567_872_840_469n,
  ]);
  // Even granting perfect foresight and a slightly cheaper sale, eight completed,
  // profitable cycles at this drawdown would return less than the seven observed.
  for (const gain of current.slice(8)) expect(gain).toBeLessThan(2_049_518_130_389_865_404n);
  const prior = bounds(pools.slice(-FORTNIGHT - 10, -10), 356n);
  for (const gain of prior.slice(7)) expect(gain).toBeLessThan(1_991_110_007_993_431_685n);
});

it('bounds the latest full-depth result even with perfect timing and no drawdown constraint', () => {
  const market = comparisonPanels('smart-depth').latest;
  const pools = market.xorReserves.map((x, i) => ({ x, y: market.tokenReserves[i] })).slice(-FORTNIGHT);
  // Keep only the largest eligible opening (120% of base). Allow every later buy up to
  // the full 3 XOR, even if there are no gains to back it. Relax every other signal gate.
  const optimistic = bounds(pools, 10000n, (24n * XOR) / 10n);
  expect(optimistic.slice(7)).toEqual([
    2_246_794_934_811_472_947n,
    2_013_461_621_422_687_455n,
    1_715_045_287_363_789_725n,
  ]);
  for (const result of optimistic.slice(8)) expect(result).toBeLessThan(2_049_518_130_389_865_405n);
});
