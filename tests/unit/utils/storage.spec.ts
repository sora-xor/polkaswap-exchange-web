import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOCAL_STORAGE_MAX_SIZE, listOfRemoveForLocalStorage } from '@/consts/storage';
import { calculateStorageUsagePercentage, clearLocalStorage } from '@/utils/storage';

describe('storage utilities', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  // Usage scans own enumerable entries. The shared Storage stub only models the method API.
  it.each([
    ['empty storage', {}, 0],
    ['a key and its value', { 'wallet.history': 'aaaa' }, 'wallet.history'.length + 4],
    ['multiple entries including a surrogate pair', { a: '🔑', b: 'x' }, 5],
    [
      'own entries without inherited keys',
      Object.assign(Object.create({ 'wallet.history.inherited': 'ignored' }), { 'wallet.history': 'own' }),
      'wallet.history'.length + 3,
    ],
  ] as const)('calculates UTF-16 storage usage for %s', (_, entries, units) => {
    vi.stubGlobal('localStorage', entries);
    expect(calculateStorageUsagePercentage()).toBeCloseTo(((units * 2) / LOCAL_STORAGE_MAX_SIZE) * 100, 10);
  });

  it('removes all matching entries without skipping adjacent keys or deleting unrelated data', () => {
    const keys = listOfRemoveForLocalStorage.map((suffix) => `state${suffix}`);
    for (const key of keys) localStorage.setItem(key, 'history');
    localStorage.setItem('ui.theme', 'dark');

    clearLocalStorage();

    for (const key of keys) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem('ui.theme')).toBe('dark');
  });
});
