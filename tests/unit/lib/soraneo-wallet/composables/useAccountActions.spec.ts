import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountActions } from '@/lib/soraneo-wallet/src/composables/useAccountActions';
import { AccountActionTypes, AppWallet } from '@/lib/soraneo-wallet/src/consts';

const { wallet, api, driveAccounts, accountUtils, settingsStorage, delay } = vi.hoisted(() => ({
  wallet: {
    renameAccount: vi.fn(),
    logout: vi.fn(async () => undefined),
    isConnectedAccount: vi.fn(),
  },
  api: { name: 'sdk-api' },
  driveAccounts: { changeName: vi.fn(), getAccount: vi.fn(), delete: vi.fn() },
  accountUtils: {
    verifyAccountJson: vi.fn(),
    exportAccountJson: vi.fn(),
    exportAccount: vi.fn(),
    deleteAccount: vi.fn(),
  },
  settingsStorage: { get: vi.fn(), set: vi.fn() },
  delay: vi.fn(async () => undefined),
}));

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api }));
vi.mock('@/lib/soraneo-wallet/src/services/google/wallet', () => ({ GDriveWallet: { accounts: driveAccounts } }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ delay }));
vi.mock('@/lib/soraneo-wallet/src/util/account', () => accountUtils);
vi.mock('@/lib/soraneo-wallet/src/util/storage', () => ({ settingsStorage }));
vi.mock('@/lib/soraneo-wallet/src/composables/useLoading', () => ({
  useLoading: () => ({ withLoading: (fn: () => Promise<void>) => fn() }),
}));
vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({ withAppNotification: (fn: () => Promise<void>) => fn() }),
}));

describe('useAccountActions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    settingsStorage.get.mockReturnValue('true');
    wallet.isConnectedAccount.mockReturnValue(false);
  });

  it('opens account dialogs and delegates logout directly from account actions', () => {
    const actions = useAccountActions();
    const account = { address: '0x1', name: 'Alice', source: AppWallet.Sora };

    actions.handleAccountAction(AccountActionTypes.Rename, account);
    expect(actions.selectedAccount.value).toEqual(account);
    expect(actions.accountRenameVisibility.value).toBe(true);

    actions.handleAccountAction(AccountActionTypes.Export, account);
    expect(actions.accountExportVisibility.value).toBe(true);

    actions.handleAccountAction(AccountActionTypes.Logout, account);
    expect(wallet.logout).toHaveBeenCalledTimes(1);

    actions.handleAccountAction(AccountActionTypes.Delete, account);
    expect(actions.accountDeleteVisibility.value).toBe(true);
  });

  it('deletes local accounts immediately when the delete popup is disabled', async () => {
    const actions = useAccountActions();
    const account = { address: '0x2', name: 'Alice', source: AppWallet.PolkadotJS };

    settingsStorage.get.mockReturnValue('false');

    actions.handleAccountAction(AccountActionTypes.Delete, account);
    await Promise.resolve();
    await Promise.resolve();

    expect(accountUtils.deleteAccount).toHaveBeenCalledWith(api, '0x2');
    expect(actions.accountDeleteVisibility.value).toBe(false);
  });

  it('keeps the delete confirmation enabled when its persisted flag is corrupt', () => {
    settingsStorage.get.mockReturnValue('{');
    const actions = useAccountActions();
    const account = { address: '0x2', name: 'Alice', source: AppWallet.PolkadotJS };

    expect(() => actions.handleAccountAction(AccountActionTypes.Delete, account)).not.toThrow();

    expect(actions.accountDeleteVisibility.value).toBe(true);
    expect(accountUtils.deleteAccount).not.toHaveBeenCalled();
  });

  it('leaves a disconnected local account label unchanged in the wallet', async () => {
    const actions = useAccountActions();
    const account = { address: '0x3', name: 'Alice', source: AppWallet.Sora };
    actions.handleAccountAction(AccountActionTypes.Rename, account);

    await actions.handleAccountRename('Bob');

    expect(wallet.renameAccount).not.toHaveBeenCalled();
    expect(actions.accountRenameVisibility.value).toBe(false);
  });

  it('renames Google Drive accounts and updates the connected wallet label', async () => {
    const actions = useAccountActions();
    const account = { address: '0x3', name: 'Alice', source: AppWallet.GoogleDrive };

    wallet.isConnectedAccount.mockReturnValue(true);
    actions.handleAccountAction(AccountActionTypes.Rename, account);

    await actions.handleAccountRename('Bob');

    expect(driveAccounts.changeName).toHaveBeenCalledWith('0x3', 'Bob');
    expect(wallet.renameAccount).toHaveBeenCalledWith({ address: '0x3', name: 'Bob' });
    expect(actions.accountRenameVisibility.value).toBe(false);
  });

  it('exports Google Drive accounts by verifying and downloading the restored json', async () => {
    const actions = useAccountActions();
    const account = { address: '0x4', name: 'Alice', source: AppWallet.GoogleDrive };
    const accountJson = { address: '0x4', encoded: 'raw' };
    const verifiedJson = { address: '0x4', encoded: 'verified' };

    driveAccounts.getAccount.mockResolvedValue(accountJson);
    accountUtils.verifyAccountJson.mockReturnValue(verifiedJson);
    actions.handleAccountAction(AccountActionTypes.Export, account);

    await actions.handleAccountExport('secret');

    expect(delay).toHaveBeenCalledWith(250);
    expect(accountUtils.verifyAccountJson).toHaveBeenCalledWith(api, accountJson, 'secret');
    expect(accountUtils.exportAccountJson).toHaveBeenCalledWith(verifiedJson);
    expect(actions.accountExportVisibility.value).toBe(false);
  });

  it('persists delete-popup preferences and removes connected Google Drive accounts', async () => {
    const actions = useAccountActions();
    const account = { address: '0x5', name: 'Alice', source: AppWallet.GoogleDrive };

    wallet.isConnectedAccount.mockReturnValue(true);
    actions.handleAccountAction(AccountActionTypes.Delete, account);

    await actions.handleAccountDelete(false);

    expect(settingsStorage.set).toHaveBeenCalledWith('allowAccountDeletePopup', false);
    expect(wallet.logout).toHaveBeenCalledTimes(1);
    expect(driveAccounts.delete).toHaveBeenCalledWith('0x5');
    expect(actions.accountDeleteVisibility.value).toBe(false);
  });

  it('exports non-Google accounts through the sdk export helper', async () => {
    const actions = useAccountActions();
    const account = { address: '0x6', name: 'Alice', source: AppWallet.PolkadotJS };

    actions.handleAccountAction(AccountActionTypes.Export, account);
    await actions.handleAccountExport('password');

    expect(accountUtils.exportAccount).toHaveBeenCalledWith(api, {
      address: '0x6',
      password: 'password',
    });
    expect(actions.accountExportVisibility.value).toBe(false);
  });
});
