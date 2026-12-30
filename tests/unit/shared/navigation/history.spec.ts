import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hasHistoryBackPrefix,
  normalizeHistoryLocation,
  normalizeRoutePath,
  resolveHistoryBackLocation,
} from '@/shared/navigation/history';

describe('shared navigation history', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the browser history back location', () => {
    vi.stubGlobal('history', { state: { back: '/swap/XOR-ETH' } });
    expect(resolveHistoryBackLocation()).toBe('/swap/XOR-ETH');
    expect(hasHistoryBackPrefix('/swap')).toBe(true);
  });

  it('returns null when the browser history state does not expose a string back location', () => {
    vi.stubGlobal('history', { state: { back: 123 } });
    expect(resolveHistoryBackLocation()).toBeNull();
  });

  it('handles hash routes without a browser', () => {
    vi.stubGlobal('window', undefined);

    expect(resolveHistoryBackLocation()).toBeNull();
    expect(normalizeHistoryLocation('  #swap/XOR-ETH  ')).toBe('/swap/XOR-ETH');
  });

  it('keeps literal paths distinct from browser URL resolution', () => {
    expect(normalizeRoutePath('  ../trade/XOR  ')).toBe('/../trade/XOR');
    expect(normalizeRoutePath('  #  ')).toBe('');
    expect(normalizeHistoryLocation('../trade/XOR?tab=orders#')).toBe('/trade/XOR?tab=orders');
    expect(normalizeHistoryLocation('https://[invalid/#trade/XOR?tab=orders')).toBe('/trade/XOR?tab=orders');
  });

  it('matches normalized back locations by route prefix', () => {
    expect(hasHistoryBackPrefix('/swap', 'http://localhost:3000/#/swap/XOR-ETH')).toBe(true);
    expect(hasHistoryBackPrefix('/swap', 'swap/XOR-ETH')).toBe(true);
    expect(hasHistoryBackPrefix('/swap', '   ')).toBe(false);
    expect(hasHistoryBackPrefix('/swap', '/trade/XOR-ETH')).toBe(false);
  });
});
