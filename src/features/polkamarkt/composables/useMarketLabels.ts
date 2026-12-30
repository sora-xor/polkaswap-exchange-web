import { computed } from 'vue';

import { useTranslation } from '@/composables/useTranslation';
import { formatMarketDay, formatTimeLeft } from '../lib/marketDates';
import { calculateApproximateCloseDate, getMarketDisplayStatus, isActiveMarket } from '../lib/markets';

import type { PolkamarktMarket } from '../types';

/** Shared wording for a market's status, closing time and volume, so cards, hero and details always agree. */
export function useMarketLabels() {
  const { t, language } = useTranslation();
  const locale = computed(() => language?.value);

  /** The block-aware status; unknown chain statuses are shown as they are. */
  function statusLabel(market?: PolkamarktMarket, currentBlock?: number): string {
    const status = getMarketDisplayStatus(market, currentBlock);
    const normalized = status?.toLowerCase();
    if (normalized === 'closed') return t('polkamarkt.status.closed');
    if (normalized === 'early report locked') return t('polkamarkt.status.earlyReportLocked');
    if (!status || (market && isActiveMarket(market, currentBlock))) return t('polkamarkt.status.active');
    return status;
  }

  function closeDate(market?: PolkamarktMarket, currentBlock = 0): Date | undefined {
    // Without the chain's current block the distance to the closing block is meaningless.
    return currentBlock > 0 ? calculateApproximateCloseDate(currentBlock, market?.closeBlock) : undefined;
  }

  /** "Closes around Jan 16, 2027 (in 22 days)", or nothing when the date is unknown or past. */
  function closingLabel(market?: PolkamarktMarket, currentBlock = 0): string {
    const date = closeDate(market, currentBlock);
    const day = formatMarketDay(date, locale.value);
    if (!day) return '';
    return t('polkamarkt.markets.closesAround', { date: `${day} (${formatTimeLeft(date, locale.value)})` });
  }

  /** Display volume in dollars; no token amounts are calculated here. */
  function volumeLabel(value?: number): string {
    const volume = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(value || 0);
    return t('polkamarkt.markets.groupTotals', { volume });
  }

  return { statusLabel, closeDate, closingLabel, volumeLabel, language: locale };
}
