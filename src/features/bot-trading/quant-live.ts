/**
 * Live-only rule bots for pools that are deep now but too new for a past test.
 *
 * The Quant Loop tests rules only on hours the bundled archive saw. A pool that grew past the
 * liquidity gate after the archive ended (XOR-ETH in October 2026) has no comparable history,
 * so the bots page offers a plain dip rule that runs on live prices instead of hiding the pool.
 * These bots are labelled untested everywhere: their research record says `source: 'live'`
 * with no validation, no trades and no return, and the consent review says nothing was tested.
 *
 * The rule buys after a large swap pushes the pool price below its 24-hour average and sells
 * after it rises far enough above it. XOR-ETH swings 10–20% within hours as card purchases sell
 * ETH and other traders buy it back, but a round trip also pays price impact on both legs, the
 * pool fee twice and about 0.1 XOR per swap. So the plan is cost-aware: the order size balances
 * impact against the fixed network fee, and the sell point is set so a round trip covers its
 * estimated cost. Because that exit is measured against a moving average, which can fall below
 * the buy price, the bot also never sells while selling would leave it below its starting budget
 * after fees (`exitFloor: 'break-even'`). Safety comes from the same limits as every live bot: a
 * fixed 10 XOR budget with a protected fee reserve (so at most a few buys can stack), a per-buy
 * amount capped at a small share of the pool's current XOR depth, a price-impact ceiling derived
 * from that share, 0.5% slippage and a chosen session.
 *
 * Everything here is pure: nothing signs, saves or starts a bot.
 */
import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, fromCodec, toCodec } from './amounts';
import { decimalRatio, parseBotPrice } from './engine';
import { PLAYGROUND_DEFAULT_SETTINGS } from './playground';
import { QUANT_MIN_MEDIAN_XOR_DEPTH, quantCadence, type QuantCadence, type QuantCandidate } from './quant-loop';
import { quantStrategy } from './quant-deploy';
import { createResearchBot, type ResearchSettings } from './research';
import type { ResearchFeeSnapshot } from './research-fees';
import type { StrategyRules } from './strategy-rules';
import type { BotAsset, BotCandle, BotDefinition, BotResearchSnapshot } from './types';

/** Rolling average the dip and recovery are measured against, in hourly closes. */
export const QUANT_LIVE_WINDOW = 24;
/** Hourly closes loaded for the live gauge: the window plus a day of context. */
export const QUANT_LIVE_HISTORY_HOURS = QUANT_LIVE_WINDOW * 2;
/** A live offer whose latest close is older than this is stale, as a running bot would treat it. */
export const QUANT_LIVE_MAX_CLOSE_AGE_MS = 2 * 3_600_000;

export type QuantLivePresetId = 'small' | 'medium' | 'large';

/** A dip size: buy when the price is `buy`% below its 24-hour average. */
export interface QuantLivePreset {
  id: QuantLivePresetId;
  buy: number;
}

/** Dip sizes users can pick; each preset's sell point comes from the round-trip cost. */
export const QUANT_LIVE_PRESETS: readonly QuantLivePreset[] = [
  { id: 'small', buy: -5 },
  { id: 'medium', buy: -8 },
  { id: 'large', buy: -12 },
];
export const QUANT_LIVE_DEFAULT_PRESET: QuantLivePresetId = 'medium';

/**
 * The pilot budget in XOR, including the protected fee reserve. With 3 XOR buys it bounds
 * stacked entries during a long slide to two; larger budgets wait for forward results.
 */
export const QUANT_LIVE_BUDGET_XOR = '10';
/** XOR kept aside for network fees: about twenty swaps at today's fee. */
export const QUANT_LIVE_FEE_RESERVE_XOR = '2';
/** Largest share of the pool's current XOR side one buy may use, in percent. */
export const QUANT_LIVE_MAX_POOL_SHARE_PERCENT = 5n;

const E18 = 10n ** 18n;
/** Orders are rounded down to half an XOR so the review shows a plain number. */
const ORDER_STEP = E18 / 2n;
const MIN_ORDER = E18;
const BPS = 10_000n;

/** Current reserves of the direct XOR pool, as natural decimal strings. */
export interface QuantPoolDepth {
  xor: string;
  token: string;
}

/**
 * Observed per-swap costs as decimal strings: the network fee in XOR and the pool fee in percent,
 * for the buy and, when observed separately, for the sell.
 */
export interface QuantLiveCosts {
  networkFeeXor: string;
  swapFeePercent: string;
  sellNetworkFeeXor?: string;
  sellSwapFeePercent?: string;
}

/** What a preset becomes at the pool's current depth and today's fees. */
export interface QuantLivePlan {
  preset: QuantLivePreset;
  /** XOR spent per buy. */
  order: string;
  /** Entry and exit, in percent from the 24-hour average. */
  buy: number;
  sell: number;
  /** Estimated cost of one buy and one sell of `order`, in percent with one decimal. */
  costPercent: string;
}

/** A pool that is deep now but has no researched bot: everything the live card shows. */
export interface QuantLiveMarket {
  asset: BotAsset;
  depth: QuantPoolDepth;
  /** Completed hourly closes from the exact pool reserves, oldest first; empty until loaded. */
  candles: BotCandle[];
  /** Chain identity of those closes; the live review rejects a different network or denomination. */
  identity: { genesisHash: string; denominator: string } | null;
  /** When the depth and closes were read, in milliseconds. */
  observedAt: number;
  /** True when the last read failed or its latest close is too old to trade on. */
  stale: boolean;
}

export function quantLivePreset(id: QuantLivePresetId): QuantLivePreset {
  return QUANT_LIVE_PRESETS.find((preset) => preset.id === id) ?? QUANT_LIVE_PRESETS[1];
}

/** Whether the pool's current XOR side is deep enough for a live-only bot. */
export function quantLiveDeepEnough(depth: QuantPoolDepth): boolean {
  try {
    return new FPNumber(depth.xor).gte(new FPNumber(QUANT_MIN_MEDIAN_XOR_DEPTH));
  } catch {
    return false;
  }
}

/** Entry and exit rules measured against the 24-hour average. */
export function quantLiveRules(buy: number, sell: number): StrategyRules {
  return {
    version: 1,
    entry: {
      operator: 'all',
      conditions: [{ kind: 'deviation', window: QUANT_LIVE_WINDOW, direction: 'below', threshold: String(buy) }],
    },
    exit: {
      operator: 'all',
      conditions: [{ kind: 'deviation', window: QUANT_LIVE_WINDOW, direction: 'above', threshold: String(sell) }],
    },
  };
}

/** Integer square root of a nonnegative bigint (Newton's method). */
function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
}

const ceilDiv = (numerator: bigint, denominator: bigint) => (numerator + denominator - 1n) / denominator;

/**
 * XOR spent per buy. Impact grows with the order (about order / depth per leg) while the
 * network fee shrinks with it (fee / order per leg), so their sum is smallest near
 * √(fee × depth): 3 XOR for 0.1 XOR fees and a 104 XOR pool. The order is then capped at
 * half the budget after the fee reserve and at 5% of the pool, rounded down to 0.5 XOR.
 * Returns null when that is under 1 XOR.
 */
export function quantLiveOrderXor(budget: string, depth: QuantPoolDepth, costs: QuantLiveCosts): string | null {
  const reserve = codec(toCodec(depth.xor, XOR.decimals));
  const fee = codec(toCodec(costs.networkFeeXor, XOR.decimals));
  const spendable = codec(toCodec(budget, XOR.decimals)) - codec(toCodec(QUANT_LIVE_FEE_RESERVE_XOR, XOR.decimals));
  const caps = [isqrt(fee * reserve), spendable / 2n, (reserve * QUANT_LIVE_MAX_POOL_SHARE_PERCENT) / 100n];
  const raw = caps.reduce((smallest, cap) => (cap < smallest ? cap : smallest));
  const order = (raw / ORDER_STEP) * ORDER_STEP;
  return order >= MIN_ORDER ? fromCodec(order.toString(), XOR.decimals) : null;
}

/**
 * Round-trip cost of an order in basis points, rounded up: on each leg the constant-product
 * impact order / (depth + order), that leg's network fee as a share of the order and its pool fee.
 */
export function quantLiveRoundTripBps(order: string, depth: QuantPoolDepth, costs: QuantLiveCosts): bigint {
  const amount = codec(toCodec(order, XOR.decimals));
  const reserve = codec(toCodec(depth.xor, XOR.decimals));
  const impact = ceilDiv(amount * BPS, reserve + amount);
  const network = (fee: string) => ceilDiv(codec(toCodec(fee, XOR.decimals)) * BPS, amount);
  // Percent to basis points, rounded up whatever its decimal places.
  const pool = (percent: string) => ceilDiv(codec(toCodec(percent, 36)) * 100n, 10n ** 36n);
  const buy = impact + network(costs.networkFeeXor) + pool(costs.swapFeePercent);
  const sell =
    impact +
    network(costs.sellNetworkFeeXor ?? costs.networkFeeXor) +
    pool(costs.sellSwapFeePercent ?? costs.swapFeePercent);
  return buy + sell;
}

/**
 * The preset at today's depth and fees: the order size, and a sell point one point above
 * where a round trip from the buy trigger covers its cost. Null when the pool is too shallow.
 */
export function quantLivePlan(
  preset: QuantLivePreset,
  depth: QuantPoolDepth,
  costs: QuantLiveCosts,
  budget = QUANT_LIVE_BUDGET_XOR
): QuantLivePlan | null {
  if (!quantLiveDeepEnough(depth)) return null;
  const order = quantLiveOrderXor(budget, depth, costs);
  if (!order) return null;
  const cost = quantLiveRoundTripBps(order, depth, costs);
  // ceil(cost% + buy% + 1%), at least +1%.
  const sell = ceilDiv(cost + BigInt(preset.buy) * 100n + 100n, 100n);
  const tenths = ceilDiv(cost, 10n);
  return {
    preset,
    order,
    buy: preset.buy,
    sell: Number(sell < 1n ? 1n : sell),
    costPercent: `${tenths / 10n}.${tenths % 10n}`,
  };
}

/**
 * Price-impact ceiling for an order on the pool's current XOR side. A constant-product buy of
 * `order` XOR into `depth` XOR moves the output by about order / (depth + order); the ceiling
 * adds two points so a few card purchases draining XOR do not block every trade, within 2–20%.
 */
export function quantLiveImpactCeiling(order: string, depth: QuantPoolDepth): string {
  const amount = codec(toCodec(order, XOR.decimals));
  const reserve = codec(toCodec(depth.xor, XOR.decimals));
  // Whole percent, rounded up: ceil(100 × order / (depth + order)).
  const percentUp = (amount * 100n + reserve + amount - 1n) / (reserve + amount);
  const ceiling = percentUp + 2n;
  return String(ceiling < 2n ? 2n : ceiling > 20n ? 20n : ceiling);
}

/** A candidate shaped like a Quant Loop selection, so the live gauge and strategy reuse its helpers. */
export function quantLiveCandidate(plan: QuantLivePlan): QuantCandidate {
  return {
    id: `live:${plan.preset.id}:${plan.order}:${plan.sell}`,
    family: 'reversion',
    amount: plan.order,
    rules: quantLiveRules(plan.buy, plan.sell),
  };
}

/** Research settings for the live bot: XOR budget including its fee reserve; nothing is replayed. */
export function quantLiveSettings(asset: BotAsset, budget: string, fees?: ResearchFeeSnapshot): ResearchSettings {
  return {
    ...PLAYGROUND_DEFAULT_SETTINGS,
    preset: 'dca',
    capital: budget,
    tradePercent: 20,
    intervalHours: 1,
    intervalBlocks: 1,
    assetInAddress: XOR.address,
    assetOutAddress: asset.address,
    feeBudgetXor: QUANT_LIVE_FEE_RESERVE_XOR,
    networkFeeXor: fees?.networkFeeXor ?? '',
    swapFeePercent: fees?.swapFeePercent ?? '',
    sellNetworkFeeXor: fees?.sellNetworkFeeXor ?? '',
    sellSwapFeePercent: fees?.sellSwapFeePercent ?? '',
    priceImpactPercent: fees?.priceImpactPercent,
    sellPriceImpactPercent: fees?.sellPriceImpactPercent,
    validation: 'none',
    trainPercent: 50,
    folds: 2,
    optimize: false,
    slippagePercent: '0.5',
  };
}

/**
 * Build an idle, credential-free live-only template for the page's paper or live review.
 * The output cap values the budget at the latest live close; paper and live preparation
 * replace it with the same cap at the current quote.
 */
export function createQuantLiveBot(
  market: QuantLiveMarket,
  plan: QuantLivePlan,
  assets: BotAsset[],
  name: string,
  now: number,
  fees?: ResearchFeeSnapshot,
  budget = QUANT_LIVE_BUDGET_XOR
): BotDefinition {
  const close = market.candles.at(-1)?.close;
  if (!quantLiveDeepEnough(market.depth)) throw new Error('bots.errors.amount');
  if (!close) throw new Error('bots.errors.history');
  const bot = createResearchBot(quantLiveSettings(market.asset, budget, fees), assets, now, {
    ...quantStrategy(quantLiveCandidate(plan)),
    exitFloor: 'break-even',
  });
  bot.name = name.slice(0, 80);
  bot.policy.maxPriceImpactPercent = quantLiveImpactCeiling(plan.order, market.depth);
  bot.policy.maxTradeCodec[bot.assetOut.address] = toCodec(
    decimalRatio(new FPNumber(budget, 36), parseBotPrice(close)).value.toFixed(bot.assetOut.decimals, 0),
    bot.assetOut.decimals
  );
  return bot;
}

/**
 * The saved record for a live-only bot. It states plainly that nothing was tested: no
 * validation, no trades and a zero return. The period is the live closes the review saw.
 * `trainPercent` and `folds` are fixed placeholders the shared research schema requires.
 */
export function quantLiveResearchSnapshot(
  market: QuantLiveMarket,
  fees: ResearchFeeSnapshot,
  testedAt: number
): BotResearchSnapshot {
  const first = market.candles[0]?.timestamp;
  const last = market.candles.at(-1)?.timestamp;
  if (first === undefined || last === undefined || last > testedAt) throw new Error('bots.errors.history');
  const expected = Math.round((last - first) / 3_600_000) + 1;
  return {
    version: 1,
    source: 'live',
    testedAt,
    startAt: first,
    endAt: last,
    coverage: Math.min(1, market.candles.length / expected),
    validation: 'none',
    trainPercent: 50,
    folds: 2,
    optimized: false,
    returnPercent: '0',
    drawdownPercent: '0',
    trades: 0,
    valuationAsset: 'input',
    networkFeeXor: fees.networkFeeXor,
    swapFeePercent: fees.swapFeePercent,
    sellNetworkFeeXor: fees.sellNetworkFeeXor,
    sellSwapFeePercent: fees.sellSwapFeePercent,
    priceImpactPercent: fees.priceImpactPercent,
    sellPriceImpactPercent: fees.sellPriceImpactPercent,
    feeObservation: {
      blockNumber: fees.blockNumber,
      blockHash: fees.blockHash,
      genesisHash: fees.genesisHash,
      endpoint: fees.endpoint,
      queriedAt: fees.queriedAt,
      ...(fees.finalizedAt !== undefined ? { finalizedAt: fees.finalizedAt } : {}),
      amountIn: fees.amountIn,
      sellAmountIn: fees.sellAmountIn,
    },
  };
}

/** A live-only bot has no tested cadence; the consent review shows the untested note instead. */
export function quantLiveCadence(): QuantCadence {
  return quantCadence([], 0, 0);
}
