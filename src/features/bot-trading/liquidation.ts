import { remainingFeeReserveCodec } from './allocation';
import { codec } from './amounts';
import { usesGuardedRules } from './quote-target';
import type { BotDefinition } from './types';

/** Older saved strategies retain the valuation model they reviewed. */
export function usesGuardedMarks(bot: BotDefinition): boolean {
  return bot.mode === 'paper'
    ? usesGuardedRules(bot.strategy.quotePolicy)
    : bot.mode === 'live' && bot.strategy.quotePolicy === 'super-smart-orbit';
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

/** Whole-lot proceeds in base units. Neither the quote nor its risk credit changes the ledger. */
export interface LiquidationMark {
  status: 'flat' | 'quoted' | 'blocked' | 'unavailable';
  held: bigint;
  netXor: bigint;
  creditedXor: bigint;
}

/**
 * Mark all unsold DAI using a current, size-matched sale minimum after pool costs and slippage.
 * A failed quote or a hard execution limit removes all credit. A voluntary profit target does not.
 */
export function liquidationMark(
  held: bigint,
  minimumXor?: bigint,
  sellFee?: bigint,
  withinLimits = true
): LiquidationMark {
  if (held < 0n) throw new Error('bots.errors.amount');
  if (!held) return { status: 'flat', held, netXor: 0n, creditedXor: 0n };
  if (minimumXor === undefined || minimumXor <= 0n || sellFee === undefined || sellFee < 0n)
    return { status: 'unavailable', held, netXor: 0n, creditedXor: 0n };
  const netXor = minimumXor > sellFee ? minimumXor - sellFee : 0n;
  return { status: withinLimits ? 'quoted' : 'blocked', held, netXor, creditedXor: withinLimits ? netXor : 0n };
}

/** Store integer strings in chart history so even a blocked or unpriced position stays visible. */
export function liquidationSnapshot(mark: LiquidationMark) {
  return {
    status: mark.status,
    heldDaiCodec: mark.held.toString(),
    netXorCodec: mark.netXor.toString(),
    creditedXorCodec: mark.creditedXor.toString(),
  };
}
