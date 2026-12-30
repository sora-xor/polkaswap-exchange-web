/** Save only the cost assumptions and public quote provenance on a bot's research record. */
import type { ResearchFeeSnapshot } from './research-fees';

/** Copy both directions without retaining routes, transient quote metadata or caller-owned objects. */
export function researchFeeEvidence(fees: ResearchFeeSnapshot) {
  return {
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
