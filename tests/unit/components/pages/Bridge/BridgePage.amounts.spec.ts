import { shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref, type ComponentPublicInstance } from 'vue';

import BridgePage from '@/features/bridge/pages/BridgePage.vue';
import { FPNumber } from '@/lib/substrate/sdk';

const wallet = reactive({ shouldBalanceBeHidden: false });
const bridge = {
  isSoraToEvm: true,
  sender: 'sender',
  recipient: 'recipient',
  isValidNetwork: true,
  isRegisteredAsset: true,
  asset: {
    address: 'dai',
    symbol: 'DAI',
    decimals: 18,
    externalDecimals: 18,
    balance: { transferable: '20000000000000000000' },
  },
  balances: { assetExternalMinBalance: '0', outgoingMaxLimit: new FPNumber('5') },
  fees: reactive({
    soraNetworkFee: '0',
    externalNetworkFee: '0',
    externalNativeBalance: '0',
    externalTransferFee: '0',
  }),
  flags: reactive({ externalNetworkFeeFetching: false }),
  get externalNetworkFeeKey(): string {
    return this.form.amountSend;
  },
  get isExternalNetworkFeeReady(): boolean {
    return this.fees.externalNetworkFee !== '0';
  },
  updateExternalNetworkFee: vi.fn(),
  generateHistoryItem: vi.fn(),
  trackTransferSubmitted: vi.fn(),
  form: reactive({ amountSend: '6', amountReceived: '6' }),
  setSendedAmount: vi.fn(),
};

vi.mock('vue-router', () => ({ useRoute: () => ({ path: '/bridge', params: {}, query: {} }), useRouter: () => ({}) }));
vi.mock('@/stores/bridge', () => ({ useBridgeStore: () => bridge }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ assetDataByAddress: () => null }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({}) }));
vi.mock('@/stores/web3', () => ({ useWeb3Store: () => ({ networkSelected: 1 }) }));
vi.mock('@/composables/useWeb3Connection', () => ({ useWeb3Connection: () => ({ evmProviderLoading: ref(false) }) }));
vi.mock('@/composables/useInternalConnect', () => ({ useInternalConnect: () => ({ isLoggedIn: ref(false) }) }));
vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({ formatNetworkShortName: () => 'Ethereum' }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => [key, params?.tokenSymbol ?? params?.amount].join(' ').trim(),
  }),
}));
vi.mock('@/features/misc/composables/useTonswapBridgeLiquidity', () => ({
  useTonswapBridgeLiquidity: () => ({ guided: ref(false), blocked: ref(false), isAllowed: () => true }),
}));

/** Render the bridge controls while leaving wallet and network dialogs closed. */
function mountBridge() {
  const container = { template: '<div><slot /></div>' };
  return shallowMount(BridgePage, {
    global: {
      stubs: {
        SForm: container,
        SCard: container,
        SButton: { template: '<button><slot /></button>' },
      },
      directives: { loading: () => {} },
    },
  });
}

describe('BridgePage amounts', () => {
  beforeEach(() => {
    wallet.shouldBalanceBeHidden = false;
    bridge.form.amountSend = '6';
    bridge.form.amountReceived = '6';
    bridge.fees.externalNetworkFee = '0';
    bridge.fees.externalNativeBalance = '0';
    bridge.asset.externalDecimals = 18;
    bridge.updateExternalNetworkFee.mockClear();
    bridge.setSendedAmount.mockClear();
  });

  afterEach(() => vi.useRealTimers());

  it('debounces the first edit, prevents zero-cost confirmation and lets a failed estimate be retried', async () => {
    vi.useFakeTimers();
    bridge.form.amountSend = '';
    bridge.form.amountReceived = '';
    const wrapper = mountBridge();
    const next = wrapper.get('[data-test-name="nextButton"]');
    bridge.form.amountSend = '1';
    bridge.form.amountReceived = '1';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    bridge.form.amountSend = '2';
    bridge.form.amountReceived = '2';
    await nextTick();
    await vi.advanceTimersByTimeAsync(150);
    expect(bridge.updateExternalNetworkFee).not.toHaveBeenCalled();
    const status = wrapper.get('[role="status"]');
    expect(status.text()).toContain('communityStore.widget.estimating');
    expect(status.element.compareDocumentPosition(next.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(next.attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-test-name="retryFee"]').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(bridge.updateExternalNetworkFee).toHaveBeenCalledOnce();
    expect(wrapper.get('[role="status"]').text()).toContain('provider.messages.notAvailable');
    expect(wrapper.find('.info-line-container').exists()).toBe(false);
    expect(next.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-test-name="retryFee"]').trigger('click');
    expect(bridge.updateExternalNetworkFee).toHaveBeenCalledTimes(2);
    bridge.fees.externalNetworkFee = '200';
    await nextTick();
    expect(next.attributes('disabled')).toBeDefined();
    bridge.fees.externalNativeBalance = '300';
    await nextTick();
    expect(next.attributes('disabled')).toBeUndefined();
    expect(wrapper.find('.info-line-container').exists()).toBe(true);
    bridge.fees.externalNetworkFee = '0';
    await nextTick();
    expect(next.attributes('disabled')).toBeDefined();
    wrapper.getComponent({ name: 'ConfirmBridgeTransactionDialog' }).vm.$emit('confirm');
    await nextTick();
    expect(bridge.generateHistoryItem).not.toHaveBeenCalled();
    expect(bridge.trackTransferSubmitted).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('dismisses a review when a refreshed estimate changes but preserves it for an identical one', async () => {
    bridge.form.amountSend = '2';
    bridge.form.amountReceived = '2';
    bridge.fees.externalNetworkFee = '200';
    bridge.fees.externalNativeBalance = '300';
    const wrapper = mountBridge();
    await wrapper.get('[data-test-name="nextButton"]').trigger('click');
    await nextTick();
    const review = wrapper.getComponent({ name: 'ConfirmBridgeTransactionDialog' });
    expect(review.props('visible')).toBe(true);
    bridge.flags.externalNetworkFeeFetching = true;
    await nextTick();
    bridge.flags.externalNetworkFeeFetching = false;
    await nextTick();
    expect(review.props('visible')).toBe(true);
    bridge.fees.externalNetworkFee = '210';
    await nextTick();
    expect(review.props('visible')).toBe(false);
    expect(bridge.generateHistoryItem).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('cancels the pending edit timer when leaving the form', async () => {
    vi.useFakeTimers();
    const wrapper = mountBridge();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(500);
    expect(bridge.updateExternalNetworkFee).not.toHaveBeenCalled();
  });

  it.each(['amountSend', 'amountReceived'] as const)('blocks a non-representable %s even with gas', (field) => {
    bridge.asset.externalDecimals = 6;
    bridge.form.amountSend = '1';
    bridge.form.amountReceived = '1';
    bridge.form[field] = '0.333333333333333333';
    bridge.fees.externalNetworkFee = '200';
    bridge.fees.externalNativeBalance = '300';
    const wrapper = mountBridge();
    const next = wrapper.get('[data-test-name="nextButton"]');
    expect(wrapper.get('[role="status"]').text()).toContain('invalid-amount');
    expect(next.attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('distinguishes a bridge cap from insufficient funds and identifies the selected token', async () => {
    const wrapper = mountBridge();
    const next = wrapper.get('[data-test-name="nextButton"]');
    expect(next.text()).toBe('exceededAmountText maxAmountText');
    expect(next.attributes('disabled')).toBeDefined();
    const card = wrapper.getComponent<ComponentPublicInstance>('.bridge-limit-card');
    expect(card.props()).toMatchObject({ amount: '5', symbol: 'DAI' });

    bridge.form.amountSend = '21';
    await nextTick();
    expect(next.text()).toBe('insufficientBalanceText DAI');
    wrapper.unmount();
  });

  it('caps Max at the bridge limit and prevents a stale Max event from disclosing a hidden balance', async () => {
    const wrapper = mountBridge();
    const input = wrapper.getComponent<ComponentPublicInstance<{ isMaxAvailable: boolean }>>('#bridgeFrom');
    expect(input.props('isMaxAvailable')).toBe(true);
    input.vm.$emit('max');
    expect(bridge.setSendedAmount).toHaveBeenCalledWith('5');

    wallet.shouldBalanceBeHidden = true;
    await nextTick();
    expect(input.props('isMaxAvailable')).toBe(false);
    input.vm.$emit('max');
    expect(bridge.setSendedAmount).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
