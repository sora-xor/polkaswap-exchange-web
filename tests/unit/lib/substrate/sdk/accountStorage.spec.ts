import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from 'vitest';

import { AccountStorage } from '@/lib/substrate/sdk/storage';

const CURRENT = 'account:cnCurrent.ethBridgeHistory';
const LEGACY = 'account:cnLegacy.ethBridgeHistory';
const OLDER = 'account:cnOlder.ethBridgeHistory';

describe('AccountStorage.peek', () => {
  let setItem: MockInstance<Storage['setItem']> | undefined;
  let removeItem: MockInstance<Storage['removeItem']> | undefined;
  let updated: Mock<(event: Event) => void>;

  const storage = () => new AccountStorage('cnCurrent', ['cnLegacy', 'cnOlder']);

  beforeEach(() => {
    localStorage.clear();
    updated = vi.fn<(event: Event) => void>();
    window.addEventListener('localStorageUpdated', updated);
  });

  afterEach(() => {
    setItem?.mockRestore();
    removeItem?.mockRestore();
    setItem = undefined;
    removeItem = undefined;
    window.removeEventListener('localStorageUpdated', updated);
    localStorage.clear();
  });

  /**
   * Spies on the `localStorage` object itself (the unit setup installs a plain in-memory object,
   * so spies on `Storage.prototype` would never see its calls), installed after the fixture is
   * written so they see only what the code under test does.
   */
  const watchWrites = () => {
    setItem = vi.spyOn(localStorage, 'setItem');
    removeItem = vi.spyOn(localStorage, 'removeItem');

    return { setItem, removeItem };
  };

  it('returns the current namespace value first', () => {
    localStorage.setItem(CURRENT, 'current');
    localStorage.setItem(LEGACY, 'legacy');
    const writes = watchWrites();

    expect(storage().peek('ethBridgeHistory')).toBe('current');
    expect(writes.setItem).not.toHaveBeenCalled();
    expect(writes.removeItem).not.toHaveBeenCalled();
  });

  it('returns a legacy-only value without migrating, removing or announcing it', () => {
    localStorage.setItem(OLDER, 'older');
    localStorage.setItem(LEGACY, 'legacy');
    const writes = watchWrites();

    expect(storage().peek('ethBridgeHistory')).toBe('legacy');
    expect(writes.setItem).not.toHaveBeenCalled();
    expect(writes.removeItem).not.toHaveBeenCalled();
    expect(updated).not.toHaveBeenCalled();
    expect(localStorage.getItem(CURRENT)).toBeNull();
    expect(localStorage.getItem(LEGACY)).toBe('legacy');
    expect(localStorage.getItem(OLDER)).toBe('older');
  });

  it('returns the same value as get, which migrates (the spies see that)', () => {
    localStorage.setItem(LEGACY, 'legacy');
    const peeked = storage().peek('ethBridgeHistory');
    const writes = watchWrites();

    expect(storage().get('ethBridgeHistory')).toBe(peeked);
    // `get` copies the legacy value to the current key and removes the legacy key; `peek` does not.
    expect(writes.setItem).toHaveBeenCalledWith(CURRENT, 'legacy');
    expect(writes.removeItem).toHaveBeenCalledWith(LEGACY);
    expect(localStorage.getItem(LEGACY)).toBeNull();
  });

  it("returns '' when no namespace has the key", () => {
    const writes = watchWrites();

    expect(storage().peek('ethBridgeHistory')).toBe('');
    expect(writes.setItem).not.toHaveBeenCalled();
    expect(writes.removeItem).not.toHaveBeenCalled();
  });
});
