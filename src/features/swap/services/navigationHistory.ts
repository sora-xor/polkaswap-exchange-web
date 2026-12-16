import { normalizeRoutePath } from '@/shared/navigation/history';
import type { Nullable } from '@/types/common';

export { resolveHistoryBackLocation } from '@/shared/navigation/history';

const ORDER_BOOK_HISTORY_PREFIX = '/trade';

/**
 * Detects swap entries that were reached from the order book route so the
 * feature can preserve the handoff URL contract.
 */
export const isSwapBackNavigationFromOrderBook = (backLocation?: Nullable<string>): boolean => {
  return normalizeRoutePath(backLocation).startsWith(ORDER_BOOK_HISTORY_PREFIX);
};
