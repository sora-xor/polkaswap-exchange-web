import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';

import { useNotificationStore as useWalletNotificationStore } from '@/lib/soraneo-wallet/src/stores/notification';
import { useNotificationStore } from '@/stores/notification';

describe('notification store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('keeps the first matching registration', () => {
    const store = useNotificationStore();
    store.replaceErrorMappings([]);
    store.registerErrorMapping({ pattern: 'InsufficientBalance', translationKey: 'errors.balance' });
    store.registerErrorMapping({ pattern: 'InsufficientBalance', translationKey: 'errors.balance.duplicate' });
    expect(store.errorMappings).toHaveLength(1);
    expect(store.resolveErrorMapping('InsufficientBalance occurred')?.translationKey).toBe('errors.balance');
    expect(store.resolveErrorMapping('Another error')).toBeUndefined();
  });

  it('keeps app and wallet mappings independent, including edits to a default pattern', () => {
    const app = useNotificationStore();
    const wallet = useWalletNotificationStore();
    expect(app.$id).toBe('notification');
    expect(wallet.$id).toBe('wallet-notification');
    app.errorMappings[0].translationKey = 'app.only';
    expect(wallet.errorMappings[0].translationKey).toBe('walletSend.errorAddress');
    app.setDefaultErrorTranslationKey('custom.error');
    expect(app.defaultErrorTranslationKey).toBe('custom.error');
    expect(wallet.defaultErrorTranslationKey).toBe('unknownErrorText');
  });

  it('allows blank keys and blank pattern matches only in the wallet store', () => {
    const app = useNotificationStore();
    const wallet = useWalletNotificationStore();
    const empty = { pattern: '', translationKey: 'custom.empty' };
    for (const store of [app, wallet]) {
      store.setDefaultErrorTranslationKey('');
      store.replaceErrorMappings([empty]);
    }
    expect(app.defaultErrorTranslationKey).toBe('unknownErrorText');
    expect(wallet.defaultErrorTranslationKey).toBe('');
    expect(app.resolveErrorMapping('')).toBeUndefined();
    expect(wallet.resolveErrorMapping('')).toEqual(empty);
  });
});
