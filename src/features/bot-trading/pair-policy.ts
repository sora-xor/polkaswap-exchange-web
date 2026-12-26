/**
 * Smart for XOR pairs: the fixed terms of the `pair-v1` policy, and its checks against a bot's own ledger.
 *
 * `pair-rule.ts` holds the trading rule as arithmetic on one pool. This module binds it to a saved bot: which tokens
 * are allowed, what the user approves, when the bot may act, and whether a quote or a fill still matches the decision.
 * `engine.ts` calls it for paper and live bots alike. Nothing here reads a clock, a wallet or the network.
 *
 * A decision needs two things: 48 completed hourly closes, and the pool's current reserves from a verified quote. The
 * dip has to be there at the last close and still be there on the live pool. The replay in `scripts/bots` does the same.
 */
import { FPNumber } from '@/lib/substrate/math';
import { DAI, ETH, KUSD, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { remainingFeeReserveCodec, spendableHoldingCodec } from './allocation';
import { codec, percent, toCodec } from './amounts';
import {
  PAIR_IMPACT_BPS,
  PAIR_WINDOW,
  decidePair,
  pairAverage,
  pairBuy,
  pairFeesAhead,
  pairPoolAt,
  pairRecovery,
  pairTarget,
  paysForLot,
  type PairCosts,
  type PairDecision,
  type PairLot,
  type PairPool,
} from './pair-rule';
import type { StrategyRules } from './strategy-rules';
import type { BotAsset, BotDefinition, BotPortfolio, StrategyConfig } from './types';

export const PAIR_POLICY = 'pair-v1';
/** Smart accepts these exact 18-decimal assets against XOR. A matching symbol alone is insufficient. */
export const PAIR_ASSETS: readonly BotAsset[] = [DAI, KUSD, VAL, ETH].map(({ address, symbol, decimals }) => ({
  address,
  symbol,
  decimals,
}));
/** What one run approves: 10 XOR for 14 days, with 2 XOR of it kept for network fees. */
export const PAIR_BUDGET_XOR = '10';
export const PAIR_FEE_RESERVE_XOR = '2';
export const PAIR_MAX_ORDER_XOR = '8';
export const PAIR_SLIPPAGE_PERCENT = '0.5';
export const PAIR_IMPACT_PERCENT = (PAIR_IMPACT_BPS / 100n).toString();
export const PAIR_DAYS = 14;
/** Size of the quote that measures the fees for the review. The fees do not depend on it; the impact does. */
export const PAIR_PROBE_XOR = '1';
/** No purchase in the last two days, so that a position has time to recover before the run ends. */
export const PAIR_LAST_ENTRY_MS = 48 * 3_600_000;

/** One frozen decision: the pool and average that a purchase was sized on. */
export interface PairReference {
  pool: PairPool;
  average: bigint;
  order: bigint;
}

/** Whether this is exactly one of the supported tokens. A look-alike symbol or address never matches. */
export function isPairAsset(asset: BotAsset): boolean {
  return PAIR_ASSETS.some(
    ({ address, symbol, decimals }) =>
      asset.address === address && asset.symbol === symbol && asset.decimals === decimals
  );
}

/** The saved form of the rule. The sizes and exits come from `pair-rule.ts`; this only fixes the window. */
export function pairRules(): StrategyRules {
  return {
    version: 1,
    entry: {
      operator: 'all',
      conditions: [{ kind: 'deviation', window: PAIR_WINDOW, direction: 'below', threshold: '0' }],
    },
    exit: null,
  };
}

/** The complete strategy that a new Smart pair bot saves. Every field is checked again before a live run. */
export function pairStrategy(): StrategyConfig {
  return {
    kind: 'rules',
    amount: PAIR_MAX_ORDER_XOR,
    intervalMs: 6_000,
    threshold: '',
    direction: 'below',
    fastWindow: 5,
    slowWindow: 20,
    prompt: '',
    rules: pairRules(),
    positionMode: 'round-trip',
    exitFloor: 'quote-target',
    quotePolicy: PAIR_POLICY,
  };
}

const xorCodec = (value: string) => codec(toCodec(value, XOR.decimals));

/** Network fees and slippage that the user reviewed, or undefined without a review. */
export function pairCosts(bot: BotDefinition): PairCosts | undefined {
  const { networkFeeXor, sellNetworkFeeXor } = bot.research ?? {};
  if (networkFeeXor === undefined || sellNetworkFeeXor === undefined) return undefined;
  const buyFee = xorCodec(networkFeeXor);
  const sellFee = xorCodec(sellNetworkFeeXor);
  if (!buyFee || !sellFee) return undefined;
  return { buyFee, sellFee, slippageBps: codec(toCodec(bot.policy.slippagePercent, 2)) };
}

/** The open position as the ledger recorded it, or null without one. */
function pairLot(bot: BotDefinition): PairLot | null {
  const { holdings, openLotPrincipalCodec, openLotFeeCodec, openLotFailedFeesCodec } = bot.portfolio;
  const tokens = codec(holdings[bot.assetOut.address] ?? '0');
  if (!tokens) return null;
  if (openLotPrincipalCodec === undefined || openLotFeeCodec === undefined) throw new Error('bots.errors.strategy');
  return {
    tokens,
    principal: codec(openLotPrincipalCodec),
    buyFee: codec(openLotFeeCodec),
    failedFees: codec(openLotFailedFeesCodec ?? '0'),
  };
}

/** Fields of older Smart policies that sell in parts. A pair bot always sells its whole position. */
const PART_FIELDS = [
  'stressedExit',
  'openLotDaiCodec',
  'openLotBoughtAt',
  'partialSaleInputCodec',
  'partialSaleOutputCodec',
  'partialSaleFeeCodec',
  'partialSaleFullImpactPercent',
  'secondSaleFullImpactPercent',
  'partialSaleFailedFeesCodec',
  'priorBuyFailedFeesCodec',
] as const satisfies ReadonlyArray<keyof BotPortfolio>;

/**
 * Whether the ledger of a pair bot adds up: one position at most, with its price and fee on record, and a first
 * purchase that explains the balance to the last unit. A damaged record then stops the bot instead of being guessed.
 */
export function validPairLedger(bot: BotDefinition): boolean {
  const p = bot.portfolio;
  const live = bot.mode === 'live';
  const cash = codec(p.holdings[XOR.address] ?? '0');
  const initial = codec(p.initial[XOR.address] ?? '0');
  const held = codec(p.holdings[bot.assetOut.address] ?? '0');
  const paid = codec(p.feesPaidCodec);
  const failed = codec(p.failedFeesCodec ?? '0');
  const failedSales = codec(p.openLotFailedFeesCodec ?? '0');
  if (
    PART_FIELDS.some((field) => p[field] !== undefined) ||
    !Number.isSafeInteger(p.trades) ||
    p.trades < 0 ||
    p.trades % 2 !== (held ? 1 : 0) ||
    (!live && failed > 0n) ||
    failed > paid ||
    failedSales > failed ||
    bot.policy.maxTradeCodec[XOR.address] !== toCodec(PAIR_MAX_ORDER_XOR, XOR.decimals)
  )
    return false;
  if (!held)
    return (
      p.openLotPrincipalCodec === undefined &&
      p.openLotFeeCodec === undefined &&
      p.openLotBlockTime === undefined &&
      !failedSales &&
      (p.trades > 0 || (paid === failed && cash + failed === initial))
    );
  if (p.openLotPrincipalCodec === undefined || p.openLotFeeCodec === undefined) return false;
  const principal = codec(p.openLotPrincipalCodec);
  const fee = codec(p.openLotFeeCodec);
  if (!principal || principal > xorCodec(PAIR_MAX_ORDER_XOR) || !fee || fee + failed > paid) return false;
  if (live !== (p.openLotBlockTime !== undefined) || (live && !validPurchaseTime(bot))) return false;
  return p.trades !== 1 || (fee + failed === paid && cash + principal + paid === initial);
}

/** The block of a live purchase lies between the bot's creation and the moment its receipt was booked. */
function validPurchaseTime(bot: BotDefinition): boolean {
  const at = bot.portfolio.openLotBlockTime;
  return (
    Number.isSafeInteger(at) &&
    at! > 0 &&
    at! >= bot.createdAt - 300_000 &&
    Number.isSafeInteger(bot.state.lastTradeAt) &&
    at! <= bot.state.lastTradeAt + 30_000
  );
}

/** Most tokens a purchase may plan with: 2% below the approved amount, which the sale has to stay within. */
function purchaseCap(bot: BotDefinition): bigint {
  return (codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0') * 98n) / 100n;
}

/** The outcome of one hour, before a quote for the exact order is requested. */
export type PairSignal =
  | { action: 'hold'; reason: string; blocked?: 'buy' | 'sell' }
  | { action: 'buy' | 'sell'; amountCodec: string; reason: string; reference?: PairReference };

const hold = (reason: string, blocked?: 'buy' | 'sell'): PairSignal => ({
  action: 'hold',
  reason,
  ...(blocked ? { blocked } : {}),
});

/** Decide once on the completed closes and the live pool. `closes` have 36 decimals and end with the last hour. */
export function pairSignal(
  bot: BotDefinition,
  closes: readonly bigint[],
  pool: PairPool | undefined,
  now: number
): PairSignal {
  const costs = pairCosts(bot);
  const average = pairAverage(closes);
  if (!costs || !pool) return hold('bots.events.noData');
  if (average === undefined) return hold('bots.events.warmup');
  const lot = pairLot(bot);
  const reserve = codec(remainingFeeReserveCodec(bot));
  if (reserve < pairFeesAhead(costs, !!lot)) return hold('bots.flow.budgetSkipped', lot ? 'sell' : 'buy');
  // The close of the run decides whether a new position still has time. An unknown close allows none.
  const time = Number.isSafeInteger(bot.sessionExpiresAt) && bot.sessionExpiresAt - now >= PAIR_LAST_ENTRY_MS;
  const least = (a: bigint, b: bigint) => (a < b ? a : b);
  const spendable = time ? least(codec(spendableHoldingCodec(bot, XOR.address)), xorCodec(PAIR_MAX_ORDER_XOR)) : 0n;
  const closing = decidePair(pairPoolAt(pool, closes.at(-1)!), average, lot, spendable, costs);
  const decision: PairDecision | null = closing && decidePair(pool, average, lot, spendable, costs);
  if (!decision) return hold('bots.events.noSignal');
  const cap = codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0');
  if (decision.side === 'sell')
    return lot!.tokens > cap
      ? hold('bots.flow.budgetSkipped', 'sell')
      : { action: 'sell', amountCodec: lot!.tokens.toString(), reason: 'bots.rules.exitMatch' };
  const { order } = decision.entry;
  if (pairBuy(pool, order) > purchaseCap(bot)) return hold('bots.flow.budgetSkipped', 'buy');
  return {
    action: 'buy',
    amountCodec: order.toString(),
    reason: 'bots.rules.entryMatch',
    reference: { pool, average, order },
  };
}

/** The order that a quote or a receipt describes. Amounts are in token base units. */
export interface PairFill {
  inputAsset: string;
  inputCodec: string;
  outputAsset: string;
  outputCodec: string;
  feeCodec: string;
  priceImpactPercent?: string;
}

/**
 * Check a real quote at its lowest accepted output and its actual fee. A purchase must be the exact size that was
 * decided and must still pay at the average. A sale must be the whole position and must pay for the round trip.
 */
export function acceptsPairFill(
  bot: BotDefinition,
  fill: PairFill,
  reference: PairReference | undefined,
  clock: { at: number; expiresAt: number } | undefined
): boolean {
  const costs = pairCosts(bot);
  const fee = codec(fill.feeCodec);
  const output = codec(fill.outputCodec);
  const input = codec(fill.inputCodec);
  const reserve = codec(remainingFeeReserveCodec(bot));
  const lot = pairLot(bot);
  if (
    !costs ||
    !fee ||
    !output ||
    !clock ||
    !Number.isSafeInteger(clock.at) ||
    !Number.isSafeInteger(clock.expiresAt) ||
    clock.at >= clock.expiresAt ||
    fill.priceImpactPercent === undefined ||
    percent(fill.priceImpactPercent).gt(new FPNumber(bot.policy.maxPriceImpactPercent, 36))
  )
    return false;
  if (fill.inputAsset === bot.assetIn.address)
    return (
      !lot &&
      reference !== undefined &&
      fill.outputAsset === bot.assetOut.address &&
      clock.expiresAt - clock.at >= PAIR_LAST_ENTRY_MS &&
      input === reference.order &&
      input <= codec(spendableHoldingCodec(bot, XOR.address)) &&
      output <= purchaseCap(bot) &&
      pairFeesAhead({ buyFee: fee, sellFee: costs.sellFee }, false) <= reserve &&
      pairRecovery(reference.pool, reference.average, output, costs) >= pairTarget(input, fee)
    );
  return (
    lot !== null &&
    fill.inputAsset === bot.assetOut.address &&
    fill.outputAsset === bot.assetIn.address &&
    input === lot.tokens &&
    fee <= reserve &&
    paysForLot(lot, output, fee)
  );
}
