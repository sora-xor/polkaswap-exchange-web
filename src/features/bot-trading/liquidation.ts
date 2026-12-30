import { remainingFeeReserveCodec } from './allocation';
import { codec, percent, toCodec } from './amounts';
import {
  isLivePolicy,
  isPairPolicy,
  saleImpactLimit,
  salePortion,
  stagedSaleFees,
  stagedSaleInput,
  stressedExitFloor,
  usesGuardedRules,
  usesDepthExits,
  usesStagedExits,
} from './quote-target';
import type { BotDefinition } from './types';

/** Older saved strategies retain the valuation model they reviewed. */
export function usesGuardedMarks(bot: BotDefinition): boolean {
  return bot.mode === 'paper'
    ? isPairPolicy(bot.strategy.quotePolicy) || usesGuardedRules(bot.strategy.quotePolicy)
    : bot.mode === 'live' && isLivePolicy(bot.strategy.quotePolicy);
}

/** The wider Smart sale ceiling never widens bids or overrides the SDK's critical warning threshold. */
export function saleBand(bot: BotDefinition, absoluteImpactPercent: string): 'ordinary' | 'stressed' | 'blocked' {
  const impact = percent(absoluteImpactPercent);
  const ordinary = percent(bot.policy.maxPriceImpactPercent);
  if (impact.gt(percent('14.99'))) return 'blocked';
  const policy = bot.strategy.quotePolicy;
  if (usesStagedExits(policy)) {
    const unit = 10n ** 16n;
    const ceiling = saleImpactLimit(policy, codec(ordinary.toCodecString()) / unit);
    if (codec(impact.toCodecString()) > ceiling * unit) return 'blocked';
  }
  if (impact.lte(ordinary)) return 'ordinary';
  return usesStagedExits(policy) ? 'stressed' : 'blocked';
}

/** Round an observed absolute impact up to the next basis point, including any fractional base unit. */
function saleImpactBps(value: string): bigint {
  const unit = 10n ** 16n;
  return (codec(percent(value).toCodecString()) + unit - 1n) / unit;
}

/** Reconstruct each permitted sale from its original full quote before accepting a remaining balance. */
export function validStagedHolding(bot: BotDefinition): boolean {
  const policy = bot.strategy.quotePolicy;
  const p = bot.portfolio;
  if (!usesStagedExits(policy) || p.stressedExit !== true || !p.openLotDaiCodec) return false;
  const held = codec(p.holdings[bot.assetOut.address] ?? '0');
  const original = codec(p.openLotDaiCodec);
  if (!held || held >= original) return false;
  if (policy === 'smart-v3')
    return (
      p.trades === 2 &&
      held === original - original / 2n &&
      (p.partialSaleInputCodec === undefined || p.partialSaleInputCodec === (original / 2n).toString())
    );
  if (!p.partialSaleFullImpactPercent) return false;
  const first = stagedSaleInput(policy, original, saleImpactBps(p.partialSaleFullImpactPercent), 0);
  if (!first || p.partialSaleInputCodec !== first.toString()) return false;
  const rest = original - first;
  if (p.trades === 2) return held === rest && p.secondSaleFullImpactPercent === undefined;
  if (p.trades !== 3 || first >= original / 2n || !p.secondSaleFullImpactPercent) return false;
  const second = stagedSaleInput(policy, rest, saleImpactBps(p.secondSaleFullImpactPercent), 1);
  return second > 0n && held === rest - second;
}

/** Only the initial purchase can be divided. A small first sale can leave one further split available. */
export function canSplitSale(bot: BotDefinition): boolean {
  const p = bot.portfolio;
  const policy = bot.strategy.quotePolicy;
  if (!usesStagedExits(policy)) return false;
  const held = codec(p.holdings[bot.assetOut.address] ?? '0');
  if (held < 2n || (usesDepthExits(policy) && p.trades === 1 && held < 3n)) return false;
  if (p.trades === 1)
    return (
      p.stressedExit === undefined &&
      p.openLotDaiCodec === undefined &&
      p.openLotBoughtAt === undefined &&
      p.partialSaleInputCodec === undefined &&
      p.partialSaleOutputCodec === undefined &&
      p.partialSaleFeeCodec === undefined &&
      p.partialSaleFailedFeesCodec === undefined &&
      p.priorBuyFailedFeesCodec === undefined &&
      p.partialSaleFullImpactPercent === undefined &&
      p.secondSaleFullImpactPercent === undefined
    );
  return (
    usesDepthExits(policy) &&
    p.trades === 2 &&
    validStagedHolding(bot) &&
    codec(p.partialSaleInputCodec ?? '0') < codec(p.openLotDaiCodec ?? '0') / 2n
  );
}

/** Size one portion from fresh evidence. A saved v3 review always rounds its half-sale down. */
export function partialInput(bot: BotDefinition, fullImpactPercent?: string): bigint {
  if (!canSplitSale(bot)) return 0n;
  const held = codec(bot.portfolio.holdings[bot.assetOut.address]);
  const policy = bot.strategy.quotePolicy;
  if (policy === 'smart-v3') return held / 2n;
  if (fullImpactPercent === undefined) return 0n;
  return stagedSaleInput(policy, held, saleImpactBps(fullImpactPercent), bot.portfolio.trades - 1);
}

/** Each future sale must still fit at the larger of the observed and reviewed fees. */
export function liquidationFeeReserve(bot: BotDefinition, fee: bigint, input: bigint): bigint {
  if (input <= 0n || fee < 0n) throw new Error('bots.errors.amount');
  const held = codec(bot.portfolio.holdings[bot.assetOut.address] ?? '0');
  const count = stagedSaleFees(bot.strategy.quotePolicy, held, input, bot.portfolio.trades - 1);
  if (count === 1n) return fee;
  const reviewed = bot.research?.sellNetworkFeeXor;
  if (reviewed === undefined) throw new Error('bots.errors.quote');
  const next = codec(toCodec(reviewed, bot.policy.feeAsset.decimals));
  return fee + (count - 1n) * (next > fee ? next : fee);
}

/** Price each sale against its exact share of the original purchase. Each leg covers its own failed attempts. */
export function coversStressedExit(
  bot: BotDefinition,
  minimum: bigint,
  fee: bigint,
  input: bigint,
  fullImpactPercent?: string
): boolean {
  if (!usesStagedExits(bot.strategy.quotePolicy) || minimum <= 0n || input <= 0n || fee < 0n) return false;
  const p = bot.portfolio;
  const held = codec(p.holdings[bot.assetOut.address] ?? '0');
  if (input !== held && input !== partialInput(bot, fullImpactPercent)) return false;
  const original = p.openLotDaiCodec === undefined ? held : codec(p.openLotDaiCodec);
  if ((p.stressedExit || p.openLotDaiCodec !== undefined) && !validStagedHolding(bot)) return false;
  if (p.openLotPrincipalCodec === undefined || p.openLotFeeCodec === undefined) return false;
  const order = codec(p.openLotPrincipalCodec);
  if (!order) return false;
  const floor = stressedExitFloor(order, codec(p.openLotFeeCodec));
  return minimum >= salePortion(floor, input, original) + codec(p.openLotFailedFeesCodec ?? '0') + fee;
}

/** The DAI limit and the remaining XOR fee allocation must suffice before any sale credit. */
export function canFundLiquidation(bot: BotDefinition, held: bigint, fee: bigint): boolean {
  const reserve = codec(remainingFeeReserveCodec(bot));
  return (
    held <= codec(bot.policy.maxTradeCodec[bot.assetOut.address] ?? '0') &&
    fee <= reserve &&
    codec(bot.portfolio.holdings[bot.assetIn.address] ?? '0') >= reserve &&
    !codec(bot.portfolio.xorDeficitCodec ?? '0')
  );
}

/** Credit only the quoted amount. The full inventory remains on the ledger until a fill. */
export interface LiquidationMark {
  status: 'flat' | 'quoted' | 'blocked' | 'unavailable';
  held: bigint;
  quotedDai?: bigint;
  netXor: bigint;
  creditedXor: bigint;
}

/**
 * Mark unsold DAI using a current, size-matched sale minimum after pool costs and slippage.
 * A failed quote or a hard execution limit removes all credit. A voluntary profit target does not.
 */
export function liquidationMark(
  held: bigint,
  minimumXor?: bigint,
  sellFee?: bigint,
  withinLimits = true,
  quotedDai = held
): LiquidationMark {
  if (held < 0n || quotedDai < 0n || quotedDai > held || (held && !quotedDai)) throw new Error('bots.errors.amount');
  if (!held) return { status: 'flat', held, netXor: 0n, creditedXor: 0n };
  if (minimumXor === undefined || minimumXor <= 0n || sellFee === undefined || sellFee < 0n)
    return { status: 'unavailable', held, netXor: 0n, creditedXor: 0n };
  const netXor = minimumXor > sellFee ? minimumXor - sellFee : 0n;
  return {
    status: withinLimits ? 'quoted' : 'blocked',
    held,
    ...(quotedDai !== held ? { quotedDai } : {}),
    netXor,
    creditedXor: withinLimits ? netXor : 0n,
  };
}

/** Store integer strings in chart history so even a blocked or unpriced position stays visible. */
export function liquidationSnapshot(mark: LiquidationMark) {
  return {
    status: mark.status,
    heldDaiCodec: mark.held.toString(),
    ...(mark.quotedDai === undefined ? {} : { quotedDaiCodec: mark.quotedDai.toString() }),
    netXorCodec: mark.netXor.toString(),
    creditedXorCodec: mark.creditedXor.toString(),
  };
}
