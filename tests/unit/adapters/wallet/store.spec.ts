import { createPinia, defineStore, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';

import { getWalletStore } from '@/adapters/wallet/store';

vi.mock('@/stores/wallet', () => ({
  useWalletStore: defineStore('test-wallet', { state: () => ({ isLoggedIn: false }) }),
}));

describe('wallet store adapter', () => {
  it('resolves the wallet for the current app even after the module has loaded', async () => {
    setActivePinia(createPinia());
    const first = await getWalletStore();
    expect(await getWalletStore()).toBe(first);
    setActivePinia(createPinia());
    expect(await getWalletStore()).not.toBe(first);
  });
});
