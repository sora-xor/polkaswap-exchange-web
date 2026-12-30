import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shallowReactive } from 'vue';

import { useBridgeHistory } from '@/composables/useBridgeHistory';
import useBridgeHistorySource from '@/composables/useBridgeHistory.ts?raw';
import { PageNames } from '@/consts';

const router = { push: vi.fn(), currentRoute: { value: { query: {} as Record<string, unknown> } } };
const bridge = shallowReactive({
  updateForm: vi.fn(),
  setHistoryId: vi.fn(),
  setAssetAddress: vi.fn(),
  setHistoryPage: vi.fn(),
  updateInternalHistory: vi.fn(),
  updateExternalHistory: vi.fn(),
  generateHistoryItem: vi.fn(),
  historyRecord: {},
  historyLoading: {} as Record<string, boolean>,
  networkHistoryId: 'kusama',
  historySourceKey: 'kusama-source',
});

vi.mock('vue-router', () => ({ useRouter: () => router }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ networkFees: {} }) }));
vi.mock('@/stores/bridge', () => ({ useBridgeStore: () => bridge }));
vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({ withLoading: (cb: () => void) => cb() }),
}));
vi.mock('@/utils/bridge/common/utils', () => ({ isOutgoingTransaction: () => true }));

describe('useBridgeHistory', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.replaceState({}, '', '/bridge/history');
    router.currentRoute.value.query = {};
    bridge.historyRecord = {};
    bridge.historyLoading = {};
    bridge.networkHistoryId = 'kusama';
  });

  it('reads canonical history and follows the selected network loading flag', () => {
    const tx = { id: 'tx-1' };
    const { history, historySourceKey, networkHistoryLoading } = useBridgeHistory();
    bridge.historyRecord = { [tx.id]: tx };
    bridge.historyLoading = { kusama: true };

    expect(history.value[tx.id]).toStrictEqual(tx);
    expect(historySourceKey.value).toBe(bridge.historySourceKey);
    expect(networkHistoryLoading.value).toBe(true);
    bridge.networkHistoryId = 'polkadot';
    expect(networkHistoryLoading.value).toBe(false);
  });

  it('forwards the requested page, refresh options and generated receipt to the store', async () => {
    const view = useBridgeHistory();
    const receipt = { id: 'receipt' };
    bridge.generateHistoryItem.mockResolvedValue(receipt);
    view.setHistoryPage(2);
    await view.updateInternalHistory();
    await view.updateExternalHistory(true);
    expect(await view.generateHistoryItem(receipt)).toBe(receipt);
    expect(bridge.setHistoryPage).toHaveBeenCalledWith(2);
    expect(bridge.updateInternalHistory).toHaveBeenCalledOnce();
    expect(bridge.updateExternalHistory).toHaveBeenCalledWith(true);
    expect(bridge.generateHistoryItem).toHaveBeenCalledWith(receipt);
  });

  it('opens the canonical transfer while its asset balances refresh', async () => {
    const tx = { id: 'tx-canonical', assetAddress: 'asset-1' };
    bridge.historyRecord = { [tx.id]: tx };
    const balances = Promise.withResolvers<void>();
    bridge.setAssetAddress.mockReturnValue(balances.promise);
    await useBridgeHistory().showHistory(tx.id);
    expect(bridge.updateForm).toHaveBeenCalledWith({ isSoraToEvm: true });
    expect(bridge.setAssetAddress).toHaveBeenCalledWith('asset-1');
    expect(bridge.setHistoryId).toHaveBeenCalledWith(tx.id);
    expect(router.push).toHaveBeenCalledWith({ name: PageNames.BridgeTransaction });
    balances.resolve();
  });

  it('does not select a removed transfer', async () => {
    await useBridgeHistory().showHistory('missing');
    expect(bridge.updateForm).not.toHaveBeenCalled();
    expect(bridge.setHistoryId).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('navigates back to bridge when browser history does not have an in-app back location', () => {
    useBridgeHistory().handleBack();
    expect(router.push).toHaveBeenCalledWith({ name: PageNames.Bridge });
  });

  it('uses browser history back location when available', async () => {
    window.history.replaceState({ back: '/bridge' }, '', '/bridge/history');
    await useBridgeHistory().showHistory();
    expect(router.push).toHaveBeenCalledWith('/bridge');
  });

  it('keeps bridge navigation on vue-router and browser history state', () => {
    expect(useBridgeHistorySource).toContain("import { useRouter } from 'vue-router';");
    expect(useBridgeHistorySource).toContain("from '@/features/bridge/services/navigationHistory'");
    expect(useBridgeHistorySource).not.toContain("from '@/router'");
    expect(useBridgeHistorySource).not.toContain("from '@/stores/router'");
  });

  it('recovers the tagged row purpose and preserves it only when returning to bridge review', async () => {
    const tx = { id: 'generic-row', assetAddress: 'asset-1', payload: { buyXorFunding: 'ethereum-dai-v1' } };
    bridge.historyRecord = { [tx.id]: tx };
    const view = useBridgeHistory();
    await view.showHistory(tx.id);
    expect(router.push).toHaveBeenLastCalledWith({ name: PageNames.BridgeTransaction, query: { buyXor: '1' } });
    router.currentRoute.value.query = { buyXor: '1' };
    view.handleBack();
    expect(router.push).toHaveBeenLastCalledWith({ name: PageNames.Bridge, query: { buyXor: '1', asset: 'DAI' } });
    bridge.historyRecord = { ordinary: { id: 'ordinary', assetAddress: 'asset-1' } };
    await view.showHistory('ordinary');
    expect(router.push).toHaveBeenLastCalledWith({ name: PageNames.BridgeTransaction });
  });
});
