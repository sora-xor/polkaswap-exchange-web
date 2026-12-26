import type { Nullable } from '@/types/common';

/** Reads a path or hash route literally, without resolving URLs or relative segments. */
export const normalizeRoutePath = (location?: Nullable<string>): string => {
  const trimmed = location?.trim() ?? '';
  const hashIndex = trimmed.indexOf('#');
  const path = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : trimmed;

  return !path || path.startsWith('/') ? path : `/${path}`;
};

/** Resolves a browser history URL to its hash route or its path and query string. */
export const normalizeHistoryLocation = (location?: Nullable<string>): string => {
  const trimmedLocation = location?.trim();
  if (!trimmedLocation) return '';

  if (typeof window !== 'undefined') {
    try {
      const parsedLocation = new URL(trimmedLocation, window.location.origin);
      return normalizeRoutePath(parsedLocation.hash) || `${parsedLocation.pathname}${parsedLocation.search}`;
    } catch {
      // Fall back to string normalization below when URL parsing fails.
    }
  }

  return normalizeRoutePath(trimmedLocation);
};

/** Reads the router-managed browser history back location without mirrored route state. */
export const resolveHistoryBackLocation = (): Nullable<string> => {
  if (typeof window === 'undefined') return null;

  const historyState = window.history?.state as { back?: unknown } | null;
  return typeof historyState?.back === 'string' ? historyState.back : null;
};

/** Checks whether the browser history back location points at a route prefix. */
export const hasHistoryBackPrefix = (prefix: string, backLocation = resolveHistoryBackLocation()): boolean => {
  return normalizeHistoryLocation(backLocation).startsWith(prefix);
};
