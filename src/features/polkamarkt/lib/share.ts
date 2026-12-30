import { POLKAMARKT_COLLATERAL_ASSET } from '../consts';
import { formatMarketProbability, getMarketDisplayStatus, yesNoPricesFromProbability } from './markets';

import type { PolkamarktMarket } from '../types';

export type MarketShareTarget = 'telegram' | 'x';

const POLKASWAP_URL = 'https://polkaswap.io/';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** Format the same market values for the localized card, PNG and English share text. */
export function formatMarketShareValues(market?: PolkamarktMarket, missing = 'Not indexed', blockLocale?: string) {
  const probability = market?.probability;
  const prices = yesNoPricesFromProbability(probability);
  const yesWidth =
    probability !== undefined && Number.isFinite(probability)
      ? Math.max(0, Math.min(100, Math.round(probability)))
      : 50;

  const outcomes = (['YES', 'NO'] as const).map((outcome) => {
    const no = outcome === 'NO';
    const price = no ? prices.no : prices.yes;
    return {
      outcome,
      percent: formatMarketProbability(probability, no, missing),
      price: price === undefined ? missing : `${price.toFixed(2)} ${POLKAMARKT_COLLATERAL_ASSET.symbol}`,
      width: `${no ? 100 - yesWidth : yesWidth}%`,
    };
  });
  return {
    outcomes,
    liquidity: market && Number.isFinite(market.liquidity) ? usd.format(market.liquidity) : missing,
    volume: market && Number.isFinite(market.volume) ? usd.format(market.volume) : missing,
    closeBlock:
      market?.closeBlock !== undefined && Number.isFinite(market.closeBlock)
        ? market.closeBlock.toLocaleString(blockLocale)
        : missing,
  };
}

/**
 * Builds the absolute static-app URL for a selected Polkamarkt market.
 * The hash route keeps the link IPFS-safe while preserving the current gateway/path.
 */
export function buildPolkamarktTradeLink(market: Pick<PolkamarktMarket, 'chainId' | 'id'>, href = ''): string {
  const marketId = market.chainId ?? market.id;
  const url = new URL(href || POLKASWAP_URL, POLKASWAP_URL);
  url.search = '';
  url.hash = `/polkamarkt/${encodeURIComponent(String(marketId))}`;
  return url.toString();
}

/**
 * Creates a compact text snapshot suitable for Telegram, social media, and chat apps.
 */
export function buildMarketShareSnapshot(market: PolkamarktMarket, currentBlock?: number): string {
  const { outcomes, liquidity, volume, closeBlock } = formatMarketShareValues(market, 'Not indexed', 'en-US');
  const status = getMarketDisplayStatus(market, currentBlock) ?? 'Active';

  return [
    market.title,
    `${market.category} · ${status}`,
    outcomes.map(({ outcome, percent, price }) => `${outcome} ${percent} (${price})`).join(' · '),
    `Liquidity ${liquidity} · Volume ${volume}`,
    `Close block ${closeBlock}`,
  ].join('\n');
}

/**
 * Adds the Polkaswap trade URL to the snapshot for copy and native share flows.
 */
export function buildMarketShareText(market: PolkamarktMarket, tradeLink: string, currentBlock?: number): string {
  return `${buildMarketShareSnapshot(market, currentBlock)}\nTrade on Polkaswap: ${tradeLink}`;
}

/**
 * Builds outbound share intent URLs while keeping the trade link as a first-class URL parameter.
 */
export function buildMarketShareUrl(target: MarketShareTarget, snapshot: string, tradeLink: string): string {
  const encodedSnapshot = encodeURIComponent(snapshot);
  const encodedLink = encodeURIComponent(tradeLink);

  if (target === 'telegram') {
    return `https://t.me/share/url?url=${encodedLink}&text=${encodedSnapshot}`;
  }

  return `https://twitter.com/intent/tweet?text=${encodedSnapshot}&url=${encodedLink}`;
}
