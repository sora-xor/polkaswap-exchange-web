import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import { formattedAmountStub } from '@stubs/walletComponents';
import HistoryPage from '@/features/bridge/pages/BridgeTransactionsHistoryPage.vue';
import { BridgeNetworkType, BridgeTxStatus } from '@/lib/substrate/sdk/bridgeProxy/consts';

const transfer = { assetAddress: 'token', amount: '10.1299', symbol: 'AAA', externalNetwork: 1 };
const bridge = {
  historyPage: 1,
  historyRecord: {
    waiting: { ...transfer, id: 'waiting', outgoing: true, amount2: '0', transactionState: BridgeTxStatus.Failed },
    failed: { ...transfer, id: 'failed', transactionState: BridgeTxStatus.Failed },
    done: { ...transfer, id: 'done', transactionState: BridgeTxStatus.Done, parachainHash: '0xABCD' },
    pending: { ...transfer, id: 'pending', assetAddress: undefined, relaychainBlockId: '0xDEAD' },
  },
  updateBridgeHistory: vi.fn(),
  setHistoryPage: vi.fn(),
};
vi.mock('@/stores/bridge', () => ({ useBridgeStore: () => bridge }));
vi.mock('@/stores/web3', () => ({ useWeb3Store: () => ({ networkType: BridgeNetworkType.Eth }) }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({}) }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({ registeredAssets: { token: { address: '0xEF01', decimals: 2 } } }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, formatDate: String }),
}));
vi.mock('@/composables/usePiniaTelemetry', () => ({ usePiniaTelemetry: vi.fn() }));
vi.mock('@/composables/useBridgeCore', () => ({ useBridgeCore: () => ({}) }));
vi.mock('@/features/bridge/components/NetworkSelector.vue', () => ({ default: { template: '<div />' } }));
vi.mock('vue-router', () => ({ useRouter: () => ({}) }));
vi.mock('@/utils/bridge/common/utils', () => ({
  isOutgoingTransaction: (row: { outgoing?: boolean }) => row.outgoing,
  isWaitingForAction: (row: { id: string }) => row.id === 'waiting',
}));

/** Keep real amount formatting, status handling, pagination and search with offline history. */
function mountRows() {
  return mount(HistoryPage, {
    global: {
      directives: { button: {} },
      stubs: {
        SCard: { template: '<div><slot /></div>' },
        SForm: { template: '<form><slot /></form>' },
        SIcon: { template: '<i />' },
        SearchInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
        FormattedAmount: formattedAmountStub,
        GenericPageHeader: true,
        HistoryPagination: true,
      },
    },
  });
}

describe('bridge history rows', () => {
  it('keeps action-first status, transfer direction, registered precision and a zero receipt', async () => {
    const wrapper = mountRows();
    await flushPromises();
    const rows = wrapper.findAll('.history-item');
    expect(rows.map((row) => row.get('.history-item-status').classes()[1])).toEqual([
      'history-item-status--info',
      'history-item-status--error',
      'history-item-status--success',
      'history-item-status--pending',
    ]);
    expect(rows[0].text()).toContain('bridgeHistory.statusAction');
    expect(rows[0].findAll('.network-icon').map((icon) => icon.classes()[1])).toEqual([
      'network-icon--sora',
      'network-icon--ethereum',
    ]);
    expect(rows[1].findAll('.network-icon').map((icon) => icon.classes()[1])).toEqual([
      'network-icon--ethereum',
      'network-icon--sora',
    ]);
    expect(rows[0].findAll('.formatted-amount-stub').map((amount) => amount.attributes('value'))).toEqual([
      '10.12',
      '0',
    ]);
    expect(rows[1].findAll('.formatted-amount-stub').map((amount) => amount.attributes('value'))).toEqual([
      '10.12',
      '10.12',
    ]);
    expect(rows[3].get('.formatted-amount-stub').attributes('value')).toBe('');
    wrapper.unmount();
  });

  it('searches registered addresses, parachain hashes and relay block IDs without case or outer whitespace', async () => {
    const wrapper = mountRows();
    const input = wrapper.get('input');
    await input.setValue(' 0xef01 ');
    expect(wrapper.findAll('.history-item')).toHaveLength(3);
    await input.setValue('0xabcd');
    expect(wrapper.get('.history-item-status').classes()).toContain('history-item-status--success');
    await input.setValue(' 0xdead');
    expect(wrapper.get('.history-item-status').classes()).toContain('history-item-status--pending');
    wrapper.unmount();
  });

  it('leaves the saved page alone when a refresh completes after navigation', async () => {
    const refresh = Promise.withResolvers<void>();
    bridge.setHistoryPage.mockClear();
    bridge.updateBridgeHistory.mockClear().mockReturnValueOnce(refresh.promise);
    const wrapper = mountRows();
    expect(bridge.updateBridgeHistory).toHaveBeenCalled();
    wrapper.unmount();
    refresh.resolve();
    await flushPromises();
    expect(bridge.setHistoryPage).not.toHaveBeenCalled();
  });
});
