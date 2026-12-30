/**
 * Smart for XOR pairs: the reviewed terms and checks against a bot's own ledger.
 *
 * `pair-rule.ts` holds the trading rule as arithmetic on one pool. This module binds it to a saved bot: which tokens
 * are allowed, what the user approves, when the bot may act, and whether a quote or a fill still matches the decision.
 * `engine.ts` calls it for paper and live bots alike. Nothing here reads a clock, a wallet or the network.
 *
 * Entries use 48 completed hourly closes and current verified reserves. After a recorded interruption,
 * v21 and later can sell a pre-existing lot on two confirmed closes. The live quote must still cover the entire lot.
 */
import { FPNumber } from '@/lib/substrate/math';
import { DAI, ETH, KUSD, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { remainingFeeReserveCodec, spendableHoldingCodec } from './allocation';
import { codec, percent, toCodec } from './amounts';
import {
  PAIR_ACTIVE_POLICY,
  PAIR_FLOOR_HOURS,
  usesPairFlatRetest,
  usesPairTurn,
  usesPairNarrowWatch,
  PAIR_CONFIRM_MS,
  usesPairRebound,
  usesPairConfirmedEntry,
  PAIR_FADE_HOURS,
  canWatchPairDip,
  usesPairBalancedDip,
  pairResumedSale,
  PAIR_HIGH_ENTRY_HOURS,
  usesPairConfirmation,
  usesPairHighRetest,
  usesPairQuietAdvance,
  PAIR_SLOW_POLICY,
  usesPairDeadline,
  PAIR_EXIT_ONLY_HOURS,
  PAIR_FIRST_ENTRY_HOURS,
  usesFreshPairSale,
  PAIR_HOUR_MS,
  pairWatchStartMs,
  pairSaleConfirmMs,
  usesPairRetest,
  PAIR_SALE_LIFETIME_MS,
  watchesPairDip,
  PAIR_BOUNCE_HOURS,
  PAIR_TURN_HOURS,
  PAIR_DIP_START_MS,
  PAIR_WATCH_MS,
  PAIR_RETRACE_START_MS,
  pairDipEndMs,
  usesPairRetryChecks,
  usesPairSupport,
  waitForPairReentry,
  PAIR_DIP_LIFETIME_MS,
  pairDipLevel,
  pairDipHours,
  pairDipRange,
  allowsWatchedSale,
  watchesPairSale,
  PAIR_MAX_QUOTE_MS,
  PAIR_SLOW_QUOTE_MS,
  PAIR_RETEST_HOURS,
  PAIR_IMPACT_BPS,
  PAIR_MAX_ORDER_XOR,
  PAIR_POLICY,
  PAIR_WINDOW,
  decidePair,
  isPairPolicy,
  pairLevel,
  pairBuy,
  pairBuyLifetimeMs,
  pairExtensionMinimum,
  pairFeesAhead,
  waitForPairRetry,
  pairPoolAt,
  pairPrice,
  pairPurchaseLimit,
  pairRecovery,
  pairTarget,
  paysForLot,
  type PairCosts,
  type PairLot,
  type PairPolicy,
  type PairPool,
} from './pair-rule';
import type { StrategyRules } from './strategy-rules';
import type { BotAsset, BotDefinition, BotPortfolio, StrategyConfig } from './types';

export { PAIR_MAX_ORDER_XOR, PAIR_POLICY };
/**
 * Tokens that Smart may trade against XOR. Each has a direct XOR pool with 18 decimals on both sides. VAL is
 * listed by the owner's decision of 24 December 2026, although the rule lost on it in the one-time test
 * (`docs/reports/smart-pairs/README.md`).
 */
export const PAIR_ASSETS: readonly BotAsset[] = [DAI, KUSD, VAL, ETH].map(({ address, symbol, decimals }) => ({
  address,
  symbol,
  decimals,
}));
/** What one run approves: 10 XOR for 14 days, with 2 XOR of it kept for network fees. */
export const PAIR_BUDGET_XOR = '10';
export const PAIR_FEE_RESERVE_XOR = '2';
export const PAIR_SLIPPAGE_PERCENT = '0.5';
export const PAIR_IMPACT_PERCENT = (PAIR_IMPACT_BPS / 100n).toString();
export const PAIR_DAYS = 14;
/** Size of the quote that measures the fees for the review. The fees do not depend on it; the impact does. */
export const PAIR_PROBE_XOR = '1';
/** Ordinary purchases stop two days before the run ends. */
export const PAIR_LAST_ENTRY_MS = PAIR_EXIT_ONLY_HOURS * 3_600_000;

/** One frozen decision. The historical field `average` stores the selected recovery price for the order. */
export interface PairReference {
  pool: PairPool;
  average: bigint;
  order: bigint;
  /** V8 and later carry the decision to use an additional projection into the final fee check. */
  extended?: boolean;
  /** Exclusive deadline for a timed order, rechecked before signing and broadcast. */
  validUntil?: number;
  /** Observation time of a purchase triggered by a fresh dip within the hour. */
  dipAt?: number;
  /** A supported v15 dip following a completed round trip. */
  repeatDip?: true;
  /** A v14 dip near the start of the hour, with an earlier deadline. */
  retest?: true;
  /** Bind the reviewed intrahour window to the original observation at signing. */
  dipWindow?: 'support' | 'rebound' | 'high' | 'balanced' | 'firstBounce' | 'rising' | 'narrow' | 'retry';
  /** A confirmed first retry has an hourly deadline instead of a monitored quote. */
  controlledRetry?: true;
  /** First-order confirmation between minutes two and three. */
  confirmedTurn?: true;
  /** A first flat retest requires an immediate quote and at least sixty hours to recover. */
  flatRetest?: true;
  /** Require the delayed first quote and full recovery period after a floor break. */
  floorBreak?: true;
  /** Recheck the failed fees from the ledger before signing a new recovery attempt. */
  coverRetry?: true;
  /** Only a qualifying first purchase can use the penultimate day. */
  lateFirst?: true;
  /** Start of a monitored whole-position sale, verified again by the live executor. */
  saleAt?: number;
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
export function pairStrategy(policy: PairPolicy = PAIR_POLICY): StrategyConfig {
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
    quotePolicy: policy,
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
  const needsSaleTime = live && usesPairConfirmation(bot.strategy.quotePolicy) && !held && p.trades >= 2;
  if (
    PART_FIELDS.some((field) => p[field] !== undefined) ||
    (needsSaleTime ? !validTradeTime(bot, p.lastSaleBlockTime) : p.lastSaleBlockTime !== undefined) ||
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
  if (live !== (p.openLotBlockTime !== undefined) || (live && !validTradeTime(bot, p.openLotBlockTime))) return false;
  return p.trades !== 1 || (fee + failed === paid && cash + principal + paid === initial);
}

/** A trade block must fit the run and the settlement clock, allowing the usual chain clock skew. */
function validTradeTime(bot: BotDefinition, at: number | undefined): at is number {
  return (
    at !== undefined &&
    Number.isSafeInteger(at) &&
    at > 0 &&
    at >= bot.createdAt - 300_000 &&
    Number.isSafeInteger(bot.state.lastTradeAt) &&
    at <= bot.state.lastTradeAt + 30_000
  );
}

/** Most tokens a purchase may plan with: 2% below the approved amount, which the sale has to stay within. */
function purchaseCap(bot: BotDefinition): bigint {
  return pairPurchaseLimit(codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0'));
}

/** The outcome of one hour, before a quote for the exact order is requested. */
export type PairSignal =
  | { action: 'hold'; reason: string; blocked?: 'buy' | 'sell'; watchQuote?: true }
  | { action: 'buy' | 'sell'; amountCodec: string; reason: string; reference?: PairReference };

const hold = (reason: string, blocked?: 'buy' | 'sell'): PairSignal => ({
  action: 'hold',
  reason,
  ...(blocked ? { blocked } : {}),
});

/** Preserve the reviewed cutoff through the last wallet check. */
function canEnter(bot: BotDefinition, remaining: number, lateFirst = false): boolean {
  if (lateFirst)
    return (
      usesPairRetest(bot.strategy.quotePolicy) &&
      bot.portfolio.trades === 0 &&
      remaining > PAIR_FIRST_ENTRY_HOURS * PAIR_HOUR_MS &&
      remaining <= PAIR_LAST_ENTRY_MS
    );
  return bot.strategy.quotePolicy === 'pair-v7' ||
    bot.strategy.quotePolicy === 'pair-v8' ||
    usesPairDeadline(bot.strategy.quotePolicy)
    ? remaining > PAIR_LAST_ENTRY_MS
    : remaining >= PAIR_LAST_ENTRY_MS;
}

/** Use completed closes (36 decimals) and the live pool. A watched hold leaves this hour eligible for one order. */
export function pairSignal(
  bot: BotDefinition,
  closes: readonly bigint[],
  pool: PairPool | undefined,
  now: number,
  resumedSale = false
): PairSignal {
  const costs = pairCosts(bot);
  if (!costs || !pool) return hold('bots.events.noData');
  const policy = bot.strategy.quotePolicy;
  if (!isPairPolicy(policy)) throw new Error('bots.errors.strategy');
  const lot = pairLot(bot);
  if (resumedSale && (!lot || closes.length !== 2)) return hold('bots.events.noData');
  const remaining = Number.isSafeInteger(bot.sessionExpiresAt) ? bot.sessionExpiresAt - now : 0;
  const boughtAt = bot.mode === 'live' ? bot.portfolio.openLotBlockTime : bot.state.lastTradeAt;
  // Freeze the age at the decision close, so a later valuation cannot change the sale rule mid-hour.
  const ageAt = usesPairQuietAdvance(policy) ? now - (now % PAIR_HOUR_MS) : now;
  const heldHours =
    lot && boughtAt && Number.isSafeInteger(boughtAt) && boughtAt > 0
      ? Math.max(0, Math.floor((ageAt - boughtAt) / PAIR_HOUR_MS))
      : 0;
  const watch = !!lot && watchesPairSale(policy, boughtAt) && boughtAt! < now - (now % PAIR_HOUR_MS);
  const age = now % PAIR_HOUR_MS;
  if (watch && (resumedSale || closes.length >= PAIR_WINDOW) && !allowsWatchedSale(policy, age, closes.at(-1)!, pool))
    return hold('bots.events.noSignal');
  const repeat = bot.portfolio.trades >= 2;
  const failedFees = codec(bot.portfolio.failedFeesCodec ?? '0');
  const retry = usesPairSupport(policy) && bot.portfolio.trades === 0 && failedFees > 0n;
  let level: ReturnType<typeof pairLevel> =
    resumedSale && lot
      ? pairResumedSale(policy, closes[0], closes[1], pool, lot, costs)
      : pairLevel(closes, policy, !!lot, Math.ceil(remaining / PAIR_HOUR_MS), repeat, heldHours, pool, retry);
  const lateWatch =
    usesPairHighRetest(policy) &&
    bot.portfolio.trades === 0 &&
    remaining <= PAIR_LAST_ENTRY_MS &&
    remaining > PAIR_HIGH_ENTRY_HOURS * PAIR_HOUR_MS;
  const candidate =
    level?.watch ??
    (!level && watchesPairDip(policy) && !lot && (remaining > PAIR_LAST_ENTRY_MS || lateWatch)
      ? pairDipRange(closes, policy)
      : undefined);
  if (level?.watch) level = undefined;
  const dipHours = candidate ? pairDipHours(policy, candidate, repeat) : PAIR_BOUNCE_HOURS;
  const range =
    remaining <= dipHours * PAIR_HOUR_MS || (candidate && !canWatchPairDip(policy, candidate, repeat, retry))
      ? undefined
      : candidate;
  const retest = range?.kind === 'retest';
  const dipEnd = range ? pairDipEndMs(range.kind) : 0;
  if (range) {
    if (age >= dipEnd) return hold('bots.events.noSignal');
    level = pairDipLevel(range, pool, age, policy, repeat, retry);
    if (!level) return { action: 'hold', reason: 'bots.events.noSignal', watchQuote: true };
  }
  if (!level) return hold(closes.length < PAIR_WINDOW ? 'bots.events.warmup' : 'bots.events.noSignal');
  if (usesPairConfirmation(policy) && !lot && bot.portfolio.trades >= 2) {
    const budget = codec(bot.portfolio.initial[XOR.address]);
    const soldAt = bot.mode === 'live' ? bot.portfolio.lastSaleBlockTime : bot.state.lastTradeAt;
    if (
      !validTradeTime(bot, soldAt) ||
      waitForPairReentry(
        closes,
        soldAt,
        codec(bot.portfolio.holdings[XOR.address]) - budget,
        budget,
        Math.ceil(remaining / PAIR_HOUR_MS),
        policy
      )
    )
      return hold('bots.events.noSignal');
  }
  if (
    usesPairRetryChecks(policy) &&
    !lot &&
    bot.portfolio.trades === 0 &&
    waitForPairRetry(closes, failedFees, costs.buyFee, level)
  )
    return hold('bots.events.noSignal');
  const { price: average } = level;
  const sizing = level.sizing.quoteCheck?.coverRetry ? { ...level.sizing, failedBuyFees: failedFees } : level.sizing;
  const confirmMs = watch
    ? pairSaleConfirmMs(policy, heldHours, closes.at(-1)!, closes.at(-2))
    : (sizing.quoteCheck?.waitForMs ?? 0);
  if (age < confirmMs) return { action: 'hold', reason: 'bots.events.noSignal', watchQuote: true };
  const reserve = codec(remainingFeeReserveCodec(bot));
  if (reserve < pairFeesAhead(costs, !!lot)) return hold('bots.flow.budgetSkipped', lot ? 'sell' : 'buy');
  // The close of the run decides whether a new position still has time. An unknown close allows none.
  const minimumHours = sizing.quoteCheck?.minimumHours;
  const lateFirst =
    minimumHours === PAIR_FIRST_ENTRY_HOURS ||
    (minimumHours === PAIR_HIGH_ENTRY_HOURS && remaining <= PAIR_LAST_ENTRY_MS);
  const time = canEnter(bot, remaining, lateFirst);
  const least = (a: bigint, b: bigint) => (a < b ? a : b);
  const spendable = time ? least(codec(spendableHoldingCodec(bot, XOR.address)), xorCodec(PAIR_MAX_ORDER_XOR)) : 0n;
  // After a late inclusion the sell threshold still comes from the completed window.
  // A new executable pool quote can reach it later even when the close did not.
  const monitored = !!range || (watch && age >= pairWatchStartMs(policy, boughtAt));
  // The resumed close is already at or above the lower of the two observations. A reserve
  // reconstruction can round just below it. Keep the exact threshold for the live pool below.
  const closedPool = monitored ? undefined : pairPoolAt(pool, closes.at(-1)!);
  const closing =
    !closedPool || decidePair(closedPool, resumedSale ? pairPrice(closedPool) : average, lot, spendable, costs, sizing);
  const decision = closing && decidePair(pool, average, lot, spendable, costs, sizing);
  if (!decision) {
    if (watch || range) return { action: 'hold', reason: 'bots.events.noSignal', watchQuote: true };
    return hold('bots.events.noSignal');
  }
  const cap = codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0');
  if (decision.side === 'sell') {
    const order = lot!.tokens;
    if (order > cap) return hold('bots.flow.budgetSkipped', 'sell');
    const timed = usesFreshPairSale(policy) && monitored;
    return {
      action: 'sell',
      amountCodec: order.toString(),
      reason: 'bots.rules.exitMatch',
      ...(timed && {
        reference: {
          pool,
          average,
          order,
          saleAt: now,
          validUntil: Math.min(now + PAIR_SALE_LIFETIME_MS, bot.sessionExpiresAt),
        },
      }),
    };
  }
  const closeAt = Math.floor(now / PAIR_HOUR_MS) * PAIR_HOUR_MS;
  // A nonce lookup or wallet prompt can cross a session cutoff between checks.
  const slowCutoff = bot.sessionExpiresAt - PAIR_RETEST_HOURS * PAIR_HOUR_MS;
  const entryWindow = (range ? dipHours : (sizing.quoteCheck?.minimumHours ?? PAIR_EXIT_ONLY_HOURS)) * PAIR_HOUR_MS;
  const validUntil = range
    ? Math.min(now + PAIR_DIP_LIFETIME_MS, closeAt + dipEnd, bot.sessionExpiresAt - entryWindow)
    : Math.min(
        closeAt + pairBuyLifetimeMs(sizing, pool),
        bot.sessionExpiresAt - entryWindow,
        policy === PAIR_SLOW_POLICY ? slowCutoff : Math.max(closeAt + PAIR_SLOW_QUOTE_MS, slowCutoff)
      );
  if (usesPairDeadline(policy) && (!Number.isSafeInteger(validUntil) || now >= validUntil))
    return hold('bots.events.noSignal');
  let { order } = decision.entry;
  const maxTokens = purchaseCap(bot);
  if (pairBuy(pool, order) > maxTokens) {
    if (policy === 'pair-v1') return hold('bots.flow.budgetSkipped', 'buy');
    const smaller = decidePair(pool, average, lot, spendable, costs, { ...sizing, maxTokens });
    if (smaller?.side !== 'buy') return hold('bots.flow.budgetSkipped', 'buy');
    order = smaller.entry.order;
  }
  return {
    action: 'buy',
    amountCodec: order.toString(),
    reason: 'bots.rules.entryMatch',
    reference: {
      pool,
      average,
      order,
      ...(usesPairDeadline(policy) && { validUntil }),
      ...(sizing.quoteCheck?.coverRetry && { coverRetry: true }),
      ...(range && { dipAt: now }),
      ...(range && repeat && dipHours === PAIR_EXIT_ONLY_HOURS && { repeatDip: true }),
      ...(retest && { retest: true }),
      ...((range?.kind === 'support' || range?.kind === 'high' || range?.kind === 'balanced') && {
        dipWindow: range.kind,
      }),
      ...(range?.firstBounce && { dipWindow: 'firstBounce' as const }),
      ...(range?.risingTarget !== undefined && { dipWindow: 'rising' as const }),
      ...(usesPairNarrowWatch(policy) &&
        range?.kind === 'narrow' &&
        dipHours === PAIR_EXIT_ONLY_HOURS && { dipWindow: 'narrow' as const }),
      ...(usesPairNarrowWatch(policy) && range?.retryOnly && !range.risingRetry && { dipWindow: 'retry' as const }),
      ...(sizing.quoteCheck?.flatRetest && { flatRetest: true as const }),
      ...(sizing.quoteCheck?.confirmedTurn && { confirmedTurn: true as const }),
      ...(minimumHours === PAIR_FLOOR_HOURS && { floorBreak: true as const }),
      ...(sizing.quoteCheck?.controlledRetry && { controlledRetry: true as const }),
      ...(range?.rebound && { dipWindow: 'rebound' as const }),
      ...(lateFirst && { lateFirst: true }),
      ...(sizing.quoteCheck && { extended: sizing.quoteCheck.extended }),
    },
  };
}

/** Recheck the original order window against the wallet clock, including a nonce or signing delay. */
function withinPurchaseWindow(
  bot: BotDefinition,
  reference: PairReference,
  clock: { at: number; expiresAt: number },
  fee: bigint
): boolean {
  const { validUntil, dipAt, dipWindow } = reference;
  const policy = bot.strategy.quotePolicy;
  if (reference.confirmedTurn || reference.flatRetest || reference.floorBreak) {
    if (!usesPairTurn(policy)) return false;
    if (reference.flatRetest && (!usesPairFlatRetest(policy) || reference.confirmedTurn)) return false;
    if (reference.floorBreak && (policy !== PAIR_ACTIVE_POLICY || reference.flatRetest || reference.confirmedTurn))
      return false;
    const minimumHours = reference.floorBreak
      ? PAIR_FLOOR_HOURS
      : usesPairFlatRetest(policy)
        ? PAIR_TURN_HOURS
        : PAIR_BOUNCE_HOURS;
    const hour = Math.floor(clock.at / PAIR_HOUR_MS) * PAIR_HOUR_MS;
    return (
      bot.portfolio.trades === 0 &&
      !codec(bot.portfolio.failedFeesCodec ?? '0') &&
      reference.extended === !!reference.floorBreak &&
      !reference.repeatDip &&
      !reference.lateFirst &&
      !reference.retest &&
      !reference.coverRetry &&
      !reference.controlledRetry &&
      dipAt === undefined &&
      dipWindow === undefined &&
      validUntil !== undefined &&
      Number.isSafeInteger(validUntil) &&
      clock.at < validUntil &&
      (reference.flatRetest || clock.at >= hour + PAIR_CONFIRM_MS) &&
      validUntil <= hour + PAIR_SLOW_QUOTE_MS &&
      validUntil <= clock.expiresAt - minimumHours * PAIR_HOUR_MS
    );
  }
  if (reference.controlledRetry || dipWindow === 'narrow' || dipWindow === 'retry') {
    if (
      !usesPairNarrowWatch(policy) ||
      bot.portfolio.trades !== 0 ||
      !reference.extended ||
      reference.repeatDip ||
      validUntil === undefined ||
      !Number.isSafeInteger(validUntil) ||
      clock.at >= validUntil
    )
      return false;
    const hour = Math.floor(clock.at / PAIR_HOUR_MS) * PAIR_HOUR_MS;
    const paid = codec(bot.portfolio.failedFeesCodec ?? '0');
    if (reference.controlledRetry)
      return (
        dipWindow === undefined &&
        dipAt === undefined &&
        !reference.retest &&
        !reference.lateFirst &&
        reference.coverRetry === true &&
        paid > 0n &&
        paid < 2n * fee &&
        clock.at >= hour + PAIR_CONFIRM_MS &&
        validUntil <= hour + PAIR_SLOW_QUOTE_MS &&
        validUntil <= clock.expiresAt - PAIR_LAST_ENTRY_MS
      );
    const retry = dipWindow === 'retry';
    if (
      retry
        ? !reference.retest || !reference.coverRetry || !paid
        : reference.retest || reference.coverRetry || reference.lateFirst
    )
      return false;
    const end = pairDipEndMs(retry ? 'retest' : 'narrow');
    const hours = retry ? PAIR_HIGH_ENTRY_HOURS : PAIR_EXIT_ONLY_HOURS;
    return (
      dipAt !== undefined &&
      Number.isSafeInteger(dipAt) &&
      dipAt >= hour + (retry ? PAIR_SLOW_QUOTE_MS : PAIR_DIP_START_MS) &&
      dipAt <= clock.at &&
      validUntil <= dipAt + PAIR_DIP_LIFETIME_MS &&
      validUntil <= hour + end &&
      validUntil <= clock.expiresAt - hours * PAIR_HOUR_MS
    );
  }
  const firstBounce = dipWindow === 'firstBounce';
  const rising = dipWindow === 'rising';
  if (firstBounce || rising) {
    if (
      !usesPairRebound(policy) ||
      !reference.retest ||
      reference.coverRetry ||
      reference.lateFirst ||
      !!reference.repeatDip !== rising ||
      (firstBounce && (bot.portfolio.trades !== 0 || codec(bot.portfolio.failedFeesCodec ?? '0') !== 0n))
    )
      return false;
  } else if (
    dipWindow !== undefined &&
    dipWindow !== 'high' &&
    dipWindow !== 'balanced' &&
    (!usesPairSupport(policy) ||
      dipAt === undefined ||
      (reference.retest ? dipWindow !== 'rebound' : dipWindow !== 'support'))
  )
    return false;
  if (reference.retest && (!usesPairRetest(policy) || dipAt === undefined)) return false;
  if (reference.repeatDip && (!usesPairRetryChecks(policy) || dipAt === undefined || !(bot.portfolio.trades >= 2)))
    return false;
  if (!usesPairDeadline(policy)) return dipAt === undefined && dipWindow === undefined;
  if (validUntil === undefined || !Number.isSafeInteger(validUntil) || clock.at >= validUntil) return false;
  const hour = Math.floor(clock.at / PAIR_HOUR_MS) * PAIR_HOUR_MS;
  if (reference.coverRetry) {
    if (
      !usesPairBalancedDip(policy) ||
      !reference.extended ||
      bot.portfolio.trades !== 0 ||
      codec(bot.portfolio.failedFeesCodec ?? '0') === 0n ||
      reference.lateFirst
    )
      return false;
    if (dipAt === undefined) {
      if (validUntil > hour + PAIR_SLOW_QUOTE_MS || validUntil > clock.expiresAt - PAIR_RETEST_HOURS * PAIR_HOUR_MS)
        return false;
    } else if (!usesPairConfirmedEntry(policy) || !reference.retest || dipWindow !== undefined || reference.repeatDip)
      return false;
  }
  if (dipWindow === 'balanced') {
    const repeat = usesPairConfirmedEntry(policy) && bot.portfolio.trades >= 2;
    if (
      !usesPairBalancedDip(policy) ||
      (!repeat && bot.portfolio.trades !== 0) ||
      !!reference.repeatDip !== repeat ||
      dipAt === undefined ||
      reference.retest ||
      reference.lateFirst
    )
      return false;
  }
  if (dipWindow === 'high')
    return (
      usesPairHighRetest(policy) &&
      bot.portfolio.trades === 0 &&
      reference.extended === true &&
      !reference.retest &&
      !reference.repeatDip &&
      dipAt !== undefined &&
      Number.isSafeInteger(dipAt) &&
      dipAt >= hour + PAIR_SLOW_QUOTE_MS &&
      dipAt <= clock.at &&
      validUntil <= dipAt + PAIR_DIP_LIFETIME_MS &&
      validUntil <= hour + PAIR_MAX_QUOTE_MS &&
      validUntil <= clock.expiresAt - PAIR_HIGH_ENTRY_HOURS * PAIR_HOUR_MS
    );
  if (reference.lateFirst) {
    return (
      dipAt === undefined &&
      reference.extended === false &&
      validUntil <= hour + PAIR_SLOW_QUOTE_MS &&
      validUntil <= clock.expiresAt - PAIR_FIRST_ENTRY_HOURS * PAIR_HOUR_MS
    );
  }
  if (dipAt !== undefined) {
    let start = usesFreshPairSale(policy) ? PAIR_RETRACE_START_MS : PAIR_DIP_START_MS;
    if (reference.retest) start = dipWindow === 'rebound' ? PAIR_WATCH_MS : PAIR_SLOW_QUOTE_MS;
    if (dipWindow === 'support' || dipWindow === 'balanced') start = PAIR_DIP_START_MS;
    const recovering = usesPairRebound(policy) && reference.coverRetry;
    const hours = firstBounce
      ? PAIR_FADE_HOURS
      : reference.repeatDip || recovering
        ? PAIR_EXIT_ONLY_HOURS
        : PAIR_BOUNCE_HOURS;
    const end = pairDipEndMs(dipWindow === 'support' ? 'support' : reference.retest ? 'retest' : 'pullback');
    return (
      watchesPairDip(policy) &&
      reference.extended === true &&
      Number.isSafeInteger(dipAt) &&
      dipAt >= hour + start &&
      dipAt <= clock.at &&
      validUntil <= dipAt + PAIR_DIP_LIFETIME_MS &&
      validUntil <= hour + end &&
      validUntil <= clock.expiresAt - hours * PAIR_HOUR_MS
    );
  }
  return (
    validUntil <= hour + PAIR_MAX_QUOTE_MS + 1 &&
    ((policy !== PAIR_SLOW_POLICY && clock.at - hour < PAIR_SLOW_QUOTE_MS) ||
      clock.expiresAt - clock.at > PAIR_RETEST_HOURS * PAIR_HOUR_MS)
  );
}

/** Only a freshly rebuilt sale of an existing delayed purchase may finish signing across UTC hours. */
export function currentPairSale(bot: BotDefinition, reference: PairReference | undefined, at: number): boolean {
  const policy = bot.strategy.quotePolicy;
  const boughtAt = bot.mode === 'live' ? bot.portfolio.openLotBlockTime : bot.state.lastTradeAt;
  const close = bot.state.lastRuleObservationAt;
  const saleAt = reference?.saleAt;
  return (
    usesFreshPairSale(policy) &&
    reference !== undefined &&
    saleAt !== undefined &&
    Number.isSafeInteger(saleAt) &&
    close !== undefined &&
    close === Math.floor(saleAt / PAIR_HOUR_MS) * PAIR_HOUR_MS &&
    saleAt >= close + pairWatchStartMs(policy, boughtAt) &&
    saleAt >= bot.state.lastEvaluatedAt &&
    boughtAt !== undefined &&
    boughtAt < close &&
    watchesPairSale(policy, boughtAt) &&
    reference.dipAt === undefined &&
    reference.dipWindow === undefined &&
    !reference.controlledRetry &&
    !reference.flatRetest &&
    !reference.floorBreak &&
    !reference.confirmedTurn &&
    !reference.coverRetry &&
    !reference.repeatDip &&
    !reference.retest &&
    !reference.lateFirst &&
    reference.validUntil === Math.min(saleAt + PAIR_SALE_LIFETIME_MS, bot.sessionExpiresAt) &&
    Number.isSafeInteger(at) &&
    at >= saleAt &&
    at < reference.validUntil
  );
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
 * decided and must still pay at the frozen recovery price. A whole-position sale must pay for the round trip.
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
      reference.saleAt === undefined &&
      fill.outputAsset === bot.assetOut.address &&
      canEnter(bot, clock.expiresAt - clock.at, reference.lateFirst) &&
      input === reference.order &&
      withinPurchaseWindow(bot, reference, clock, fee) &&
      ((bot.strategy.quotePolicy !== 'pair-v8' && !usesPairDeadline(bot.strategy.quotePolicy)) ||
        (typeof reference.extended === 'boolean' &&
          (!reference.extended ||
            input >= pairExtensionMinimum(fee, costs.sellFee) * (reference.dipWindow === 'balanced' ? 2n : 1n)))) &&
      input <= codec(spendableHoldingCodec(bot, XOR.address)) &&
      output <= purchaseCap(bot) &&
      pairFeesAhead({ buyFee: fee, sellFee: costs.sellFee }, false) <= reserve &&
      pairRecovery(reference.pool, reference.average, output, costs) >=
        pairTarget(input, fee, reference.coverRetry ? codec(bot.portfolio.failedFeesCodec ?? '0') : 0n)
    );
  return (
    lot !== null &&
    fill.inputAsset === bot.assetOut.address &&
    fill.outputAsset === bot.assetIn.address &&
    input === lot.tokens &&
    (reference?.saleAt === undefined || (reference.order === input && currentPairSale(bot, reference, clock.at))) &&
    fee <= reserve &&
    paysForLot(lot, output, fee)
  );
}
