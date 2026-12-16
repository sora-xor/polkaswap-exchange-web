import { mount } from '@vue/test-utils';
import { ref, type Ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { mountSetup } from '@stubs/mountSetup';
import { Operation, type HistoryItem } from '@/lib/substrate/sdk/types';

// The SDK emits lowercase status keys in persisted history.
vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  TransactionStatus: (await import('@/lib/substrate/sdk/types')).TransactionStatus,
}));

let selectedTransaction: HistoryItem;

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    blockNumber: 0,
    assetsDataTable: {},
    account: { address: 'sender' },
    whitelistIdsBySymbol: { DAI: 'dai', XOR: 'xor' },
    whitelist: {
      dai: { icon: 'https://assets.example.com/dai.png' },
      xor: { icon: 'https://assets.example.com/xor.png' },
    },
    selectedTransaction,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({
    t: (key: string) => (key === 'historyErrorMessages.generalError' ? 'General error' : key),
    formatDate: vi.fn(() => ''),
    showAppNotification: vi.fn(),
    dayjsLocale: ref('en'),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    mst: {
      isMST: vi.fn(() => false),
      getPrevoiusAccount: vi.fn(() => null),
    },
  },
}));

import WalletTransactionDetails from '@/lib/soraneo-wallet/src/components/WalletTransactionDetails.vue';

/** Read the computed refs returned by the component's setup function before template unwrapping. */
const mountDetails = () =>
  mountSetup(WalletTransactionDetails, {}, { emit: vi.fn() }).state as unknown as {
    statusTitle: Ref<string>;
    isCompleteTransaction: Ref<boolean>;
    errorMessage: Ref<string | null>;
  };

describe('Wallet WalletTransactionDetails', () => {
  beforeEach(() => {
    selectedTransaction = {
      errorMessage: { section: 'Balances', name: 'UnknownError' },
      type: Operation.Transfer,
      status: 'error',
    };
  });

  it('renders the same XOR icon for the swap output and the network fee', () => {
    selectedTransaction = {
      type: Operation.Swap,
      status: 'finalized',
      from: 'sender',
      amount: '1.44',
      symbol: 'DAI',
      amount2: '250518677.9321165',
      symbol2: 'XOR',
      soraNetworkFee: '10000000000000000',
    };
    const wrapper = mount(WalletTransactionDetails, {
      global: { stubs: { TransactionHashView: true } },
    });

    const [input, output, fee] = wrapper.findAll('.asset-logo');
    expect(input.attributes('style')).toContain('dai.png');
    expect(output.attributes('style')).toContain('xor.png');
    expect(fee.attributes('style')).toBe(output.attributes('style'));
    expect(wrapper.text()).toContain('0.01 XOR');
  });

  it.each([
    ['EVM_PENDING', 'pending'],
    ['EVM_REJECTED', 'failed'],
    ['EVM_COMMITED', 'complete'],
  ])('keeps the destination state %s visible after source finalization', (transactionState, expected) => {
    selectedTransaction = { type: Operation.EthBridgeOutgoing, status: 'finalized', transactionState };
    const state = mountDetails();
    expect(state.statusTitle.value).toBe(`transaction.statuses.${expected}`);
  });

  it.each([
    ['inblock', 'pending'],
    ['usurped', 'failed'],
    ['invalid', 'failed'],
    ['finalized', 'complete'],
  ])('renders %s as %s', (status, expected) => {
    selectedTransaction.status = status;
    const state = mountDetails();
    expect(state.statusTitle.value).toBe(`transaction.statuses.${expected}`);
    expect(state.isCompleteTransaction.value).toBe(expected === 'complete');
  });

  it('falls back to the general localized error when a specific translation is missing', () => {
    const state = mountDetails();

    expect(state.errorMessage.value).toBe('General error');
  });
});
