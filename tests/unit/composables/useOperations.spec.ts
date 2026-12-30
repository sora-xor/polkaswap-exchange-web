import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useOperations } from '@/composables/useOperations';
import { useOperations as useWalletOperations } from '@/lib/soraneo-wallet/src/composables/useOperations';
import { Operation, TransactionStatus } from '@/lib/substrate/sdk/types';

const { account, formatStringValue, t } = vi.hoisted(() => ({
  account: { address: 'sender' },
  formatStringValue: vi.fn((value: string, decimals?: number) =>
    decimals === undefined ? value : `${value} at ${decimals}`
  ),
  t: vi.fn((key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)),
}));

vi.mock('@/lib/soraneo-wallet/src/consts', async () => {
  const { Operation } = await import('@/lib/substrate/sdk/types');
  return { HiddenValue: '***', accountIdBasedOperations: [Operation.Transfer] };
});
vi.mock('@/lib/soraneo-wallet/src/util', () => ({
  formatAddress: (value: string) => `address:${value}`,
  groupRewardsByAssetsList: (rewards: unknown[]) => rewards,
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ account }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t }) }));
vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({ useWalletTranslation: () => ({ t }) }));
vi.mock('@/composables/useNumberFormatter', () => ({ useNumberFormatter: () => ({ formatStringValue }) }));

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  account.address = 'sender';
});

describe.each([
  ['app', useOperations],
  ['wallet', useWalletOperations],
] as const)('%s operation messages', (_, operations) => {
  it('formats transfers from the active account perspective', () => {
    const { getOperationMessage } = operations();
    const transfer = { type: Operation.Transfer, from: 'sender', to: 'recipient', amount: '10', decimals: 18 };
    getOperationMessage(transfer);
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.Transfer',
      expect.objectContaining({
        action: 'sentText',
        address: 'address:recipient',
        direction: 'transaction.to',
        amount: '10 at 18',
      })
    );

    account.address = 'recipient';
    getOperationMessage(transfer);
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.Transfer',
      expect.objectContaining({
        action: 'receivedText',
        address: 'address:sender',
        direction: 'transaction.from',
      })
    );
  });

  it('uses both token precisions and hides both amounts without modifying the swap', () => {
    const { getOperationMessage } = operations();
    const swap = { type: Operation.Swap, amount: '1.000001', decimals: 6, amount2: '2', decimals2: 0 };
    expect(getOperationMessage(swap, true)).toContain('"amount":"***"');
    expect(t).toHaveBeenLastCalledWith('operations.finalized.Swap', expect.objectContaining({ amount2: '***' }));
    getOperationMessage(swap);
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.Swap',
      expect.objectContaining({
        amount: '1.000001 at 6',
        amount2: '2 at 0',
      })
    );
  });

  it('formats grouped rewards and masks every amount on request', () => {
    const { getOperationMessage } = operations();
    const claim = {
      type: Operation.ClaimRewards,
      rewards: [
        { amount: '10', asset: { symbol: 'XOR' } },
        { amount: '20', asset: { symbol: 'VAL' } },
      ],
    };
    expect(getOperationMessage(claim)).toContain('10 XOR operations.andText 20 VAL');
    expect(getOperationMessage(claim, true)).toContain('*** XOR operations.andText *** VAL');
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.ClaimRewards',
      expect.objectContaining({
        amount: '***',
        amount2: '***',
      })
    );
  });

  it('selects the linked referral role and address', () => {
    const { getOperationMessage } = operations();
    const referral = { type: Operation.ReferralSetInvitedUser, from: 'sender', to: 'referrer' };
    getOperationMessage(referral);
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.ReferralSetInvitedUser',
      expect.objectContaining({
        role: 'transaction.referrer',
        address: 'address:referrer',
      })
    );
    account.address = 'referrer';
    getOperationMessage(referral);
    expect(t).toHaveBeenLastCalledWith(
      'operations.finalized.ReferralSetInvitedUser',
      expect.objectContaining({
        role: 'transaction.referral',
        address: 'address:sender',
      })
    );
  });

  it.each([
    [Operation.OrderBookPlaceLimitOrder, TransactionStatus.Invalid, 'buy'],
    [Operation.OrderBookCancelLimitOrder, TransactionStatus.Usurped, 'sell'],
    [Operation.OrderBookCancelLimitOrders, TransactionStatus.Error, 'sell'],
  ] as const)('normalizes %s errors and uppercases the order side', (type, status, side) => {
    const order = { type, status, side };
    operations().getOperationMessage(order);
    expect(t).toHaveBeenLastCalledWith(
      `operations.error.${type}`,
      expect.objectContaining({ side: side.toUpperCase() })
    );
  });

  it('returns an empty message for missing or unknown operations', () => {
    const { getOperationMessage } = operations();
    expect(getOperationMessage()).toBe('');
    expect(getOperationMessage({ type: 'UnknownOperation' as Operation })).toBe('');
  });
});

it('adds market amount formatting only in the app', () => {
  const trade = { type: Operation.PolkamarktBuy, amount: '12.34', decimals: 2 };
  expect(useOperations().getOperationMessage(trade)).toContain('"amount":"12.34 at 2"');
  expect(useWalletOperations().getOperationMessage(trade)).toContain('"amount":"12.34"');
});

it('preserves the wallet title helper and omits the status from title keys', () => {
  const { getTitle } = useWalletOperations();
  expect(getTitle()).toBe('');
  getTitle({ type: Operation.ReferralSetInvitedUser, from: 'sender' });
  expect(t).toHaveBeenLastCalledWith(
    'operations.ReferralSetInvitedUser',
    expect.objectContaining({ role: 'transaction.referrer' })
  );
});
