import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import { useTransaction } from '@/composables/useTransaction';
import { useTransaction as useWalletTransaction } from '@/lib/soraneo-wallet/src/composables/useTransaction';
import { Operation, TransactionStatus } from '@/lib/substrate/sdk/types';
import notificationService from '@/services/notification';

const { api, delay, getOperationMessage, translation } = vi.hoisted(() => ({
  api: {
    api: { isReady: Promise.resolve() },
    accountPair: null as { isLocked: boolean; lock: () => void } | null,
    signer: null as object | null,
    historyList: [] as Array<{ id: string; startTime: string }>,
  },
  delay: vi.fn(async () => {}),
  getOperationMessage: vi.fn(() => 'operation-message'),
  translation: { t: vi.fn((key: string) => key), te: () => true },
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api }));
vi.mock('@/utils/timing', () => ({ delay }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => translation,
}));
vi.mock('@/composables/useOperations', () => ({ useOperations: () => ({ getOperationMessage }) }));
vi.mock('@/lib/soraneo-wallet/src/composables/useOperations', () => ({
  useOperations: () => ({ getOperationMessage }),
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ isWalletLoaded: true }) }));

const wallet = reactive({
  isWalletLoaded: true,
  shouldBalanceBeHidden: false,
  accountAssetsAddressTable: {} as Record<string, boolean>,
  addAsset: vi.fn(async () => {}),
  addActiveTransaction: vi.fn(),
  removeActiveTransactions: vi.fn(),
  beforeTransactionSign: vi.fn(async () => {}),
});

const now = 1_700_000_000_000;
const first = { id: 'tx-1', startTime: String(now) };
const second = { id: 'tx-2', startTime: String(now + 1) };
const submitted = { message: 'transactionSubmittedText', severity: 'info' };
const registration = {
  id: 'registered',
  status: TransactionStatus.Finalized,
  type: Operation.RegisterAsset,
  assetAddress: 'registered-asset',
  symbol: 'REG',
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(notificationService, 'notify').mockImplementation(() => {});
  api.accountPair = null;
  api.signer = null;
  api.historyList = [];
  wallet.shouldBalanceBeHidden = false;
  wallet.accountAssetsAddressTable = {};
});

afterEach(() => vi.restoreAllMocks());

describe.each([
  ['app', useTransaction],
  ['wallet', useWalletTransaction],
] as const)('%s transaction notifications', (scope, setup) => {
  it('tracks new history from the same millisecond and skips entries already present', async () => {
    api.historyList.push(first);
    const entry = { ...second, startTime: String(now) };
    const handler = vi.fn(async () => {
      api.historyList.unshift(entry);
    });

    const { withNotifications } = setup();
    expect(await withNotifications(handler)).toEqual({ submitted: true, submittedAt: now, transaction: entry });
    expect(wallet.beforeTransactionSign).toHaveBeenCalledExactlyOnceWith(api);
    expect(handler).toHaveBeenCalledOnce();
    expect(wallet.addActiveTransaction).toHaveBeenCalledExactlyOnceWith(entry.id);
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith(submitted);
    expect(delay).not.toHaveBeenCalled();
  });

  it('announces submission before waiting for delayed history', async () => {
    delay.mockImplementationOnce(async () => {
      expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith(submitted);
      expect(wallet.addActiveTransaction).not.toHaveBeenCalled();
      api.historyList.push(second);
    });

    const result = await setup().withNotifications(async () => {});
    expect(result.transaction).toEqual(second);
    expect(delay).toHaveBeenCalledExactlyOnceWith(50);
    expect(wallet.addActiveTransaction).toHaveBeenCalledExactlyOnceWith(second.id);
  });

  it('stays submitted if history never arrives within the polling budget', async () => {
    const { loading, withNotifications } = setup();
    const result = await withNotifications(async () => {});
    expect(result).toEqual({ submitted: true, submittedAt: now, historyTimedOut: true });
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith(submitted);
    expect(wallet.addActiveTransaction).not.toHaveBeenCalled();
    expect(delay).toHaveBeenCalledTimes(300);
    expect(loading.value).toBe(false);
  });

  it.each(['preflight', 'submission'])('relocks only the original key after a %s failure', async (stage) => {
    const error = new Error('wallet rejected');
    const original = {
      isLocked: true,
      lock: vi.fn(() => {
        original.isLocked = true;
      }),
    };
    const replacement = { isLocked: false, lock: vi.fn() };
    api.accountPair = original;
    wallet.beforeTransactionSign.mockImplementationOnce(async () => {
      original.isLocked = false;
      if (stage === 'preflight') throw error;
    });
    const handler = vi.fn(async () => {
      api.accountPair = replacement;
      throw error;
    });

    const { withNotifications, loading } = setup();
    const result = await withNotifications(handler);
    expect(result).toEqual(scope === 'app' ? { submitted: false, error } : { submitted: false });
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({ message: error.message, severity: 'error' });
    expect(handler).toHaveBeenCalledTimes(stage === 'submission' ? 1 : 0);
    expect(wallet.addActiveTransaction).not.toHaveBeenCalled();
    expect(original.isLocked).toBe(true);
    expect(original.lock).toHaveBeenCalledOnce();
    expect(replacement.lock).not.toHaveBeenCalled();
    expect(loading.value).toBe(false);
  });

  it('leaves a local pair alone when using an external signer', async () => {
    api.signer = {};
    api.accountPair = { isLocked: false, lock: vi.fn() };
    const result = await setup().withNotifications(async () => {
      api.historyList.push(first);
    });
    expect(result.transaction).toEqual(first);
    expect(api.accountPair.lock).not.toHaveBeenCalled();
  });

  it.each([TransactionStatus.Finalized, TransactionStatus.Error, TransactionStatus.Invalid, TransactionStatus.Usurped])(
    'waits for %s before announcing and clearing an included transaction',
    (status) => {
      const { handleChangeTransaction } = setup();
      const included = { id: 'tx', type: Operation.Swap, status: TransactionStatus.InBlock };
      handleChangeTransaction(included, null);
      expect(notificationService.notify).not.toHaveBeenCalled();
      expect(wallet.removeActiveTransactions).not.toHaveBeenCalled();

      wallet.shouldBalanceBeHidden = true;
      const terminal = { ...included, status };
      handleChangeTransaction(terminal, included);
      expect(getOperationMessage).toHaveBeenCalledExactlyOnceWith(terminal, true);
      expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({
        message: 'operation-message',
        severity: status === TransactionStatus.Finalized ? 'success' : 'error',
      });
      expect(wallet.removeActiveTransactions).toHaveBeenCalledExactlyOnceWith(['tx']);
    }
  );

  it.each([TransactionStatus.Error, TransactionStatus.Invalid, TransactionStatus.Usurped])(
    'reports a transaction first seen as %s',
    (status) => {
      const tx = { id: 'failed', type: Operation.Transfer, status };
      setup().handleChangeTransaction(tx, null);
      expect(getOperationMessage).toHaveBeenCalledExactlyOnceWith(tx, false);
      expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({
        message: 'operation-message',
        severity: 'error',
      });
      expect(wallet.removeActiveTransactions).toHaveBeenCalledExactlyOnceWith([tx.id]);
    }
  );

  it.each([false, true])(
    'adds a missing registered asset once when the outcome was already shown = %s',
    async (alreadyShown) => {
      setup().handleChangeTransaction(registration, alreadyShown ? registration : null);
      await Promise.resolve();
      expect(wallet.addAsset).toHaveBeenCalledExactlyOnceWith(registration.assetAddress);
      expect(translation.t).toHaveBeenCalledWith('addAsset.success', { symbol: 'REG' });
      expect(notificationService.notify).toHaveBeenCalledTimes(alreadyShown ? 1 : 2);
      expect(notificationService.notify).toHaveBeenLastCalledWith({ message: 'addAsset.success', severity: 'success' });
      expect(wallet.removeActiveTransactions).toHaveBeenCalledExactlyOnceWith([registration.id]);
    }
  );

  it('retires the transaction without reporting asset success if adding the asset fails', async () => {
    const error = new Error('unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    wallet.addAsset.mockRejectedValueOnce(error);
    setup().handleChangeTransaction(registration, registration);
    await Promise.resolve();
    expect(log).toHaveBeenCalledWith('Failed to add asset after registration:', error);
    expect(notificationService.notify).not.toHaveBeenCalled();
    expect(wallet.removeActiveTransactions).toHaveBeenCalledExactlyOnceWith([registration.id]);
  });

  it('announces a different finalized transaction without adding an existing asset again', () => {
    const { handleChangeTransaction } = setup();
    wallet.accountAssetsAddressTable[registration.assetAddress] = true;
    handleChangeTransaction(registration, { ...registration, id: 'other' });
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({
      message: 'operation-message',
      severity: 'success',
    });
    expect(wallet.addAsset).not.toHaveBeenCalled();
    expect(wallet.removeActiveTransactions).toHaveBeenCalledExactlyOnceWith([registration.id]);
  });
});

it.each([
  ['app', useTransaction, useTransaction],
  ['wallet', useWalletTransaction, useWalletTransaction],
  ['app and wallet', useTransaction, useWalletTransaction],
] as const)('reserves distinct history entries for concurrent %s submissions', async (_, setupFirst, setupSecond) => {
  const bothStarted = Promise.withResolvers<void>();
  let started = 0;
  const submit = () => {
    if (++started === 2) {
      api.historyList.push(first);
      bothStarted.resolve();
    }
    return bothStarted.promise;
  };
  delay.mockImplementationOnce(async () => {
    api.historyList.push(second);
  });

  const results = await Promise.all([setupFirst().withNotifications(submit), setupSecond().withNotifications(submit)]);
  expect(delay).toHaveBeenCalledExactlyOnceWith(50);
  expect(results.map((result) => result.transaction?.id).sort()).toEqual([first.id, second.id]);
  expect(wallet.addActiveTransaction.mock.calls.map(([id]) => id).sort()).toEqual([first.id, second.id]);
});

it('propagates an unexpected wallet notification failure after relocking the key', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = new Error('notification failed');
  vi.mocked(notificationService.notify).mockImplementationOnce(() => {
    throw error;
  });
  const original = { isLocked: false, lock: vi.fn() };
  api.accountPair = original;
  const pending = useWalletTransaction().withNotifications(async () => {
    throw new Error('changed review');
  });
  await expect(pending).rejects.toBe(error);
  expect(original.lock).toHaveBeenCalledOnce();
});

it('keeps the hidden-balance flag reactive for wallet send max availability', () => {
  const { shouldBalanceBeHidden } = useWalletTransaction();
  expect(shouldBalanceBeHidden.value).toBe(false);
  wallet.shouldBalanceBeHidden = true;
  expect(shouldBalanceBeHidden.value).toBe(true);
});
