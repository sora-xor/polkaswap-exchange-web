import { normalizeHistoryLocation, resolveHistoryBackLocation } from '@/shared/navigation/history';
import type { Nullable } from '@/types/common';

export { resolveHistoryBackLocation };

/**
 * Resolves a safe in-app back location for the bridge transaction page.
 */
export const resolveBridgeBackLocation = (): Nullable<string> => {
  if (typeof window === 'undefined') return null;

  const currentLocation = normalizeHistoryLocation(window.location.href);
  const backLocation = normalizeHistoryLocation(resolveHistoryBackLocation());

  if (!backLocation || backLocation === currentLocation) {
    return null;
  }

  return backLocation;
};
