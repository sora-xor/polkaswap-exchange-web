import type { CodecString } from '@/lib/substrate/sdk';
import type { BuyQuote, MarketState } from '@/lib/substrate/sdk/polkamarkt';

/**
 * Reads a non-negative integer codec amount; anything else means the figure is unknown. The node's typed RPC answers
 * with hexadecimal strings for large numbers and its raw RPC with decimal ones.
 */
function codec(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^(\d+|0x[\da-f]+)$/i.test(value)) return null;
  return BigInt(value);
}

/**
 * Estimates what a purchase would pay out if its outcome wins and nobody trades afterwards.
 *
 * The pallet splits the market's collateral between the winning shares that people hold (its virtual starting shares do
 * not take part), and a purchase first adds its own collateral, after the trading fee, to that pool:
 *
 *   (collateral + this purchase) * shares received / (winning shares + shares received)
 *
 * The result is a codec amount rounded down like the pallet's own division. It is shown as an estimate only and never
 * feeds a transaction. Null means it cannot be worked out, for example when the state belongs to another market.
 */
export function estimateWinningPayout(
  state: MarketState | null | undefined,
  quote: BuyQuote | null | undefined
): CodecString | null {
  if (!state || !quote || state.marketId !== quote.marketId) return null;

  const depth = codec(state.virtualDepth);
  const collateral = codec(state.dpmCollateral);
  const held = codec(quote.outcome === 'Yes' ? state.realYesShares : state.realNoShares);
  const added = codec(quote.pricingCollateral);
  const shares = codec(quote.sharesOut);
  // Every live market has virtual depth; a zero means the node did not return its state.
  if (!depth || collateral === null || held === null || !added || !shares) return null;

  return (((collateral + added) * shares) / (held + shares)).toString();
}
