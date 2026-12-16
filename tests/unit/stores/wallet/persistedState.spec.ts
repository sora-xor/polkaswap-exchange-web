import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const persistedValues = vi.hoisted(() => ({
  account: new Map<string, string>(),
  runtime: new Map<string, string>(),
  settings: new Map<string, string>(),
}));

vi.mock('@/lib/soraneo-wallet/src/util/storage', () => {
  const createStorage = (values: Map<string, string>) => ({
    get: (key: string) => values.get(key) ?? '',
    set: (key: string, value: unknown) => values.set(key, String(value)),
    remove: (key: string) => values.delete(key),
  });

  return {
    storage: createStorage(persistedValues.account),
    runtimeStorage: createStorage(persistedValues.runtime),
    settingsStorage: createStorage(persistedValues.settings),
  };
});

import { DefaultPassphraseTimeout } from '@/lib/soraneo-wallet/src/consts';
import { initialState as createAccountState } from '@/stores/wallet/account/state';
import { initialState as createSettingsState } from '@/stores/wallet/settings/state';
import { initialState as createTransactionsState } from '@/stores/wallet/transactions/state';

describe('wallet persisted state', () => {
  beforeEach(() => {
    persistedValues.account.clear();
    persistedValues.runtime.clear();
    persistedValues.settings.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('selects the built-in SORA wallet before optional Telegram services run', () => {
    vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic' } });
    expect(createAccountState().isDesktop).toBe(true);
  });

  it('preserves desktop wallet mode when Telegram is unavailable', () => {
    vi.stubGlobal('navigator', { userAgent: 'Electron' });
    expect(createAccountState().isDesktop).toBe(true);
  });

  it.each([undefined, '', '  ', true])(
    'keeps browser wallets for an invalid Telegram initData value %s',
    (initData) => {
      vi.stubGlobal('Telegram', { WebApp: { initData } });
      expect(createAccountState().isDesktop).toBe(false);
    }
  );

  it('uses safe account defaults when persisted JSON is malformed', () => {
    persistedValues.settings.set('book', '{');
    persistedValues.settings.set('pinnedAssets', '{');
    persistedValues.settings.set('accountPasswordTimeout', '{');
    persistedValues.account.set('isExternal', '{');

    const state = createAccountState();

    expect(state.book).toEqual({});
    expect(state.pinnedAssets).toEqual([]);
    expect(state.isExternal).toBe(false);
    expect(state.accountPasswordTimeout).toBe(DefaultPassphraseTimeout);
  });

  it('rejects schema-incompatible account values even when they are valid JSON', () => {
    persistedValues.settings.set('book', '[]');
    persistedValues.settings.set('pinnedAssets', '{}');
    persistedValues.settings.set('accountPasswordTimeout', '-1');
    persistedValues.account.set('isExternal', '"true"');

    const state = createAccountState();

    expect(state.book).toEqual({});
    expect(state.pinnedAssets).toEqual([]);
    expect(state.isExternal).toBe(false);
    expect(state.accountPasswordTimeout).toBe(DefaultPassphraseTimeout);
  });

  it.each([
    ['', 'dai'],
    ['DAI', 'dai'],
    ['XOR', 'xor'],
    ['jpy', 'jpy'],
    ['invalid', 'dai'],
  ])('restores the supported display currency for "%s" with a lowercase DAI base', (saved, expected) => {
    persistedValues.settings.set('currency', saved);

    const state = createSettingsState();

    expect(state.currency).toBe(expected);
    expect(state.fiatExchangeRateObject).toEqual({ dai: 1 });
  });

  it('uses safe wallet-setting defaults when persisted values are corrupt', () => {
    persistedValues.settings.set('alerts', '{');
    persistedValues.settings.set('allowTopUpAlerts', '{');
    persistedValues.settings.set('allowFeePopup', '{');
    persistedValues.account.set('filters', 'null');
    persistedValues.account.set('shouldBalanceBeHidden', '{');
    persistedValues.runtime.set('feeMultiplier', 'Infinity');
    persistedValues.runtime.set('version', '1.5');

    const state = createSettingsState();

    expect(state.alerts).toEqual([]);
    expect(state.allowTopUpAlert).toBe(false);
    expect(state.allowFeePopup).toBe(true);
    expect(state.filters).toEqual({ option: 'All', verifiedOnly: false, zeroBalance: false });
    expect(state.shouldBalanceBeHidden).toBe(false);
    expect(state.feeMultiplier).toBe(0);
    expect(state.runtimeVersion).toBe(0);
  });

  it('retains valid price alerts alongside corrupt rows without restoring unusable thresholds', () => {
    const valid = { token: 'rETH', price: '0.000000000000000001', once: false, type: 'raise', wasNotified: true };
    persistedValues.settings.set(
      'alerts',
      JSON.stringify([
        null,
        { ...valid, token: 123 },
        { ...valid, type: 'unknown' },
        { ...valid, price: '-1' },
        valid,
        { ...valid, once: 'false' },
        { ...valid, wasNotified: 'true' },
      ])
    );

    expect(createSettingsState().alerts).toEqual([valid]);
  });

  it('uses enabled transaction dialogs when persisted flags are corrupt', () => {
    persistedValues.settings.set('confirmTxDialogDisabled', '{');
    persistedValues.settings.set('signTxDialogDisabled', '"true"');

    const state = createTransactionsState();

    expect(state.isConfirmTxDialogDisabled).toBe(false);
    expect(state.isSignTxDialogDisabled).toBe(false);
  });
});
