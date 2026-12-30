import { usesWideRange, usesReboundRoom, usesFineGrid } from './drawdown-budget';
import { FPNumber } from '@/lib/substrate/math';
import { frontierQuoteFits, usesFrontierRules } from './frontier-order';
import { resilientPrincipal, retainsCash } from './resilient-order';
import { fitsCrowdedExit } from './crowd-risk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { fitsGuardedBudget, guardedFeesFit, impactBps, reducedPrincipal, type GuardedBudget } from './guarded-order';
import { addCodec, codec, fromCodec, percent, subtractCodec, toCodec } from './amounts';
import { assertTradeFunds, remainingFeeReserveCodec, spendableHoldingCodec } from './allocation';
import {
  canFundLiquidation,
  coversStressedExit,
  liquidationFeeReserve,
  liquidationMark,
  liquidationSnapshot,
  partialInput,
  saleBand,
  usesGuardedMarks,
  validStagedHolding,
  type LiquidationMark,
} from './liquidation';
import {
  isMomentumPolicy,
  acceptsRecoveryBid,
  adaptiveRepeats,
  bidImpactLimit,
  isLivePolicy,
  isPairPolicy,
  isAdaptivePolicy,
  usesGuardedRules,
  usesOrbitRules,
  usesDepthExits,
  usesStagedExits,
  usesReboundRules,
  usesRecoveryRules,
  usesDipRules,
  usesCrowdRules,
  usesResilientRules,
  usesLiquidityRules,
  usesTimingRules,
  usesPulseRules,
  isDynamicPolicy,
  isPracticeDai,
  isRecoveryPolicy,
  isReboundPolicy,
  isReservePolicy,
  isSessionPolicy,
  isSmartPolicy,
  isSuperSmartPolicy,
  minimumEntryOutput,
  minimumExitOutput,
  repeatExitMinimum,
  salePortion,
  smartPartialMinimum,
  stagedSaleFees,
  stagedSaleMinimum,
  validBudgetOpening,
  validOpeningIncrease,
  validProceedsOrder,
  isSmallRepeat,
  orbitReducedOpening,
  quotePhase,
  quoteReference,
  quoteTargetWindow,
  requiresLowImpact,
  superSmartBase,
  superSmartExitTrend,
  recoveredSmartDip,
  hasReboundRoom,
  hasWideDay,
  superSmartExpandedOrder,
  superSmartOrder,
  smartRepeatReference,
  withinReboundBidImpact,
  xorTargetReached,
  type QuoteReference,
} from './quote-target';
import {
  PAIR_IMPACT_PERCENT,
  PAIR_MAX_ORDER_XOR,
  PAIR_PROBE_XOR,
  acceptsPairFill,
  currentPairSale,
  isPairAsset,
  pairSignal,
  validPairLedger,
} from './pair-policy';
import { usesPairQuietRecovery, PAIR_MARGIN_BPS, PAIR_WINDOW, type PairPool } from './pair-rule';
import { evaluateStrategyRules, parseStrategyRules, requiredRuleCandles, roundTripBand } from './strategy-rules';
import type {
  BacktestResult,
  BacktestTrade,
  BotAsset,
  BotCandle,
  BotDefinition,
  BotEquityPoint,
  BotHistory,
  BotPortfolio,
  StrategyState,
  StrategyConfig,
  TradeProposal,
} from './types';

const PRECISION = 36;
const ZERO = new FPNumber('0', PRECISION);
const ONE = new FPNumber('1', PRECISION);
const HUNDRED = new FPNumber('100', PRECISION);
const PERCENT_SCALE = 100n * 10n ** BigInt(PRECISION);
const HOUR = 3_600_000;
const SMART_MAINNET = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

/** Live Smart retains the exact policy reviewed for that session, including resumed Orbit sessions. */
export function isLiveSmart(bot: BotDefinition): boolean {
  return bot.mode === 'live' && isLivePolicy(bot.strategy.quotePolicy);
}

/** Pin Smart to the exact preset, funding and mainnet review, including both directional costs. */
function validateLiveSmart(bot: BotDefinition): void {
  const { strategy: s, policy, portfolio, research } = bot;
  const entry = s.rules?.entry.conditions[0];
  const pair = isPairPolicy(s.quotePolicy);
  if (
    s.kind !== 'rules' ||
    s.exitFloor !== 'quote-target' ||
    s.positionMode !== 'round-trip' ||
    entry?.kind !== 'deviation' ||
    entry.window !== (pair ? PAIR_WINDOW : 168) ||
    entry.threshold !== (pair ? '0' : '50') ||
    s.amount !== (pair ? PAIR_MAX_ORDER_XOR : '3') ||
    s.intervalMs !== 6_000 ||
    s.direction !== 'below' ||
    s.threshold !== '' ||
    s.fastWindow !== 5 ||
    s.slowWindow !== 20 ||
    s.prompt !== '' ||
    bot.goal !== undefined ||
    bot.goalState !== undefined ||
    bot.discoveryCampaignId !== undefined ||
    bot.extendedSession !== true ||
    policy.sessionDurationMs !== 14 * 24 * HOUR ||
    bot.network !== SMART_MAINNET ||
    !bot.account ||
    bot.account === 'paper' ||
    typeof bot.smartDenominator !== 'string' ||
    !/^[1-9]\d{0,119}$/.test(bot.smartDenominator) ||
    policy.feeAsset.symbol !== XOR.symbol ||
    policy.feeAsset.decimals !== XOR.decimals ||
    policy.slippagePercent !== '0.5' ||
    typeof policy.maxPriceImpactPercent !== 'string' ||
    !/^(?:[2-9]|1[0-9]|20)$/.test(policy.maxPriceImpactPercent) ||
    (pair && policy.maxPriceImpactPercent !== PAIR_IMPACT_PERCENT) ||
    (usesStagedExits(s.quotePolicy) && percent(policy.maxPriceImpactPercent).gt(percent('5'))) ||
    policy.feeBudgetCodec !== toCodec('2', XOR.decimals) ||
    portfolio.initial[XOR.address] !== toCodec('10', XOR.decimals) ||
    Object.keys(portfolio.initial).length !== 2 ||
    Object.keys(portfolio.holdings).length !== 2 ||
    Object.keys(policy.maxTradeCodec).length !== 2
  )
    throw new Error('bots.errors.strategy');
  const sellMax = codec(policy.maxTradeCodec[bot.assetOut.address]);
  const cash = codec(portfolio.holdings[XOR.address]);
  const paid = codec(portfolio.feesPaidCodec);
  const reserve = codec(policy.feeBudgetCodec);
  const peak = codec(portfolio.guardPeakCodec ?? portfolio.initial[XOR.address]);
  if (
    !sellMax ||
    sellMax >= 1n << 128n ||
    codec(portfolio.holdings[bot.assetOut.address]) > sellMax ||
    cash >= 1n << 128n ||
    paid > reserve ||
    cash < reserve - paid ||
    codec(portfolio.xorDeficitCodec ?? '0') !== 0n ||
    (portfolio.trades > 0 && portfolio.guardPeakCodec === undefined) ||
    peak < codec(portfolio.initial[XOR.address]) ||
    peak < cash
  )
    throw new Error('bots.errors.policy');
  // Anchor freshness at review creation so an unchanged session can resume with the original evidence.
  const fees = research?.feeObservation;
  const buyFee = reviewedFee(research?.networkFeeXor);
  const sellFee = reviewedFee(research?.sellNetworkFeeXor);
  const sellInput = fees && codec(toCodec(fees.sellAmountIn, bot.assetOut.decimals));
  if (
    !research ||
    research.version !== 1 ||
    research.source !== 'historical' ||
    research.validation !== 'none' ||
    research.optimized !== false ||
    research.coverage !== 1 ||
    research.valuationAsset !== 'input' ||
    ![bot.createdAt, research.testedAt, research.startAt, research.endAt].every(Number.isSafeInteger) ||
    research.startAt <= 0 ||
    research.startAt % HOUR !== 0 ||
    research.endAt - research.startAt !== 335 * HOUR ||
    research.testedAt > bot.createdAt ||
    bot.createdAt - research.endAt >= HOUR + 4 * 60_000 ||
    !fees ||
    fees.genesisHash !== bot.network ||
    fees.amountIn !== (pair ? PAIR_PROBE_XOR : s.amount) ||
    !Number.isSafeInteger(fees.blockNumber) ||
    fees.blockNumber <= 0 ||
    !/^0x[0-9a-f]{64}$/i.test(fees.blockHash) ||
    !Number.isSafeInteger(fees.queriedAt) ||
    fees.queriedAt > research.testedAt ||
    fees.queriedAt < research.endAt ||
    bot.createdAt - fees.queriedAt >= 300_000 ||
    fees.finalizedAt === undefined ||
    !Number.isSafeInteger(fees.finalizedAt) ||
    fees.finalizedAt < research.endAt ||
    fees.finalizedAt > fees.queriedAt + 30_000 ||
    bot.createdAt - fees.finalizedAt > 300_000 ||
    !sellInput ||
    sellInput > sellMax ||
    !buyFee ||
    !sellFee ||
    buyFee + sellFee > reserve ||
    [research.swapFeePercent, research.sellSwapFeePercent].some((value) => !value || !percent(value, '10').gt(ZERO)) ||
    [research.priceImpactPercent, research.sellPriceImpactPercent].some(
      (value) => !value || !percent(value, policy.maxPriceImpactPercent).gt(ZERO)
    )
  )
    throw new Error('bots.errors.quote');
}

/** Parse decimal prices without accepting floats, exponent syntax, NaN, or zero. */
export function parseBotPrice(value: string): FPNumber {
  if (typeof value !== 'string' || value.length > 100 || !/^(0|[1-9]\d*)(\.\d{1,36})?$/.test(value)) {
    throw new Error('bots.errors.history');
  }
  const price = new FPNumber(value, PRECISION);
  if (!price.isFinity() || price.lte(ZERO)) throw new Error('bots.errors.history');
  return price;
}

/** Divide decimal values at 36 places without the SDK's global 20-place division limit. */
export function decimalRatio(numerator: FPNumber, denominator: FPNumber): FPNumber {
  if (!numerator.isFinity() || !denominator.isFinity() || denominator.lte(ZERO)) throw new Error('bots.errors.history');
  const scale = 10n ** BigInt(PRECISION);
  const toInteger = (value: FPNumber) => BigInt(value.value.toFixed(PRECISION, 1).replace('.', ''));
  const quotient = (toInteger(numerator) * scale) / toInteger(denominator);
  const negative = quotient < 0n;
  const digits = (negative ? -quotient : quotient).toString().padStart(PRECISION + 1, '0');
  return new FPNumber(`${negative ? '-' : ''}${digits.slice(0, -PRECISION)}.${digits.slice(-PRECISION)}`, PRECISION);
}

/** Flex never infers a missing purchase cost from the approved ceiling, including after a restart. */
function validFlexLot(bot: BotDefinition, maximum: bigint, replay?: ReplayFees): boolean {
  const base = superSmartBase(maximum);
  const {
    holdings,
    initial,
    trades,
    feesPaidCodec,
    openLotFeeCodec: paid,
    openLotPrincipalCodec: principal,
  } = bot.portfolio;
  const held = codec(holdings[bot.assetOut.address] ?? '0');
  const live = isLiveSmart(bot);
  const failed = live ? codec(bot.portfolio.failedFeesCodec ?? '0') : 0n;
  const failedSinceBuy = live ? codec(bot.portfolio.openLotFailedFeesCodec ?? '0') : 0n;
  const {
    stressedExit,
    openLotDaiCodec,
    openLotBoughtAt,
    openLotBlockTime,
    partialSaleInputCodec,
    partialSaleFeeCodec,
    partialSaleOutputCodec,
  } = bot.portfolio;
  const partial = stressedExit === true && held > 0n;
  const policy = bot.strategy.quotePolicy;
  const staged = usesDepthExits(policy) && partial;
  const {
    partialSaleFullImpactPercent,
    secondSaleFullImpactPercent,
    partialSaleFailedFeesCodec,
    priorBuyFailedFeesCodec,
  } = bot.portfolio;
  if (
    // Live buys from v6 onward require their finalized timestamp even after a later recovery.
    (live && usesReboundRules(policy) && held > 0n && openLotBlockTime === undefined) ||
    (openLotBlockTime !== undefined &&
      (!live ||
        !usesTimingRules(policy) ||
        !held ||
        !Number.isSafeInteger(openLotBlockTime) ||
        openLotBlockTime <= 0 ||
        openLotBlockTime < bot.createdAt - 300_000 ||
        !Number.isSafeInteger(bot.state.lastTradeAt) ||
        openLotBlockTime > bot.state.lastTradeAt + 30_000 ||
        (partial && openLotBoughtAt !== openLotBlockTime))) ||
    (stressedExit !== undefined && (stressedExit !== true || !usesStagedExits(policy) || trades < 2)) ||
    (!staged &&
      [
        partialSaleFullImpactPercent,
        secondSaleFullImpactPercent,
        partialSaleFailedFeesCodec,
        priorBuyFailedFeesCodec,
      ].some((v) => v !== undefined)) ||
    (!partial &&
      [openLotDaiCodec, openLotBoughtAt, partialSaleInputCodec, partialSaleFeeCodec, partialSaleOutputCodec].some(
        (v) => v !== undefined
      ))
  )
    return false;
  if (
    (bot.mode !== 'paper' && !live) ||
    failedSinceBuy > failed ||
    (!held && failedSinceBuy > 0n) ||
    failed > codec(feesPaidCodec) ||
    bot.strategy.exitFloor !== 'quote-target' ||
    bot.strategy.positionMode !== 'round-trip' ||
    bot.policy.maxTradeCodec[XOR.address] !== maximum.toString() ||
    !Number.isSafeInteger(trades) ||
    trades < 0 ||
    (stressedExit
      ? partial
        ? trades !== 2 && !(staged && trades === 3)
        : trades !== 3 && trades % 2 !== 0
      : trades % 2 !== (held ? 1 : 0))
  )
    return false;
  if (!held)
    return (
      paid === undefined &&
      principal === undefined &&
      (trades > 0 ||
        (codec(feesPaidCodec) === failed && codec(holdings[XOR.address]) + failed === codec(initial[XOR.address])))
    );
  if (paid === undefined || typeof principal !== 'string' || !/^[1-9]\d{0,119}$/.test(principal)) return false;
  const order = codec(principal);
  const fee = codec(paid);
  const fees = sizingFees(bot, replay);
  if (usesResilientRules(policy) && !resilientPrincipal(order, base, fees, policy)) return false;
  const reduced =
    usesResilientRules(policy) ||
    (usesGuardedRules(bot.strategy.quotePolicy) && reducedPrincipal(order, base)) ||
    (usesReboundRules(policy) && !partial && trades > 1 && order === (39n * base) / 40n) ||
    (policy === 'smart-v11' &&
      !partial &&
      trades > 1 &&
      order !== (77n * base) / 80n &&
      validBudgetOpening(order, base, fees, policy)) ||
    (usesOrbitRules(policy) &&
      (trades === 1 || partial) &&
      (orbitReducedOpening(order, base, policy) ||
        (usesDipRules(policy) && validBudgetOpening(order, base, fees, policy))));
  if (order > maximum || fee + failed > codec(feesPaidCodec)) return false;
  if (partial) {
    if (
      !openLotDaiCodec ||
      !partialSaleFeeCodec ||
      !partialSaleOutputCodec ||
      !Number.isSafeInteger(openLotBoughtAt) ||
      openLotBoughtAt! <= 0 ||
      codec(openLotDaiCodec) <= held ||
      !codec(partialSaleOutputCodec)
    )
      return false;
    const original = codec(openLotDaiCodec);
    const partialFee = codec(partialSaleFeeCodec);
    return (
      (staged
        ? validStagedHolding(bot) &&
          Number.isSafeInteger(bot.state.lastTradeAt) &&
          openLotBoughtAt! <= bot.state.lastTradeAt &&
          priorBuyFailedFeesCodec !== undefined &&
          partialSaleFailedFeesCodec !== undefined &&
          codec(priorBuyFailedFeesCodec) + codec(partialSaleFailedFeesCodec) + failedSinceBuy === failed
        : held === original - original / 2n && partialSaleInputCodec === (original / 2n).toString()) &&
      original <= codec(bot.policy.maxTradeCodec[bot.assetOut.address]) &&
      fee + failed + partialFee === codec(feesPaidCodec) &&
      codec(holdings[XOR.address]) + order + codec(feesPaidCodec) ===
        codec(initial[XOR.address]) + codec(partialSaleOutputCodec) &&
      (reduced || order === base || (order > base && validOpeningIncrease(order, maximum, fees ?? fee, policy)))
    );
  }
  // Recreate the balance at the buy. Failed exits pay fees after sizing and cannot change its principal.
  const gain = codec(holdings[XOR.address]) + order + fee + failedSinceBuy - codec(initial[XOR.address]);
  if (!reduced && order < base) {
    if (!usesStagedExits(policy) || trades <= 1) return false;
    if (usesRecoveryRules(policy)) {
      // All guarded bids require pre-buy cash at or below the recorded peak.
      const peak = bot.portfolio.guardPeakCodec;
      if (peak !== undefined && gain + codec(initial[XOR.address]) > codec(peak)) return false;
      if (fees === undefined) {
        // A paper replay can restore an exit without a review. The variable step
        // leaves exactly both fees unspent. The fixed step may leave more.
        const implied = gain - order;
        return (
          bot.mode === 'paper' &&
          implied >= fee &&
          (validProceedsOrder(order, base, gain, implied, policy) ||
            (order === (7n * base) / 8n && validProceedsOrder(order, base, gain, fee, policy)))
        );
      }
    }
    // The final debit reconstructs the prior cash, but the reviewed fees set the original size.
    return validProceedsOrder(order, base, gain, fees ?? fee, policy);
  }
  // The initial debit must reconcile exactly, including on reload without a current fee quote.
  if (trades === 1) {
    if (fee + failed !== codec(feesPaidCodec) || gain !== failedSinceBuy - failed) return false;
    return reduced || order === base || validOpeningIncrease(order, maximum, fees ?? fee, policy);
  }
  if (reduced || order === base) return true;
  if (isSmallRepeat(policy, order, base, gain)) {
    const peak = bot.portfolio.guardPeakCodec;
    return (
      peak !== undefined &&
      gain + codec(initial[XOR.address]) <= codec(peak) &&
      (fees === undefined ? bot.mode === 'paper' : adaptiveRepeats(policy, maximum, fees))
    );
  }
  // The signal's historical depth can select one other exact release schedule. A fresh quote never resizes it.
  if (usesStagedExits(policy) && order === superSmartExpandedOrder(maximum, gain, policy, fees ?? 0n, 300n))
    return true;
  if (isAdaptivePolicy(policy) && fees === undefined) {
    // Check all possible historical schedules for an exit. Neither can authorize another purchase.
    return (
      order === superSmartExpandedOrder(maximum, gain) ||
      order === superSmartExpandedOrder(maximum, gain, policy, 0n) ||
      (usesOrbitRules(policy) && order === superSmartExpandedOrder(maximum, gain, policy, (base * 15n) / 100n))
    );
  }
  return order === superSmartExpandedOrder(maximum, gain, policy, fees);
}

/** Reject malformed strategy settings before either simulation or live proposal generation. */
export function validateStrategy(bot: BotDefinition, replay?: ReplayFees): void {
  const s = bot.strategy;
  validateSignalTiming(s);
  checkedRules(s);
  if (isLiveSmart(bot)) {
    if (replay) throw new Error('bots.errors.strategy');
    validateLiveSmart(bot);
  } else if ((s.exitFloor === 'lot-cost' || s.exitFloor === 'quote-target') && bot.mode !== 'paper')
    throw new Error('bots.errors.strategy');
  if (isSmartPolicy(s.quotePolicy) && (bot.assetIn.symbol !== XOR.symbol || !isPracticeDai(bot.assetOut)))
    throw new Error('bots.errors.strategy');
  // Saved closes carry no pool depth, so a pair policy never runs in the shared close-only replays.
  if (
    isPairPolicy(s.quotePolicy) &&
    (replay ||
      s.exitFloor !== 'quote-target' ||
      s.positionMode !== 'round-trip' ||
      bot.assetIn.symbol !== XOR.symbol ||
      !isPairAsset(bot.assetOut) ||
      codec(toCodec(s.amount, XOR.decimals)) !== codec(toCodec(PAIR_MAX_ORDER_XOR, XOR.decimals)) ||
      !validPairLedger(bot))
  )
    throw new Error('bots.errors.strategy');
  if (isDynamicPolicy(s.quotePolicy) && !validFlexLot(bot, codec(toCodec(s.amount, XOR.decimals)), replay))
    throw new Error('bots.errors.strategy');
  // A full exit may only spend inventory acquired by this bot, never an opening allocation.
  if (
    s.positionMode === 'round-trip' &&
    (bot.assetIn.address !== XOR.address ||
      bot.assetIn.decimals !== XOR.decimals ||
      bot.policy.feeAsset.address !== XOR.address ||
      bot.portfolio.initial[bot.assetOut.address] !== '0')
  )
    throw new Error('bots.errors.strategy');
  if (
    !['dca', 'threshold', 'sma', 'ai', 'rules'].includes(s.kind) ||
    !Number.isSafeInteger(s.intervalMs) ||
    s.intervalMs < 1000 ||
    codec(toCodec(s.amount, bot.assetIn.decimals)) === 0n ||
    bot.assetIn.address === bot.assetOut.address
  )
    throw new Error('bots.errors.strategy');
  if (s.kind === 'threshold' && (!['above', 'below'].includes(s.direction) || !parseBotPrice(s.threshold))) {
    throw new Error('bots.errors.strategy');
  }
  if (
    s.kind === 'sma' &&
    (!Number.isSafeInteger(s.fastWindow) ||
      !Number.isSafeInteger(s.slowWindow) ||
      s.fastWindow < 1 ||
      s.slowWindow <= s.fastWindow ||
      s.slowWindow > 500)
  ) {
    throw new Error('bots.errors.strategy');
  }
}

/** Only a quote target can request a full sale on every warmed close without a separate exit signal. */
function checkedRules(strategy: StrategyConfig): StrategyConfig['rules'] {
  const rules = strategy.kind === 'rules' ? parseStrategyRules(strategy.rules) : undefined;
  const target = strategy.exitFloor === 'quote-target';
  const lotFloor = (strategy.exitFloor === 'lot-cost' || target) && strategy.positionMode === 'round-trip';
  if (
    (strategy.kind !== 'rules' && strategy.rules !== undefined) ||
    (strategy.quotePolicy !== undefined && !target) ||
    (strategy.exitFloor !== undefined && (!rules || (strategy.exitFloor !== 'break-even' && !lotFloor))) ||
    (strategy.positionMode !== undefined && ((!rules?.exit && !target) || strategy.positionMode !== 'round-trip'))
  )
    throw new Error('bots.errors.strategy');
  if (target) quoteTargetWindow(rules!, strategy.quotePolicy);
  return rules;
}

/** Timing is an explicit SMA opt-in; legacy strategies must never gain intrahour execution implicitly. */
function validateSignalTiming(strategy: StrategyConfig): void {
  if (
    strategy.signalTiming !== undefined &&
    (strategy.kind !== 'sma' || !['live-price', 'closed-hour'].includes(strategy.signalTiming))
  )
    throw new Error('bots.errors.strategy');
}

/** Project supported strategy fields and detach bounded rule data at every persistence or handoff boundary. */
export function copyStrategyConfig(strategy: StrategyConfig): StrategyConfig {
  validateSignalTiming(strategy);
  const rules = checkedRules(strategy);
  return {
    kind: strategy.kind,
    amount: strategy.amount,
    intervalMs: strategy.intervalMs,
    threshold: strategy.threshold,
    direction: strategy.direction,
    fastWindow: strategy.fastWindow,
    slowWindow: strategy.slowWindow,
    prompt: strategy.prompt,
    ...(strategy.signalTiming !== undefined ? { signalTiming: strategy.signalTiming } : {}),
    ...(rules ? { rules } : {}),
    ...(strategy.positionMode !== undefined ? { positionMode: strategy.positionMode } : {}),
    ...(strategy.exitFloor !== undefined ? { exitFloor: strategy.exitFloor } : {}),
    ...(strategy.quotePolicy !== undefined ? { quotePolicy: strategy.quotePolicy } : {}),
  };
}

/** Longest completed observation tail required by the deterministic signal, excluding trading state. */
export function requiredStrategyCandles(strategy: StrategyConfig): number {
  if (strategy.kind === 'sma') return strategy.slowWindow;
  if (strategy.kind !== 'rules') return 1;
  return requiredRuleCandles(parseStrategyRules(strategy.rules));
}

/**
 * A repeat bid can compare two consecutive full windows. Keep the shorter
 * history requirement for a first purchase and for any outstanding position.
 */
export function requiredSmartCloses(bot: BotDefinition): number {
  const repeat =
    usesTimingRules(bot.strategy.quotePolicy) &&
    bot.portfolio.trades > 0 &&
    codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0') === 0n;
  return requiredStrategyCandles(bot.strategy) + (repeat ? 1 : 0);
}

/**
 * A sell-only signal can restart after an observed gap inside the requested 48 hours.
 * Require a v21 or later lot from before the interruption, evidence on both sides of it
 * and the latest two consecutive closes. Callers independently verify history identity.
 */
export function canResumePairSale(
  bot: BotDefinition,
  candles: readonly BotCandle[],
  now: number,
  missing: number
): boolean {
  if (
    !usesPairQuietRecovery(bot.strategy.quotePolicy) ||
    !Number.isSafeInteger(missing) ||
    missing <= 0 ||
    !bot.portfolio.openLotPrincipalCodec ||
    !Number.isSafeInteger(now) ||
    now <= 0
  )
    return false;
  const bought = bot.mode === 'live' ? bot.portfolio.openLotBlockTime : bot.state.lastTradeAt;
  const end = now - (now % HOUR);
  if (
    !bought ||
    !Number.isSafeInteger(bought) ||
    bought < bot.createdAt - 300_000 ||
    bought > bot.state.lastTradeAt + 30_000 ||
    candles.at(-1)?.timestamp !== end ||
    candles.at(-2)?.timestamp !== end - HOUR
  )
    return false;
  const first = end - (PAIR_WINDOW - 1) * HOUR;
  let previous = 0;
  let lastGap = 0;
  let absent = 0;
  for (const candle of candles) {
    const at = candle.timestamp;
    if (!Number.isSafeInteger(at) || at <= previous || at % HOUR) return false;
    if (previous >= first && at - previous > HOUR) {
      lastGap = at - HOUR;
      absent += (at - previous) / HOUR - 1;
    }
    previous = at;
  }
  return lastGap >= bought && absent <= missing;
}

/** Super Smart measures daily moves by observation count, so every replay step must span one closed UTC hour. */
export function assertReplayCadence(
  strategy: StrategyConfig,
  candles: readonly BotCandle[],
  interval: 'hour' | 'day' = 'hour'
): void {
  if (!isSuperSmartPolicy(strategy.quotePolicy) && !isPairPolicy(strategy.quotePolicy)) return;
  const hour = 3_600_000;
  if (
    interval !== 'hour' ||
    candles.some(
      ({ timestamp }, index) =>
        timestamp % hour !== 0 || (index > 0 && timestamp - candles[index - 1].timestamp !== hour)
    )
  )
    throw new Error('bots.errors.history');
}

/** Validate strict chronology. Future observations are deliberately unavailable to strategy logic. */
function availableCandles(candles: BotCandle[], now: number): BotCandle[] {
  let previous = -1;
  const available: BotCandle[] = [];
  for (const candle of candles) {
    if (!Number.isSafeInteger(candle.timestamp) || candle.timestamp <= previous) throw new Error('bots.errors.history');
    parseBotPrice(candle.close);
    previous = candle.timestamp;
    if (candle.timestamp <= now) available.push(candle);
  }
  return available;
}

/** Return a natural amount rounded down to a real asset base unit. */
function roundedAmount(value: FPNumber, asset: BotAsset): string {
  return new FPNumber(value.value.toFixed(asset.decimals, 1), asset.decimals).toString();
}

/** Size ordinary sales by price, spendable inventory and the approved per-order limit in output-token units. */
function sellAmount(bot: BotDefinition, price: FPNumber): string {
  const { address, decimals } = bot.assetOut;
  let available = spendableHoldingCodec(bot, address);
  if (bot.strategy.positionMode === 'round-trip') return fromCodec(available, decimals);
  // Goal and campaign orders keep the sizes checked by their own admission rules.
  if (!bot.goal && !bot.goalState && !bot.discoveryCampaignId) {
    const limit = bot.policy.maxTradeCodec[address] ?? '0';
    if (codec(limit) < codec(available)) available = limit;
  }
  const desired = decimalRatio(new FPNumber(bot.strategy.amount, PRECISION), price);
  return roundedAmount(desired.min(new FPNumber(fromCodec(available, decimals), PRECISION)), bot.assetOut);
}

/** Explicit simulation costs for both directions, independent of a saved bot's earlier fee review. */
export interface ReplayFees {
  buy: { feeCodec: string; swapFeePercent: string; priceImpactPercent: string };
  sell: { feeCodec: string; swapFeePercent: string; priceImpactPercent: string };
  slippagePercent: string;
}

/** Apply each cost in XOR base units, rounding down and keeping unobserved rates distinct from zero. */
function afterRates(proceeds: bigint, rates: (string | undefined)[]): bigint | undefined {
  for (const rate of rates) {
    if (rate === undefined) return undefined;
    const deduction = codec(toCodec(rate, PRECISION));
    if (deduction >= PERCENT_SCALE) return 0n;
    proceeds = (proceeds * (PERCENT_SCALE - deduction)) / PERCENT_SCALE;
  }
  return proceeds;
}

/** Convert reviewed network costs to XOR base units without assuming a missing fee is zero. */
function reviewedFee(value?: string): bigint | undefined {
  return value === undefined ? undefined : codec(toCodec(value, XOR.decimals));
}

/** Size Adaptive from the pre-trade review, never from the fee on the resulting order. */
function sizingFees(bot: BotDefinition, replay?: ReplayFees): bigint | undefined {
  if (!isAdaptivePolicy(bot.strategy.quotePolicy)) return undefined;
  if (replay) return codec(replay.buy.feeCodec) + codec(replay.sell.feeCodec);
  const buy = reviewedFee(bot.research?.networkFeeXor);
  const sell = reviewedFee(bot.research?.sellNetworkFeeXor);
  return buy === undefined || sell === undefined ? undefined : buy + sell;
}

/** Read only credited XOR. The lot must already be closed before requesting another buy. */
function bankedXor(bot: BotDefinition): boolean {
  return (
    bot.strategy.quotePolicy === 'active-range' &&
    xorTargetReached(
      bot.strategy.quotePolicy,
      codec(bot.portfolio.initial[XOR.address]),
      codec(bot.portfolio.holdings[XOR.address])
    )
  );
}

/**
 * Reserve both network fees before entry. For paired deviation thresholds, require the
 * configured recovery to cover both swaps at the reviewed rates. A moving average can
 * shift before exit, so the optional lot-cost exit floor is checked separately.
 */
function canOpenRoundTrip(bot: BotDefinition, amount: bigint, replay?: ReplayFees): boolean {
  const target = bot.strategy.exitFloor === 'quote-target';
  const band = target ? null : roundTripBand(bot.strategy.rules!);
  const { research } = bot;
  const buy = replay ? codec(replay.buy.feeCodec) : reviewedFee(research?.networkFeeXor);
  const sell = replay ? codec(replay.sell.feeCodec) : reviewedFee(research?.sellNetworkFeeXor);
  if (buy === undefined || ((band || target) && sell === undefined)) return false;
  const fees = buy + (sell ?? buy);
  if (fees > codec(remainingFeeReserveCodec(bot))) return false;
  if (!band) return true;

  const slippage = replay?.slippagePercent ?? bot.policy.slippagePercent;
  const proceeds = afterRates(amount, [
    replay?.buy.swapFeePercent ?? research?.swapFeePercent,
    replay?.buy.priceImpactPercent ?? research?.priceImpactPercent,
    slippage,
    replay?.sell.swapFeePercent ?? research?.sellSwapFeePercent,
    replay?.sell.priceImpactPercent ?? research?.sellPriceImpactPercent,
    slippage,
  ]);
  return proceeds !== undefined && proceeds * band.sell > (amount + fees) * band.buy;
}

/** Model the full-lot sale at the supplied close, before the network fee. */
function estimatedSaleOutput(bot: BotDefinition, lot: bigint, close: string, replay?: ReplayFees): bigint | undefined {
  const { research } = bot;
  const scale = 10n ** BigInt(PRECISION + bot.assetOut.decimals - XOR.decimals);
  const gross = (lot * codec(toCodec(close, PRECISION))) / scale;
  return afterRates(gross, [
    replay?.sell.swapFeePercent ?? research?.sellSwapFeePercent,
    replay?.sell.priceImpactPercent ?? research?.sellPriceImpactPercent,
    replay?.slippagePercent ?? bot.policy.slippagePercent,
  ]);
}

/**
 * Estimate a full exit at the decision close. Completed lots cannot subsidize this one.
 * Missing research after an edit leaves the ordinary sell signal and policy checks in force.
 */
function sellRecoversLot(bot: BotDefinition, lot: bigint, close: string, replay?: ReplayFees): boolean {
  const { research, portfolio } = bot;
  const paid = replay?.buy.feeCodec ?? portfolio.openLotFeeCodec;
  const buy = paid === undefined ? reviewedFee(research?.networkFeeXor) : codec(paid);
  const sell = replay ? codec(replay.sell.feeCodec) : reviewedFee(research?.sellNetworkFeeXor);
  if (buy === undefined || sell === undefined) return true;
  const proceeds = estimatedSaleOutput(bot, lot, close, replay);
  return proceeds === undefined || proceeds >= codec(toCodec(bot.strategy.amount, XOR.decimals)) + buy + sell;
}

/**
 * Whether selling every output token at `price` keeps the bot at or above its starting input
 * capital. Proceeds are reduced by the saved sell-side pool fee and price impact; the network fee
 * is charged when the fee asset is the input asset, as for XOR-based bots. Editing a bot's limits
 * drops its research record; without saved costs the check values holdings at `price` alone, so
 * an edited bot can still exit instead of holding forever.
 */
export function sellKeepsBreakEven(bot: BotDefinition, price: FPNumber): boolean {
  const research = bot.research;
  const pool = research?.sellSwapFeePercent ?? research?.swapFeePercent ?? '0';
  const network = research?.sellNetworkFeeXor ?? research?.networkFeeXor ?? '0';
  const impact = research?.sellPriceImpactPercent ?? research?.priceImpactPercent ?? '0';
  const held = new FPNumber(
    fromCodec(bot.portfolio.holdings[bot.assetOut.address] ?? '0', bot.assetOut.decimals),
    PRECISION
  );
  const keep = (value: string) => ONE.sub(decimalRatio(new FPNumber(value, PRECISION), HUNDRED));
  let after = new FPNumber(
    fromCodec(bot.portfolio.holdings[bot.assetIn.address] ?? '0', bot.assetIn.decimals),
    PRECISION
  ).add(held.mul(price).mul(keep(pool)).mul(keep(impact)));
  if (bot.policy.feeAsset.address === bot.assetIn.address) after = after.sub(new FPNumber(network, PRECISION));
  const start = new FPNumber(
    fromCodec(bot.portfolio.initial[bot.assetIn.address] ?? '0', bot.assetIn.decimals),
    PRECISION
  );
  return after.gte(start);
}

/** Which strategies need a net sale check outside the dedicated goal, campaign and round-trip rules. */
export function checksSaleMinimum(bot: BotDefinition): boolean {
  return (
    bot.strategy.kind !== 'ai' &&
    !bot.strategy.positionMode &&
    !bot.goal &&
    !bot.goalState &&
    !bot.discoveryCampaignId &&
    (bot.strategy.exitFloor === 'break-even' || bot.policy.feeAsset.address === bot.assetIn.address)
  );
}

/**
 * Ordinary sales back to the fee asset must pay more than their own network fee. A break-even
 * sale must also recover its share of the remaining shortfall. Cross multiplication keeps token
 * quantities and budget units separate and never rounds a one-unit loss into a pass.
 */
export function acceptsSaleMinimum(bot: BotDefinition, fill: PaperFill): boolean {
  if (!checksSaleMinimum(bot)) return true;
  const { assetIn, assetOut, portfolio, policy } = bot;
  const feeInProceeds = policy.feeAsset.address === assetIn.address;
  if (
    fill.inputAsset !== assetOut.address ||
    fill.outputAsset !== assetIn.address ||
    fill.feeAsset !== policy.feeAsset.address ||
    (feeInProceeds && policy.feeAsset.decimals !== assetIn.decimals)
  )
    return false;
  // Fees in a different asset come out of its own reserved balance. Never subtract unlike units.
  const net = codec(fill.outputCodec) - (feeInProceeds ? codec(fill.feeCodec) : 0n);
  if (net <= 0n || bot.strategy.exitFloor !== 'break-even') return net > 0n;
  const held = codec(spendableHoldingCodec(bot, assetOut.address));
  const sold = codec(fill.inputCodec);
  const shortfall = codec(portfolio.initial[assetIn.address]) - codec(portfolio.holdings[assetIn.address]);
  return sold > 0n && sold <= held && net * held >= shortfall * sold;
}

/** Compute a window mean over completed observations, using exact decimal arithmetic. */
function mean(candles: BotCandle[], window: number): FPNumber {
  return decimalRatio(
    candles.slice(-window).reduce((sum, candle) => sum.add(parseBotPrice(candle.close)), ZERO),
    new FPNumber(String(window), PRECISION)
  );
}

/**
 * Whether a rules strategy has already consumed the latest completed close in `candles`.
 * `evaluateStrategy` can then only hold, so a scheduler may skip such evaluations until a newer close arrives.
 */
export function ruleCloseConsumed(bot: BotDefinition, candles: BotCandle[], now: number): boolean {
  const consumed = bot.state.lastRuleObservationAt;
  if (bot.strategy.kind !== 'rules' || consumed === undefined || !Number.isSafeInteger(consumed) || consumed < 0)
    return false;
  const latest = availableCandles(candles, now).at(-1);
  return latest !== undefined && latest.timestamp <= consumed;
}

/** Freeze only completed closes. The order size and the entry screen must see the same reference. */
function entryReference(bot: BotDefinition, observed: BotCandle[]): QuoteReference {
  const { rules, quotePolicy } = bot.strategy;
  const window = quoteTargetWindow(rules!, quotePolicy);
  const closes = observed.slice(-window).map((candle) => BigInt(toCodec(candle.close, PRECISION)));
  return quoteReference(closes, rules!, quotePolicy, bot.portfolio.trades === 0);
}

/** Convert signed-off percentage strings to conservative whole basis points. */
function guardedRate(percent: string): bigint {
  return impactBps(codec(toCodec(percent, PRECISION)), PERCENT_SCALE);
}

/** A missing public quote or unrecorded peak after trading cannot authorize a new guarded purchase. */
function paperBudget(bot: BotDefinition, impact: bigint | undefined, replay?: ReplayFees): GuardedBudget | undefined {
  const buy = replay?.buy.swapFeePercent ?? bot.research?.swapFeePercent;
  const sell = replay?.sell.swapFeePercent ?? bot.research?.sellSwapFeePercent;
  if (impact === undefined || buy === undefined || sell === undefined) return;
  const { portfolio } = bot;
  if (portfolio.trades > 0 && portfolio.guardPeakCodec === undefined) return;
  const cash = codec(portfolio.holdings[XOR.address]);
  const initial = codec(portfolio.initial[XOR.address]);
  const peak = codec(portfolio.guardPeakCodec ?? portfolio.initial[XOR.address]);
  if (peak < initial || peak < cash) return;
  return {
    cash,
    peak,
    limitBps: guardedRate(bot.policy.maxPriceImpactPercent),
    impactBps: impact,
    costBps:
      guardedRate(buy) + guardedRate(sell) + 2n * guardedRate(replay?.slippagePercent ?? bot.policy.slippagePercent),
  };
}

/** Compute the proposed Flex debit again at admission without consulting the execution price. */
function flexOrder(bot: BotDefinition, reference: QuoteReference, maximum: bigint, replay?: ReplayFees): bigint {
  if (bot.portfolio.stressedExit) return 0n;
  const { trades, holdings, initial } = bot.portfolio;
  // Repeated failed purchases can drain the fee reserve without ever opening a lot.
  if (
    usesCrowdRules(bot.strategy.quotePolicy) &&
    codec(bot.portfolio.failedFeesCodec ?? '0') > 0n &&
    codec(holdings[XOR.address]) < codec(initial[XOR.address])
  )
    return 0n;
  const gain = trades ? codec(holdings[XOR.address]) - codec(initial[XOR.address]) : undefined;
  const fees = sizingFees(bot, replay);
  if (isAdaptivePolicy(bot.strategy.quotePolicy) && fees === undefined) return 0n;
  if (usesGuardedRules(bot.strategy.quotePolicy)) {
    const frozen = reference.budget;
    const current = paperBudget(bot, frozen?.impactBps, replay);
    if (
      !frozen ||
      !current ||
      current.cash !== frozen.cash ||
      current.peak !== frozen.peak ||
      current.limitBps !== frozen.limitBps ||
      current.costBps !== frozen.costBps
    )
      return 0n;
  }
  const buyFee = usesFrontierRules(bot.strategy.quotePolicy)
    ? replay
      ? codec(replay.buy.feeCodec)
      : reviewedFee(bot.research?.networkFeeXor)
    : undefined;
  const order = superSmartOrder(maximum, reference, gain, fees, buyFee);
  return order > 0n && order <= maximum ? order : 0n;
}

/** Reserves from a verified quote. Without them a pair policy can only hold. */
function pairPool(pool: BotCandle['pool']): PairPool | undefined {
  return pool && { xor: codec(pool.xorCodec), token: codec(pool.tokenCodec) };
}

/**
 * Evaluate one deterministic signal. `close` is assetOut's price in assetIn.
 * The caller updates lastTradeAt only after a fill; proposals never imply execution.
 */
export function evaluateStrategy(
  bot: BotDefinition,
  candles: BotCandle[],
  now: number,
  replayFees?: ReplayFees,
  guardedImpactPercent?: string,
  pool?: BotCandle['pool'],
  missingHours = 0
): {
  proposal: TradeProposal;
  state: StrategyState;
  blockedAction?: 'buy' | 'sell';
  /** Sized input for a declined Flex purchase in the research trace. */
  blockedAmount?: string;
  quoteReference?: QuoteReference;
  /** Frozen on the completed signal, before requesting a repeat sale quote. */
  saleTrend?: boolean;
  recoveredDip?: boolean;
  /** Range from the completed candles of an opening, before a quote is requested. */
  reboundRoom?: boolean;
  /** Last completed 24-hour range for a v21 whole opening. */
  openingDayWide?: boolean;
} {
  validateStrategy(bot, replayFees);
  if (!Number.isSafeInteger(now) || now < 0 || now < bot.state.lastEvaluatedAt) throw new Error('bots.errors.strategy');
  const state: StrategyState = { ...bot.state, lastEvaluatedAt: now };
  const hold = (reason: string, blockedAction?: 'buy' | 'sell', blockedAmount?: string) => ({
    proposal: { action: 'hold', amount: '0', reason } as TradeProposal,
    state,
    ...(blockedAction ? { blockedAction } : {}),
    ...(blockedAmount !== undefined ? { blockedAmount } : {}),
  });
  const observed = availableCandles(candles, now);
  const latest = observed.at(-1);
  const resumedSale = canResumePairSale(bot, observed, now, missingHours);
  if (isLiveSmart(bot)) {
    const required = resumedSale ? 2 : requiredSmartCloses(bot);
    const tail = observed.slice(-required);
    if (tail.length !== required || latest?.timestamp !== Math.floor(now / HOUR) * HOUR)
      throw new Error('bots.errors.history');
    assertReplayCadence(bot.strategy, tail);
  }
  if (!latest) return hold('bots.events.noData');
  if (bot.strategy.kind === 'sma' && bot.strategy.signalTiming === 'live-price') {
    const consumed = bot.state.lastLiveObservationAt;
    if (consumed !== undefined && (!Number.isSafeInteger(consumed) || consumed < 0))
      throw new Error('bots.errors.strategy');
    if (consumed !== undefined && latest.timestamp <= consumed) return hold('bots.events.noSignal');
    if (observed.length < bot.strategy.slowWindow) return hold('bots.events.warmup');
    state.lastLiveObservationAt = latest.timestamp;
  }
  let ruleSignal: ReturnType<typeof evaluateStrategyRules> | undefined;
  if (bot.strategy.kind === 'rules') {
    const consumed = bot.state.lastRuleObservationAt;
    if (consumed !== undefined && (!Number.isSafeInteger(consumed) || consumed < 0))
      throw new Error('bots.errors.strategy');
    if (consumed !== undefined && latest.timestamp <= consumed) return hold('bots.events.noSignal');
    if (!resumedSale) {
      ruleSignal = evaluateStrategyRules(bot.strategy.rules!, observed.slice(-requiredStrategyCandles(bot.strategy)));
      if (!ruleSignal.ready) return hold('bots.events.warmup');
    }
    // A rejected or absent fill must not retry the same completed close on a later timer tick.
    state.lastRuleObservationAt = latest.timestamp;
  }
  if (bot.portfolio.openLotDaiCodec && bot.state.lastTradeAt >= Math.floor(now / HOUR) * HOUR)
    return hold('bots.events.interval');
  if (bot.state.lastTradeAt > 0 && now - bot.state.lastTradeAt < bot.strategy.intervalMs) {
    return hold('bots.events.interval');
  }
  if (isPairPolicy(bot.strategy.quotePolicy)) {
    const tail = observed.slice(resumedSale ? -2 : -PAIR_WINDOW);
    assertReplayCadence(bot.strategy, tail);
    const closes = tail.map((candle) => BigInt(toCodec(candle.close, PRECISION)));
    const signal = pairSignal(bot, closes, pairPool(pool), now, resumedSale);
    if (signal.action === 'hold') {
      // A watched dip or sale may use a fresh valuation until the first proposal.
      // Never retry a proposal, even if the wallet subsequently declines it.
      if (signal.watchQuote) {
        if (bot.state.lastRuleObservationAt === undefined) delete state.lastRuleObservationAt;
        else state.lastRuleObservationAt = bot.state.lastRuleObservationAt;
      }
      return hold(signal.reason, signal.blocked);
    }
    const asset = signal.action === 'buy' ? bot.assetIn : bot.assetOut;
    return {
      proposal: {
        action: signal.action,
        amount: fromCodec(signal.amountCodec, asset.decimals),
        reason: signal.reason,
      },
      state,
      ...(signal.reference
        ? {
            quoteReference: {
              price36: signal.reference.average,
              bufferPercent: PAIR_MARGIN_BPS / 100n,
              pair: signal.reference,
            },
          }
        : {}),
    };
  }
  if (bot.strategy.kind === 'ai') return hold('bots.events.aiRequired');
  const price = parseBotPrice(latest.close);
  let action: TradeProposal['action'] = 'hold';
  let reason = 'bots.events.noSignal';
  if (ruleSignal) {
    const checkLot =
      bot.strategy.exitFloor === 'quote-target' &&
      bot.strategy.rules!.exit === null &&
      codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0') > 0n;
    if (ruleSignal.exit || checkLot) {
      action = 'sell';
      reason = 'bots.rules.exitMatch';
    } else if (ruleSignal.entry) {
      action = 'buy';
      reason = 'bots.rules.entryMatch';
    }
  } else if (bot.strategy.kind === 'dca') {
    action = 'buy';
    reason = 'bots.events.scheduled';
  } else if (bot.strategy.kind === 'threshold') {
    const threshold = parseBotPrice(bot.strategy.threshold);
    if (bot.strategy.direction === 'below' && price.lte(threshold)) action = 'buy';
    if (bot.strategy.direction === 'above' && price.gte(threshold)) action = 'sell';
    if (action !== 'hold') reason = 'bots.events.threshold';
  } else {
    if (observed.length < bot.strategy.slowWindow) return hold('bots.events.warmup');
    const difference = mean(observed, bot.strategy.fastWindow).sub(mean(observed, bot.strategy.slowWindow));
    const signal = difference.gt(ZERO) ? 1 : difference.lt(ZERO) ? -1 : 0;
    // Repeated price samples are not separate crossovers. A zero line retains the last nonzero side.
    const previous = bot.state.previousSignal;
    if (signal !== 0) state.previousSignal = signal;
    if (previous !== undefined && previous !== 0 && signal !== 0 && previous !== signal) {
      action = signal > 0 ? 'buy' : 'sell';
      reason = 'bots.events.crossover';
    }
  }
  if (action === 'hold') return hold(reason);
  if (action === 'sell' && bot.strategy.exitFloor === 'break-even' && !sellKeepsBreakEven(bot, price))
    return hold('bots.events.breakEven', action);
  let reference: QuoteReference | undefined;
  let sized: string | undefined;
  if (action === 'buy' && isDynamicPolicy(bot.strategy.quotePolicy)) {
    reference = entryReference(bot, observed);
    if (usesGuardedRules(bot.strategy.quotePolicy)) {
      const impact = replayFees?.buy.priceImpactPercent ?? guardedImpactPercent;
      if (impact === undefined) return hold('bots.events.noData', action);
      reference.budget = paperBudget(bot, guardedRate(impact), replayFees);
    }
    const maximum = codec(toCodec(bot.strategy.amount, XOR.decimals));
    if (usesTimingRules(bot.strategy.quotePolicy) && bot.portfolio.trades > 0) {
      const span = quoteTargetWindow(bot.strategy.rules!, bot.strategy.quotePolicy);
      if (observed.length > span) {
        const tail = observed.slice(-span - 1);
        assertReplayCadence(bot.strategy, tail);
        const gain = codec(bot.portfolio.holdings[XOR.address]) - codec(bot.portfolio.initial[XOR.address]);
        reference = smartRepeatReference(
          reference,
          BigInt(toCodec(tail[span - 1].close, PRECISION)),
          gain,
          maximum,
          () => entryReference(bot, tail.slice(0, -1))
        );
      }
    }
    const order = flexOrder(bot, reference, maximum, replayFees);
    sized = fromCodec(order.toString(), XOR.decimals);
    if (!order || reference.momentum?.blocked) return hold('bots.events.noSignal', action, sized);
  }
  const amount = action === 'buy' ? (sized ?? bot.strategy.amount) : sellAmount(bot, price);
  if (new FPNumber(amount, PRECISION).isZero()) return hold('bots.events.noAllocation', action);
  const input = action === 'buy' ? bot.assetIn : bot.assetOut;
  const inputCodec = toCodec(amount, input.decimals);
  if (bot.strategy.positionMode === 'round-trip') {
    const replay = bot.mode === 'paper' ? replayFees : undefined;
    if (action === 'buy') {
      if (codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0') > 0n) return hold('bots.events.noSignal');
      if (bankedXor(bot)) return hold('bots.discovery.outcome.target');
      if (!canOpenRoundTrip(bot, codec(inputCodec), replay)) return hold('bots.flow.budgetSkipped', action, sized);
    } else if (codec(inputCodec) > codec(bot.policy.maxTradeCodec[input.address] ?? '0'))
      return hold('bots.flow.budgetSkipped', action);
    else if (bot.strategy.exitFloor === 'lot-cost' && !sellRecoversLot(bot, codec(inputCodec), latest.close, replay))
      return hold('bots.events.breakEven', action);
  }
  try {
    assertTradeFunds(bot, input.address, inputCodec);
  } catch (error) {
    if (error instanceof Error && ['bots.errors.balance', 'bots.errors.feeBudget'].includes(error.message)) {
      return hold('bots.events.noAllocation', action, sized);
    }
    throw error;
  }
  if (action === 'buy' && bot.strategy.exitFloor === 'quote-target') {
    reference ??= entryReference(bot, observed);
    if (reference.momentum?.blocked) return hold('bots.events.noSignal');
    return {
      proposal: { action, amount, reason },
      state,
      quoteReference: reference,
    };
  }
  if (
    action === 'sell' &&
    isSuperSmartPolicy(bot.strategy.quotePolicy) &&
    (bot.portfolio.trades > 1 || usesPulseRules(bot.strategy.quotePolicy))
  ) {
    const opening = usesReboundRoom(bot.strategy.quotePolicy) && bot.portfolio.trades === 1;
    const closes = observed.slice(opening ? -48 : -25).map((candle) => BigInt(toCodec(candle.close, PRECISION)));
    return {
      proposal: { action, amount, reason },
      state,
      ...(usesDipRules(bot.strategy.quotePolicy) && bot.portfolio.trades === 1
        ? { recoveredDip: recoveredSmartDip(closes) }
        : {}),
      ...(opening ? { reboundRoom: hasReboundRoom(closes) } : {}),
      ...(opening && usesWideRange(bot.strategy.quotePolicy) ? { openingDayWide: hasWideDay(closes) } : {}),
      saleTrend: superSmartExitTrend(
        closes,
        bot.portfolio.trades === 1 || !!bot.portfolio.openLotDaiCodec,
        bot.strategy.quotePolicy
      ),
    };
  }
  return { proposal: { action, amount, reason }, state };
}

export interface PaperFill {
  inputAsset: string;
  inputCodec: string;
  outputAsset: string;
  outputCodec: string;
  feeAsset: string;
  feeCodec: string;
  /** Absolute impact from the reviewed SDK quote when a repeat needs extra headroom. */
  priceImpactPercent?: string;
  /** Fresh whole-position impact used to size a partial sale. */
  fullSaleImpactPercent?: string;
}

/** Leave one distinct UTC close for each remaining sale. Older grants retain their original timing. */
export function hasStagedExitTime(bot: BotDefinition, input: bigint, at?: number): boolean {
  const policy = bot.strategy.quotePolicy;
  if (!usesDepthExits(policy)) return true;
  const held = codec(bot.portfolio.holdings[bot.assetOut.address]);
  if (input <= 0n || input > held) return false;
  if (input === held) return true;
  if (at === undefined || !Number.isSafeInteger(at) || at < 0 || !Number.isSafeInteger(bot.sessionExpiresAt))
    return false;
  const remaining = Number(stagedSaleFees(policy, held, input, bot.portfolio.trades - 1) - 1n);
  return (Math.floor(at / HOUR) + remaining) * HOUR < bot.sessionExpiresAt;
}

/** Validate sale capacity and the protective floor independently of the voluntary target. */
export function smartSaleAllowed(
  bot: BotDefinition,
  input: bigint,
  minimum: bigint,
  fee: bigint,
  impact?: string,
  fullImpact?: string,
  at?: number
): boolean {
  if (!usesStagedExits(bot.strategy.quotePolicy) || impact === undefined || input <= 0n) return false;
  const held = codec(bot.portfolio.holdings[bot.assetOut.address]);
  const split = input !== held;
  const band = saleBand(bot, impact);
  if (
    band === 'blocked' ||
    (split
      ? fullImpact === undefined ||
        saleBand(bot, fullImpact) !== 'blocked' ||
        input !== partialInput(bot, fullImpact) ||
        !hasStagedExitTime(bot, input, at)
      : fullImpact !== undefined) ||
    !canFundLiquidation(bot, held, liquidationFeeReserve(bot, fee, input))
  )
    return false;
  return (
    (!split && !bot.portfolio.stressedExit && band === 'ordinary') ||
    coversStressedExit(bot, minimum, fee, input, fullImpact)
  );
}

/** Carry the original lot and actual cumulative receipts through each smaller sale until flat. */
export function recordSmartSale(
  portfolio: BotPortfolio,
  boughtAt: number,
  held: bigint,
  sold: bigint,
  output: string,
  fee: string,
  stressed: boolean,
  stagedImpact?: string
): void {
  if (stressed || sold !== held) portfolio.stressedExit = true;
  if (sold < held) {
    if (stagedImpact !== undefined) {
      const failed = portfolio.openLotFailedFeesCodec ?? '0';
      if (portfolio.openLotDaiCodec === undefined) {
        portfolio.partialSaleFullImpactPercent = stagedImpact;
        portfolio.priorBuyFailedFeesCodec = subtractCodec(portfolio.failedFeesCodec ?? '0', failed);
      } else portfolio.secondSaleFullImpactPercent = stagedImpact;
      portfolio.partialSaleFailedFeesCodec = addCodec(portfolio.partialSaleFailedFeesCodec ?? '0', failed);
    }
    portfolio.openLotBoughtAt ??= boughtAt;
    portfolio.openLotDaiCodec ??= held.toString();
    portfolio.partialSaleInputCodec ??= sold.toString();
    portfolio.partialSaleFeeCodec = addCodec(portfolio.partialSaleFeeCodec ?? '0', fee);
    portfolio.partialSaleOutputCodec = addCodec(portfolio.partialSaleOutputCodec ?? '0', output);
  } else {
    delete portfolio.openLotDaiCodec;
    delete portfolio.openLotBoughtAt;
    delete portfolio.partialSaleInputCodec;
    delete portfolio.partialSaleFeeCodec;
    delete portfolio.partialSaleOutputCodec;
    delete portfolio.partialSaleFullImpactPercent;
    delete portfolio.secondSaleFullImpactPercent;
    delete portfolio.partialSaleFailedFeesCodec;
    delete portfolio.priorBuyFailedFeesCodec;
    delete portfolio.openLotPrincipalCodec;
    delete portfolio.openLotFeeCodec;
  }
  delete portfolio.openLotFailedFeesCodec;
}

/**
 * Compare an already policy-checked quote's minimum output with the frozen entry reference
 * or the current lot's actual purchase cost. Recheck the fee reserve at the fresh fee.
 * Only a validated fill-time clock may relax a target or admit a deadline-bound purchase.
 */
export function acceptsPaperQuote(
  bot: BotDefinition,
  fill: PaperFill,
  reference?: QuoteReference,
  replay?: ReplayFees,
  clock?: {
    at: number;
    expiresAt: number;
    saleTrend?: boolean;
    recoveredDip?: boolean;
    reboundRoom?: boolean;
    openingDayWide?: boolean;
  }
): boolean {
  if (bot.strategy.exitFloor !== 'quote-target') {
    if (isLiveSmart(bot)) return false;
    return fill.inputAsset === bot.assetIn.address || acceptsSaleMinimum(bot, fill);
  }
  if (bot.strategy.positionMode !== 'round-trip' || fill.feeAsset !== XOR.address) return false;
  if (bot.mode !== 'paper') {
    if (
      !isLiveSmart(bot) ||
      replay ||
      !clock ||
      bot.status !== 'running' ||
      clock.expiresAt !== bot.sessionExpiresAt ||
      clock.at >= clock.expiresAt ||
      clock.at < bot.state.lastEvaluatedAt ||
      (bot.state.lastRuleObservationAt !== Math.floor(clock.at / HOUR) * HOUR &&
        !(fill.inputAsset === bot.assetOut.address && currentPairSale(bot, reference?.pair, clock.at))) ||
      !codec(fill.feeCodec) ||
      fill.priceImpactPercent === undefined ||
      (fill.inputAsset === bot.assetIn.address &&
        percent(fill.priceImpactPercent).gt(percent(bot.policy.maxPriceImpactPercent)))
    )
      return false;
    validateStrategy(bot);
  }
  const policy = bot.strategy.quotePolicy;
  if (isPairPolicy(policy))
    return !replay && validPairLedger(bot) && acceptsPairFill(bot, fill, reference?.pair, clock);
  const { trades, openLotFeeCodec: paid } = bot.portfolio;
  const momentum = isMomentumPolicy(policy);
  let remainingMs: number | undefined;
  if (isSessionPolicy(policy)) {
    if (!clock || !Number.isSafeInteger(clock.at) || clock.at < 0 || !Number.isSafeInteger(clock.expiresAt))
      throw new Error('bots.errors.session');
    if (
      usesDepthExits(policy) &&
      (fill.fullSaleImpactPercent !== undefined || bot.portfolio.openLotDaiCodec) &&
      (clock.expiresAt !== bot.sessionExpiresAt || clock.at >= clock.expiresAt)
    )
      return false;
    remainingMs = clock.expiresAt - clock.at;
  }
  const phase = quotePhase(policy, remainingMs, trades === 0);
  const maximum = codec(toCodec(bot.strategy.amount, XOR.decimals));
  const flex = isDynamicPolicy(policy);
  if (flex && !validFlexLot(bot, maximum, replay)) return false;
  const fee = codec(fill.feeCodec);
  const reserve = codec(remainingFeeReserveCodec(bot));
  const output = codec(fill.outputCodec);
  const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
  // Each full round trip adds exactly two fills. A corrupt counter cannot establish the lot's terms.
  if (
    isReservePolicy(policy) &&
    (!Number.isSafeInteger(trades) || trades < 0 || (!bot.portfolio.stressedExit && trades % 2 !== (held ? 1 : 0)))
  )
    return false;
  if (momentum && held === 0n && paid !== undefined) return false;
  if (fill.inputAsset === bot.assetIn.address) {
    if (bot.portfolio.stressedExit) return false;
    if (reference?.momentum?.blocked || reference?.momentum?.rebound !== (isReboundPolicy(policy) ? policy : undefined))
      return false;
    let order = maximum;
    if (flex) {
      if (
        held ||
        !reference?.momentum?.recovery ||
        !reference.smart?.support?.sustained ||
        reference.smart.firstPurchase !== (trades === 0)
      )
        return false;
      order = flexOrder(bot, reference, maximum, replay);
      if (!order) return false;
    }
    if (codec(fill.inputCodec) !== order) return false;
    const sellFee = replay ? codec(replay.sell.feeCodec) : reviewedFee(bot.research?.sellNetworkFeeXor);
    if (sellFee === undefined) return false;
    if (
      !usesFrontierRules(policy) &&
      usesGuardedRules(policy) &&
      !guardedFeesFit(order, superSmartBase(maximum), fee + sellFee)
    )
      return false;
    // A fee move across the 12% or 15% bands must not authorize a different
    // size. Keep the original signal and decline the offer on disagreement.
    if (usesOrbitRules(policy) && sizingFees(bot, replay) !== fee + sellFee) {
      const gain = trades
        ? codec(bot.portfolio.holdings[XOR.address]) - codec(bot.portfolio.initial[XOR.address])
        : undefined;
      if (!reference || superSmartOrder(maximum, reference, gain, fee + sellFee, fee) !== order) return false;
    }
    // A new fee can invalidate a larger order, but cannot authorize resizing it after the signal.
    const largerOpening = requiresLowImpact(policy, maximum, order, trades === 0);
    if (largerOpening && !validOpeningIncrease(order, maximum, fee + sellFee, policy)) return false;
    if (
      isAdaptivePolicy(policy) &&
      !largerOpening &&
      order > superSmartBase(maximum) &&
      adaptiveRepeats(policy, maximum, sizingFees(bot, replay)) !== adaptiveRepeats(policy, maximum, fee + sellFee)
    )
      return false;
    const reentry =
      isReservePolicy(policy) && trades > 0 && remainingMs !== undefined
        ? {
            policy,
            remainingMs,
            settledGain: codec(bot.portfolio.holdings[XOR.address]) - codec(bot.portfolio.initial[XOR.address]),
          }
        : undefined;
    // The controller already checked the ordinary ceiling. Only now do we know the actual fee on this buy.
    if (isReboundPolicy(policy) && (replay || isSmartPolicy(policy))) {
      const limit = bidImpactLimit(policy, order, fee + sellFee, reentry?.settledGain);
      const impact = replay ? replay.buy.priceImpactPercent : fill.priceImpactPercent;
      if (impact === undefined || !withinReboundBidImpact(impact, bot.policy.maxPriceImpactPercent, limit))
        return false;
      if (
        usesFrontierRules(policy) &&
        !frontierQuoteFits(
          order,
          fee,
          sellFee,
          reference?.budget,
          reference?.regime,
          guardedRate(impact),
          policy,
          trades === 0
        )
      )
        return false;
      if (policy === 'smart-v12' && !retainsCash(order, fee, reference?.budget)) return false;
      if (
        usesCrowdRules(policy) &&
        !fitsCrowdedExit(
          order,
          fee,
          sellFee,
          reference?.budget,
          reference?.regime,
          guardedRate(impact),
          trades === 0,
          reserve
        )
      )
        return false;
      if (largerOpening && percent(impact).gt(percent('2.5'))) return false;
      if (
        usesGuardedRules(policy) &&
        (!reference?.budget ||
          !reference.regime ||
          !fitsGuardedBudget(order, fee + sellFee, reference.budget, reference.regime, guardedRate(impact)))
      )
        return false;
    }
    return (
      phase === 'regular' &&
      held === 0n &&
      !bankedXor(bot) &&
      fill.outputAsset === bot.assetOut.address &&
      output <= codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0') &&
      typeof reference?.price36 === 'bigint' &&
      reference.price36 > 0n &&
      typeof reference.bufferPercent === 'bigint' &&
      reference.bufferPercent >= 0n &&
      fee + sellFee <= reserve &&
      (!isRecoveryPolicy(policy) ||
        (remainingMs !== undefined &&
          acceptsRecoveryBid(
            reference,
            remainingMs,
            bot.assetOut.decimals,
            order,
            fee,
            sellFee,
            output,
            reentry?.settledGain,
            maximum
          ))) &&
      output >=
        minimumEntryOutput(
          reference.price36,
          bot.assetOut.decimals,
          order,
          fee,
          sellFee,
          reference.bufferPercent,
          reentry,
          momentum && remainingMs !== undefined
            ? {
                reference,
                remainingMs,
                maximum,
                slippage:
                  isSuperSmartPolicy(policy) && reentry
                    ? {
                        numerator: codec(toCodec(replay?.slippagePercent ?? bot.policy.slippagePercent, PRECISION)),
                        denominator: PERCENT_SCALE,
                      }
                    : undefined,
              }
            : undefined
        )
    );
  }
  const input = codec(fill.inputCodec);
  const saleImpact = replay?.sell.priceImpactPercent ?? fill.priceImpactPercent;
  if (
    fill.inputAsset !== bot.assetOut.address ||
    fill.outputAsset !== bot.assetIn.address ||
    held === 0n ||
    paid === undefined ||
    (usesStagedExits(policy)
      ? !smartSaleAllowed(bot, input, output, fee, saleImpact, fill.fullSaleImpactPercent, clock?.at)
      : input !== held ||
        ((replay || isLiveSmart(bot)) &&
          isReboundPolicy(policy) &&
          percent(saleImpact ?? '100').gt(percent(bot.policy.maxPriceImpactPercent)))) ||
    (usesGuardedRules(policy) &&
      percent(replay?.sell.priceImpactPercent ?? fill.priceImpactPercent ?? '100').gt(percent('14.99'))) ||
    fee > reserve
  )
    return false;
  const buyFee = codec(paid);
  if (momentum && buyFee > codec(bot.portfolio.feesPaidCodec)) return false;
  const order = flex ? codec(bot.portfolio.openLotPrincipalCodec!) : maximum;
  // Keep v6 and later on the pre-buy funding tier. Failed sales still increase the cash minimum below.
  const firstLot = trades === 1 || !!bot.portfolio.openLotDaiCodec;
  const failed = isLiveSmart(bot) ? codec(bot.portfolio.openLotFailedFeesCodec ?? '0') : 0n;
  const failedSinceBuy = usesReboundRules(policy) ? failed : 0n;
  const settledGain =
    momentum && !firstLot
      ? codec(bot.portfolio.holdings[XOR.address]) +
        order +
        buyFee +
        failedSinceBuy -
        codec(bot.portfolio.initial[XOR.address])
      : 0n;
  // Reconciliation advances the local cooldown even when a purchase finalized hours before.
  // Retain the original purchase time across partial sales and preserve untimed legacy lots.
  const includedAt = isLiveSmart(bot) && usesTimingRules(policy) ? bot.portfolio.openLotBlockTime : undefined;
  const boughtAt = includedAt ?? bot.portfolio.openLotBoughtAt ?? bot.state.lastTradeAt;
  if (bot.portfolio.openLotDaiCodec && (!clock || bot.state.lastTradeAt >= Math.floor(clock.at / HOUR) * HOUR))
    return false;
  const ageMs =
    clock && Number.isSafeInteger(boughtAt) && boughtAt > 0 && boughtAt <= clock.at ? clock.at - boughtAt : undefined;
  if (isLiveSmart(bot) && ageMs === undefined) return false;
  const timed = minimumExitOutput(
    order,
    buyFee,
    fee,
    policy,
    remainingMs,
    ageMs,
    firstLot,
    settledGain,
    clock?.saleTrend,
    maximum,
    trades === 1 && input === held && clock?.recoveredDip === true,
    trades === 1 && input === held && clock?.reboundRoom === true,
    trades === 1 && input === held ? clock?.openingDayWide : undefined
  );
  const whole =
    usesFineGrid(policy) && !firstLot && input === held && saleImpact !== undefined
      ? repeatExitMinimum(timed, order, buyFee, fee, guardedRate(saleImpact), policy)
      : timed;
  const original = codec(bot.portfolio.openLotDaiCodec ?? held.toString());
  if (usesRecoveryRules(policy) && trades === 1 && input < held)
    return output >= smartPartialMinimum(whole, order, maximum, buyFee, fee, input, original, ageMs, policy) + failed;
  if (usesDepthExits(policy)) {
    const received =
      codec(bot.portfolio.partialSaleOutputCodec ?? '0') -
      codec(bot.portfolio.partialSaleFeeCodec ?? '0') -
      codec(bot.portfolio.partialSaleFailedFeesCodec ?? '0');
    return (
      output >=
      stagedSaleMinimum(
        whole - fee,
        held,
        input,
        original,
        received,
        usesLiquidityRules(policy) ? order + buyFee : undefined,
        policy,
        usesFrontierRules(policy) && held < original
          ? { first: codec(bot.portfolio.partialSaleInputCodec ?? '0'), buyFee, ageMs }
          : undefined
      ) +
        failed +
        fee
    );
  }
  const minimum = policy === 'smart-v3' ? salePortion(whole - fee, input, original) + fee : whole;
  return output >= failed + minimum;
}

/**
 * Apply an already-validated quote to an isolated virtual inventory. Input and fee
 * debits happen before output credit, so a fill cannot borrow its own proceeds.
 */
export function applyPaperFill(bot: BotDefinition, fill: PaperFill, replay?: ReplayFees, at?: number): BotPortfolio {
  // Only finalized receipt settlement may credit a live Smart portfolio.
  if (isLiveSmart(bot)) throw new Error('bots.errors.policy');
  const { assetIn, assetOut, portfolio, policy } = bot;
  if (
    !(
      (fill.inputAsset === assetIn.address && fill.outputAsset === assetOut.address) ||
      (fill.inputAsset === assetOut.address && fill.outputAsset === assetIn.address)
    ) ||
    fill.feeAsset !== policy.feeAsset.address ||
    codec(fill.inputCodec) <= 0n ||
    codec(fill.outputCodec) <= 0n
  ) {
    throw new Error('bots.errors.proposal');
  }
  if (codec(fill.inputCodec) > codec(policy.maxTradeCodec[fill.inputAsset] ?? '0'))
    throw new Error('bots.errors.policy');
  const flex = isDynamicPolicy(bot.strategy.quotePolicy);
  const pair = isPairPolicy(bot.strategy.quotePolicy);
  if (
    pair &&
    (replay ||
      !validPairLedger(bot) ||
      (fill.inputAsset === assetOut.address
        ? fill.inputCodec !== portfolio.holdings[assetOut.address]
        : codec(portfolio.holdings[assetOut.address] ?? '0') > 0n))
  )
    throw new Error('bots.errors.policy');
  const staged = usesStagedExits(bot.strategy.quotePolicy);
  const saleImpact = replay?.sell.priceImpactPercent ?? fill.priceImpactPercent;
  const maximum = flex ? codec(toCodec(bot.strategy.amount, XOR.decimals)) : 0n;
  if (flex) {
    const held = portfolio.holdings[assetOut.address] ?? '0';
    if (
      usesDepthExits(bot.strategy.quotePolicy) &&
      portfolio.openLotDaiCodec &&
      (at === undefined ||
        !Number.isSafeInteger(at) ||
        at >= bot.sessionExpiresAt ||
        bot.state.lastTradeAt >= Math.floor(at / HOUR) * HOUR)
    )
      throw new Error('bots.errors.policy');
    if (
      !validFlexLot(bot, maximum, replay) ||
      (fill.inputAsset === assetIn.address
        ? held !== '0' || portfolio.stressedExit
        : staged
          ? !smartSaleAllowed(
              bot,
              codec(fill.inputCodec),
              codec(fill.outputCodec),
              codec(fill.feeCodec),
              saleImpact,
              fill.fullSaleImpactPercent,
              at
            )
          : held !== fill.inputCodec) ||
      (isAdaptivePolicy(bot.strategy.quotePolicy) &&
        fill.inputAsset === assetIn.address &&
        sizingFees(bot, replay) === undefined)
    )
      throw new Error('bots.errors.policy');
  }
  assertTradeFunds(bot, fill.inputAsset, fill.inputCodec, fill.feeCodec);
  const feesPaidCodec = addCodec(portfolio.feesPaidCodec, fill.feeCodec);
  const holdings = { ...portfolio.holdings };
  holdings[fill.inputAsset] = subtractCodec(holdings[fill.inputAsset] ?? '0', fill.inputCodec);
  holdings[fill.feeAsset] = subtractCodec(holdings[fill.feeAsset] ?? '0', fill.feeCodec);
  holdings[fill.outputAsset] = addCodec(holdings[fill.outputAsset] ?? '0', fill.outputCodec);
  const next = {
    ...portfolio,
    initial: { ...portfolio.initial },
    holdings,
    feesPaidCodec,
    trades: portfolio.trades + 1,
  };
  if (bot.mode === 'paper' && (bot.strategy.exitFloor === 'lot-cost' || bot.strategy.exitFloor === 'quote-target')) {
    if (fill.inputAsset === assetIn.address) {
      next.openLotFeeCodec = fill.feeCodec;
      if (flex || pair) next.openLotPrincipalCodec = fill.inputCodec;
    } else if (staged) {
      recordSmartSale(
        next,
        bot.state.lastTradeAt,
        codec(portfolio.holdings[assetOut.address]),
        codec(fill.inputCodec),
        fill.outputCodec,
        fill.feeCodec,
        saleBand(bot, saleImpact!) === 'stressed',
        usesDepthExits(bot.strategy.quotePolicy) ? fill.fullSaleImpactPercent : undefined
      );
    } else if (holdings[assetOut.address] === '0') {
      delete next.openLotFeeCodec;
      if (flex || pair) delete next.openLotPrincipalCodec;
    }
  }
  if (
    (pair || usesGuardedRules(bot.strategy.quotePolicy)) &&
    (!portfolio.trades || portfolio.guardPeakCodec !== undefined)
  ) {
    const peak = codec(portfolio.guardPeakCodec ?? portfolio.initial[XOR.address]);
    const cash = codec(holdings[XOR.address]);
    next.guardPeakCodec = (cash > peak ? cash : peak).toString();
  }
  if (flex && !validFlexLot({ ...bot, portfolio: next }, maximum, replay)) throw new Error('bots.errors.policy');
  if (pair && !validPairLedger({ ...bot, portfolio: next })) throw new Error('bots.errors.policy');
  return next;
}

/** Model a full sale in close-only studies with the same costs and final rounding as a replayed fill. */
function replayLiquidation(bot: BotDefinition, held: bigint, candle: BotCandle, fees: ReplayFees): LiquidationMark {
  if (!held) return liquidationMark(held);
  const fee = codec(fees.sell.feeCodec);
  const impact = percent(fees.sell.priceImpactPercent);
  // The SDK rounds negative price impact down to two places and flags -15.00% as critical.
  const minimum = new FPNumber(fromCodec(held.toString(), bot.assetOut.decimals), PRECISION)
    .mul(parseBotPrice(candle.close))
    .mul(ONE.sub(decimalRatio(percent(fees.slippagePercent), HUNDRED)))
    .mul(ONE.sub(decimalRatio(percent(fees.sell.swapFeePercent), HUNDRED)))
    .mul(ONE.sub(decimalRatio(impact, HUNDRED)));
  const payout = codec(toCodec(roundedAmount(minimum, XOR), XOR.decimals));
  const allowed = usesStagedExits(bot.strategy.quotePolicy)
    ? smartSaleAllowed(bot, held, payout, fee, fees.sell.priceImpactPercent)
    : canFundLiquidation(bot, held, fee) &&
      impact.lte(percent('14.99')) &&
      impact.lte(percent(bot.policy.maxPriceImpactPercent));
  return liquidationMark(held, payout, fee, allowed);
}

/** A paper mark needs a fresh matching quote. Dated assumptions are only for explicit replays. */
function guardedValue(bot: BotDefinition, candle?: BotCandle, replay?: ReplayFees, mark?: LiquidationMark) {
  const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
  const sale = replay && candle ? replayLiquidation(bot, held, candle, replay) : mark;
  const current = sale?.held === held && held > 0n ? sale : liquidationMark(held);
  const cash = codec(bot.portfolio.holdings[XOR.address]) - codec(bot.portfolio.xorDeficitCodec ?? '0');
  const total = cash + current.creditedXor;
  return { total: total > 0n ? total : 0n, current };
}

/**
 * Record the peak before a chart can coalesce or discard a point. A missing quote, even when the
 * forward market read failed, preserves the full inventory and credits only available XOR.
 */
export function recordEquityPoint(
  bot: BotDefinition,
  timestamp: number,
  candle?: BotCandle,
  replay?: ReplayFees,
  mark?: LiquidationMark
): BotEquityPoint {
  if (!usesGuardedMarks(bot)) {
    if (!candle) throw new Error('bots.errors.history');
    return {
      timestamp,
      value: valuePortfolio(bot, candle, undefined, replay),
      benchmark: valuePortfolio(bot, candle, bot.portfolio.initial),
    };
  }
  const { total, current } = guardedValue(bot, candle, replay, mark);
  const initial = codec(bot.portfolio.initial[XOR.address]);
  // A restored traded ledger without its high-water mark cannot reconstruct it from the sampled chart.
  if (!bot.portfolio.trades || bot.portfolio.guardPeakCodec !== undefined) {
    const prior = codec(bot.portfolio.guardPeakCodec ?? '0');
    const floor = initial > prior ? initial : prior;
    const guardPeakCodec = (total > floor ? total : floor).toString();
    if (guardPeakCodec !== bot.portfolio.guardPeakCodec) bot.portfolio = { ...bot.portfolio, guardPeakCodec };
  }
  return {
    timestamp,
    value: fromCodec(total.toString(), XOR.decimals),
    benchmark: fromCodec(initial.toString(), XOR.decimals),
    liquidation: liquidationSnapshot(current),
  };
}

/** Value allocated tokens and any finalized XOR fee deficit in assetIn units. */
export function valuePortfolio(
  bot: BotDefinition,
  candle: BotCandle,
  holdings?: Record<string, string>,
  replay?: ReplayFees
): string {
  if (holdings === undefined && usesGuardedMarks(bot))
    return fromCodec(guardedValue(bot, candle, replay).total.toString(), XOR.decimals);
  const quotePrice = parseBotPrice(candle.close);
  const assets = new Map([bot.assetIn, bot.assetOut, bot.policy.feeAsset].map((asset) => [asset.address, asset]));
  let total = ZERO;
  for (const [address, amount] of Object.entries(holdings ?? bot.portfolio.holdings)) {
    if (codec(amount) === 0n) continue;
    const asset = assets.get(address);
    if (!asset) throw new Error('bots.errors.history');
    // Current paper equity must account for unwinding an open lot even when
    // the quote target would reject that sale. Benchmark holdings stay at spot.
    if (holdings === undefined && bot.strategy.exitFloor === 'quote-target' && address === bot.assetOut.address) {
      const out = estimatedSaleOutput(bot, codec(amount), candle.close, replay);
      const fee = replay ? codec(replay.sell.feeCodec) : reviewedFee(bot.research?.sellNetworkFeeXor);
      if (out === undefined || fee === undefined) throw new Error('bots.errors.quote');
      const net = out > fee ? out - fee : 0n;
      total = total.add(new FPNumber(fromCodec(net.toString(), XOR.decimals), PRECISION));
      continue;
    }
    const price =
      address === bot.assetIn.address
        ? ONE
        : address === bot.assetOut.address
          ? quotePrice
          : parseBotPrice(candle.feeClose ?? '');
    total = total.add(new FPNumber(fromCodec(amount, asset.decimals), PRECISION).mul(price));
  }
  // Explicit historical/benchmark holdings are debt-free snapshots. The default
  // current portfolio must include an actual fee overrun in its marked value.
  if (holdings === undefined) {
    const deficit = codec(bot.portfolio.xorDeficitCodec ?? '0');
    if (deficit > 0n) {
      const asset = assets.get(XOR.address);
      if (!asset) throw new Error('bots.errors.history');
      const price =
        asset.address === bot.assetIn.address
          ? ONE
          : asset.address === bot.assetOut.address
            ? quotePrice
            : parseBotPrice(candle.feeClose ?? '');
      total = total.sub(new FPNumber(fromCodec(deficit.toString(), asset.decimals), PRECISION).mul(price));
    }
  }
  // Charts and goal snapshots require a nonnegative valuation. The exact
  // shortfall remains in xorDeficitCodec even when it exceeds all holdings.
  return total.max(ZERO).toString();
}

/** Calculate peak-to-trough loss and net return from the pre-trade opening allocation. */
export function portfolioPerformance(equity: BotEquityPoint[]): { drawdownPercent: string; returnPercent: string } {
  if (!equity.length) return { drawdownPercent: '0', returnPercent: '0' };
  const initial = new FPNumber(equity[0].value, PRECISION);
  let peak = initial;
  let drawdown = ZERO;
  for (const point of equity) {
    const value = new FPNumber(point.value, PRECISION);
    if (!value.isFinity() || value.lt(ZERO)) throw new Error('bots.errors.history');
    peak = peak.max(value);
    if (peak.gt(ZERO)) drawdown = drawdown.max(decimalRatio(peak.sub(value), peak).mul(HUNDRED));
  }
  const final = new FPNumber(equity[equity.length - 1].value, PRECISION);
  return {
    drawdownPercent: drawdown.toString(),
    returnPercent: initial.gt(ZERO) ? decimalRatio(final.sub(initial), initial).mul(HUNDRED).toString() : '0',
  };
}

/**
 * Project a dated XYK impact onto one simulated order, rounding the percentage up.
 * With fixed reserves the odds i / (1 − i) scale with the input, including for a
 * DAI sale larger than the observed reverse quote. Keep the signal's fees intact.
 */
function backtestFeesAtSize(
  fees: ReplayFees,
  side: 'buy' | 'sell',
  quotedInput: bigint | undefined,
  input: string
): ReplayFees {
  if (quotedInput === undefined || input === '0') return fees;
  const amount = codec(input);
  if (quotedInput === amount) return fees;
  const scale = 100n * 10n ** 18n;
  const impact = codec(toCodec(fees[side].priceImpactPercent, 18));
  const numerator = amount * impact;
  const denominator = quotedInput * (scale - impact) + numerator;
  const projected = (numerator * scale + denominator - 1n) / denominator;
  return { ...fees, [side]: { ...fees[side], priceImpactPercent: fromCodec(projected.toString(), 18) } };
}

/**
 * Observe completed closes and fill each resulting signal at the next available
 * candle's close. These indicative fills do not reconstruct historical liquidity.
 * No signing or wallet dependency is reachable from this pure function.
 */
export function runBacktest(
  bot: BotDefinition,
  history: BotHistory,
  options: {
    slippagePercent: string;
    feeCodec: string;
    /** Optional pool fee applied to output, separately from slippage and the network fee. */
    swapFeePercent?: string;
    /** Reverse-direction observations; omitted values preserve explicitly supplied legacy buy fees. */
    sellFeeCodec?: string;
    sellSwapFeePercent?: string;
    /** Dated quote-impact scenario, distinct from pool fees and the slippage allowance. */
    priceImpactPercent?: string;
    sellPriceImpactPercent?: string;
    /** Natural DAI input observed with sellPriceImpactPercent. Omission keeps that rate fixed. */
    sellAmountIn?: string;
    /** Duration of the final tested candle. Missing observations never extend an individual slot. */
    interval?: 'hour' | 'day';
    /** All new runs require historical provenance; legacy labels are read-only storage metadata. */
    dataSource?: 'historical';
    onTrade?: (trade: Readonly<BacktestTrade>) => void;
  }
): BacktestResult {
  validateStrategy(bot);
  if (bot.strategy.kind === 'ai') throw new Error('bots.errors.backtestAi');
  const dataSource = options.dataSource ?? 'historical';
  if (dataSource !== 'historical') throw new Error('bots.errors.history');
  if (!history.denominationVerified) throw new Error('bots.errors.denomination');
  if (!history.candles.length || !Number.isSafeInteger(history.missing) || history.missing < 0)
    throw new Error('bots.errors.history');
  const candles = availableCandles(history.candles, Number.MAX_SAFE_INTEGER);
  assertReplayCadence(bot.strategy, candles, options.interval);
  // Select the exclusive end once. Gaps count as elapsed time and never create synthetic fills.
  const expiresAt = candles.at(-1)!.timestamp + (options.interval === 'day' ? 24 : 1) * 3_600_000;
  const slippage = percent(options.slippagePercent);
  const swapFee = percent(options.swapFeePercent ?? '0');
  const sellSwapFee = percent(options.sellSwapFeePercent ?? options.swapFeePercent ?? '0');
  const priceImpact = percent(options.priceImpactPercent === undefined ? '0' : options.priceImpactPercent);
  const sellPriceImpact = percent(options.sellPriceImpactPercent === undefined ? '0' : options.sellPriceImpactPercent);
  if (bot.strategy.exitFloor === 'quote-target' && typeof options.sellFeeCodec !== 'string')
    throw new Error('bots.errors.quote');
  const sellFeeCodec = options.sellFeeCodec ?? options.feeCodec;
  if (slippage.gte(HUNDRED)) throw new Error('bots.errors.policy');
  if (swapFee.gte(HUNDRED) || sellSwapFee.gte(HUNDRED)) throw new Error('bots.errors.policy');
  if (priceImpact.gte(HUNDRED) || sellPriceImpact.gte(HUNDRED)) throw new Error('bots.errors.policy');
  codec(options.feeCodec);
  codec(sellFeeCodec);
  const replayFees: ReplayFees = {
    buy: {
      feeCodec: options.feeCodec,
      swapFeePercent: swapFee.toString(),
      priceImpactPercent: priceImpact.toString(),
    },
    sell: {
      feeCodec: sellFeeCodec,
      swapFeePercent: sellSwapFee.toString(),
      priceImpactPercent: sellPriceImpact.toString(),
    },
    slippagePercent: options.slippagePercent,
  };
  // Size from the full buy quote. Use the proposed lot for output and admission,
  // and the actual inventory for the liquidation value between fills.
  const crowdRules = usesCrowdRules(bot.strategy.quotePolicy);
  const quotedBuy = crowdRules ? codec(toCodec(bot.strategy.amount, bot.assetIn.decimals)) : undefined;
  const quotedSell =
    crowdRules && options.sellAmountIn !== undefined
      ? codec(toCodec(options.sellAmountIn, bot.assetOut.decimals))
      : undefined;
  if (quotedSell === 0n) throw new Error('bots.errors.quote');
  let current: BotDefinition = {
    ...bot,
    mode: 'paper',
    portfolio: {
      initial: { ...bot.portfolio.initial },
      holdings: { ...bot.portfolio.initial },
      feesPaidCodec: '0',
      trades: 0,
    },
    state: { lastEvaluatedAt: 0, lastTradeAt: 0 },
  };
  const first = candles[0];
  const equity: BotEquityPoint[] = [recordEquityPoint(current, first.timestamp - 1, first, replayFees)];
  const observed: BotCandle[] = [];
  // Retain one additional completed close for the preceding window on Smart
  // repeats. The rule evaluator still warms up on its original window.
  const observationWindow = requiredStrategyCandles(bot.strategy) + (crowdRules ? 1 : 0);
  let proposal: TradeProposal = { action: 'hold', amount: '0', reason: 'bots.events.noSignal' };
  let reference: QuoteReference | undefined;
  let saleTrend: boolean | undefined;
  let recoveredDip: boolean | undefined;
  let reboundRoom: boolean | undefined;
  let openingDayWide: boolean | undefined;
  for (const candle of candles) {
    if (
      proposal.action !== 'hold' &&
      (current.state.lastTradeAt === 0 || candle.timestamp - current.state.lastTradeAt >= current.strategy.intervalMs)
    ) {
      const buying = proposal.action === 'buy';
      const input = buying ? bot.assetIn : bot.assetOut;
      const output = buying ? bot.assetOut : bot.assetIn;
      const price = parseBotPrice(candle.close);
      const inputCodec = toCodec(proposal.amount, input.decimals);
      const side = buying ? 'buy' : 'sell';
      const fillFees = backtestFeesAtSize(replayFees, side, buying ? quotedBuy : quotedSell, inputCodec);
      const naturalInput = new FPNumber(proposal.amount, PRECISION);
      const naturalOutput = (buying ? decimalRatio(naturalInput, price) : naturalInput.mul(price))
        .mul(ONE.sub(decimalRatio(slippage, HUNDRED)))
        .mul(ONE.sub(decimalRatio(buying ? swapFee : sellSwapFee, HUNDRED)))
        .mul(ONE.sub(decimalRatio(percent(fillFees[side].priceImpactPercent), HUNDRED)));
      let accepted: PaperFill | undefined;
      try {
        const fill: PaperFill = {
          inputAsset: input.address,
          inputCodec,
          outputAsset: output.address,
          outputCodec: toCodec(roundedAmount(naturalOutput, output), output.decimals),
          feeAsset: bot.policy.feeAsset.address,
          feeCodec: buying ? options.feeCodec : sellFeeCodec,
        };
        if (
          acceptsPaperQuote(current, fill, reference, fillFees, {
            at: candle.timestamp,
            expiresAt,
            saleTrend,
            recoveredDip,
            reboundRoom,
            openingDayWide,
          })
        ) {
          current.portfolio = applyPaperFill(current, fill, fillFees);
          current.state = { ...current.state, lastTradeAt: candle.timestamp };
          accepted = fill;
        }
      } catch (error) {
        // A declined fill is a missed opportunity, not additional virtual credit.
        if (
          !(error instanceof Error) ||
          !['bots.errors.balance', 'bots.errors.feeBudget', 'bots.errors.policy', 'bots.errors.proposal'].includes(
            error.message
          )
        )
          throw error;
      }
      if (accepted)
        options.onTrade?.({
          ...accepted,
          timestamp: candle.timestamp,
          action: buying ? 'buy' : 'sell',
          price: candle.close,
          amount: proposal.amount,
          reason: proposal.reason,
        });
    }
    const held = current.portfolio.holdings[bot.assetOut.address] ?? '0';
    const markFees = backtestFeesAtSize(replayFees, 'sell', quotedSell, held);
    equity.push(recordEquityPoint(current, candle.timestamp, candle, markFees));
    observed.push(candle);
    if (observed.length > observationWindow) observed.shift();
    // Signals use this completed close; cooldown belongs to the next bar's fill,
    // otherwise a fill would force an extra empty candle before every new order.
    const decision = evaluateStrategy(
      { ...current, state: { ...current.state, lastTradeAt: 0 } },
      observed,
      candle.timestamp,
      replayFees
    );
    current = { ...current, state: { ...decision.state, lastTradeAt: current.state.lastTradeAt } };
    proposal = decision.proposal;
    reference = decision.quoteReference;
    saleTrend = decision.saleTrend;
    recoveredDip = decision.recoveredDip;
    reboundRoom = decision.reboundRoom;
    openingDayWide = decision.openingDayWide;
  }
  return {
    dataSource,
    portfolio: current.portfolio,
    equity,
    trades: current.portfolio.trades,
    ...portfolioPerformance(equity),
    coverage: candles.length / (candles.length + history.missing),
  };
}
