import { flushPromises, shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref, shallowReactive, type ComponentPublicInstance } from 'vue';

import BridgePage from '@/features/bridge/pages/BridgePage.vue';
import NetworkFeeWarningDialog from '@/components/shared/Dialog/NetworkFeeWarning.vue';
import BridgeSelectSubAccount from '@/features/bridge/components/SelectSubAccount.vue';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';

type TransferInput = ComponentPublicInstance<{ loading: boolean; isMaxAvailable: boolean }>;
type AccountPanel = ComponentPublicInstance<{ networkName: string }>;
const isLoggedIn = ref(false);
const web3 = reactive({ networkSelected: 1, networkType: BridgeNetworkType.Eth });
const routeParams: { amount?: string } = {};
const push = vi.fn();
const wallet = reactive({
  shouldBalanceBeHidden: false,
  accountAssetsAddressTable: {},
  addAsset: vi.fn(),
  isConfirmTxDialogDisabled: false,
});
const settings = reactive({ allowFeePopup: false, networkFees: { [Operation.EthBridgeOutgoing]: '200' } });
const connectSoraWallet = vi.fn();
const connectEvmWallet = vi.fn();
const connectSubWallet = vi.fn();
const changeEvmNetworkProvided = vi.fn();
const bridge = shallowReactive({
  operation: Operation.EthBridgeOutgoing,
  get isSubBridge() {
    return web3.networkType === BridgeNetworkType.Sub;
  },
  get isSubAccountType() {
    return this.isSubBridge;
  },
  subNetworkConnectionState: reactive({ network: 1, connecting: false, ready: false, connection: null }),
  nativeToken: { symbol: 'ETH', externalDecimals: 18 },
  senderName: 'source',
  recipientName: 'destination',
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
    externalBalance: '8000000000000000000',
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
  updateBridgeHistory: vi.fn(),
  generateHistoryItem: vi.fn(),
  trackTransferSubmitted: vi.fn(),
  form: reactive({ amountSend: '6', amountReceived: '6' }),
  setSendedAmount: vi.fn(),
  setReceivedAmount: vi.fn(),
  setFocusedField: vi.fn(),
  setHistoryId: vi.fn(),
});

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/bridge', params: routeParams, query: {} }),
  useRouter: () => ({ push }),
}));
vi.mock('@/stores/bridge', () => ({ useBridgeStore: () => bridge }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({ registeredAssetsFetching: false, assetDataByAddress: () => null }),
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/web3', () => ({ useWeb3Store: () => web3 }));
vi.mock('@/composables/useWeb3Connection', () => ({
  useWeb3Connection: () => ({
    evmProviderLoading: ref(false),
    evmProvider: ref(null),
    connectEvmWallet,
    connectSubWallet,
    changeEvmNetworkProvided,
  }),
}));
vi.mock('@/composables/useInternalConnect', () => ({ useInternalConnect: () => ({ isLoggedIn, connectSoraWallet }) }));
vi.mock('@/composables/useNetworkFormatter', () => ({
  useNetworkFormatter: () => ({
    formatNetworkShortName: (internal: boolean) => (internal ? 'SORA' : 'Ethereum'),
    formatSelectedNetwork: (internal: boolean) => (internal ? 'SORA' : 'Ethereum'),
    getNetworkIcon: String,
  }),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => [key, params?.tokenSymbol ?? params?.amount].join(' ').trim(),
  }),
}));
vi.mock('@/features/misc/composables/useTonswapBridgeLiquidity', () => ({
  useTonswapBridgeLiquidity: () => ({
    guided: ref(false),
    blocked: ref(false),
    contextKey: ref(''),
    isAllowed: () => true,
  }),
}));

/** Render the bridge controls while leaving wallet and network dialogs closed. */
function mountBridge() {
  const container = { template: '<div><slot /></div>' };
  return shallowMount(BridgePage, {
    global: {
      stubs: {
        TokenInput: {
          name: 'TokenInput',
          props: ['balance', 'isMaxAvailable', 'isSelectAvailable', 'external', 'modelValue', 'loading', 'disabled'],
          emits: ['focus', 'select', 'max', 'update:modelValue'],
          template: '<div><slot name="title-append" /><slot /></div>',
        },
        SForm: container,
        SCard: container,
        GenericPageHeader: container,
        SButton: { template: '<button><slot /></button>' },
      },
      directives: { loading: (element, binding) => element.toggleAttribute('data-loading', Boolean(binding.value)) },
    },
  });
}

describe('BridgePage history loading', () => {
  afterEach(() => {
    delete routeParams.amount;
    isLoggedIn.value = false;
    web3.networkType = BridgeNetworkType.Eth;
    bridge.updateBridgeHistory.mockReset();
    push.mockClear();
  });

  it.each(['route', 'login'])('keeps Ethereum history accessible during a pending %s refresh', async (trigger) => {
    const history = Promise.withResolvers<void>();
    const form = Promise.withResolvers<void>();
    bridge.updateBridgeHistory.mockReturnValueOnce(history.promise);
    if (trigger === 'route') {
      isLoggedIn.value = true;
      routeParams.amount = '2';
      bridge.setSendedAmount.mockReturnValueOnce(form.promise);
    }
    const wrapper = mountBridge();
    try {
      await flushPromises();
      expect(bridge.updateBridgeHistory).not.toHaveBeenCalled();
      if (trigger === 'route') {
        expect(wrapper.get('.bridge-content').attributes('data-loading')).toBeDefined();
        form.resolve();
      } else {
        isLoggedIn.value = true;
      }
      await flushPromises();
      expect(bridge.updateBridgeHistory).toHaveBeenCalledOnce();
      expect(wrapper.get('.bridge-content').attributes('data-loading')).toBeUndefined();
      await wrapper.get('.history-button').trigger('click');
      expect(push).toHaveBeenCalledWith({ name: 'BridgeTransactionsHistory' });
    } finally {
      form.resolve();
      history.resolve();
      wrapper.unmount();
    }
  });

  it.each([BridgeNetworkType.Evm, BridgeNetworkType.Sub])('retains the %s history loader', async (networkType) => {
    web3.networkType = networkType;
    isLoggedIn.value = true;
    const history = Promise.withResolvers<void>();
    bridge.updateBridgeHistory.mockReturnValueOnce(history.promise);
    const wrapper = mountBridge();
    try {
      await flushPromises();
      expect(wrapper.get('.bridge-content').attributes('data-loading')).toBeDefined();
      history.resolve();
      await flushPromises();
      expect(wrapper.get('.bridge-content').attributes('data-loading')).toBeUndefined();
    } finally {
      history.resolve();
      wrapper.unmount();
    }
  });
});

describe('BridgePage form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bridge.isSoraToEvm = true;
    bridge.isValidNetwork = true;
    bridge.recipient = 'recipient';
    settings.allowFeePopup = false;
    web3.networkType = BridgeNetworkType.Eth;
    web3.networkSelected = 1;
    Object.assign(bridge.subNetworkConnectionState, { network: 1, ready: false, connecting: false });

    wallet.shouldBalanceBeHidden = false;
    wallet.isConfirmTxDialogDisabled = false;
    bridge.form.amountSend = '6';
    bridge.form.amountReceived = '6';
    bridge.fees.externalNetworkFee = '0';
    bridge.fees.externalNativeBalance = '0';
    bridge.asset.externalDecimals = 18;
  });

  afterEach(() => vi.useRealTimers());

  /** Set a representable transfer, with gas for this transfer but not the following one. */
  function validTransfer() {
    bridge.form.amountSend = '2';
    bridge.form.amountReceived = '2';
    bridge.fees.externalNetworkFee = '200';
    bridge.fees.externalNativeBalance = '300';
    return mountBridge();
  }

  it('keeps send and receive inputs stable while their wallets and balances reverse', async () => {
    const wrapper = validTransfer();
    const from = wrapper.getComponent<TransferInput>('#bridgeFrom');
    const to = wrapper.getComponent<TransferInput>('#bridgeTo');
    const sender = wrapper.getComponent<AccountPanel>('[data-test-name="connectPolkadot"]');
    const recipient = wrapper.getComponent<AccountPanel>('[data-test-name="useMetamaskProvider"]');
    expect(from.props()).toMatchObject({
      balance: bridge.asset.balance.transferable,
      external: false,
      isSelectAvailable: true,
    });
    expect(to.props()).toMatchObject({
      balance: bridge.asset.externalBalance,
      external: true,
      isMaxAvailable: false,
      isSelectAvailable: false,
    });
    expect(sender.props()).toMatchObject({ address: 'sender', name: 'source', networkName: 'SORA' });
    expect(recipient.props()).toMatchObject({ address: 'recipient', name: 'destination', networkName: 'Ethereum' });
    sender.vm.$emit('connect');
    recipient.vm.$emit('connect');
    expect(connectSoraWallet).toHaveBeenCalledOnce();
    expect(connectEvmWallet).toHaveBeenCalledOnce();

    bridge.isSoraToEvm = false;
    await nextTick();
    expect(from.props()).toMatchObject({ balance: bridge.asset.externalBalance, external: true });
    expect(to.props()).toMatchObject({ balance: bridge.asset.balance.transferable, external: false });
    expect(sender.props('networkName')).toBe('Ethereum');
    expect(recipient.props('networkName')).toBe('SORA');
    sender.vm.$emit('connect');
    expect(connectEvmWallet).toHaveBeenCalledTimes(2);
    from.vm.$emit('focus');
    to.vm.$emit('focus');
    expect(bridge.setFocusedField.mock.calls).toEqual([['Sended'], ['Received']]);
    from.vm.$emit('update:modelValue', '1.1');
    to.vm.$emit('update:modelValue', '1.2');
    to.vm.$emit('max');
    expect(bridge.setSendedAmount.mock.calls).toEqual([['1.1']]);
    expect(bridge.setReceivedAmount.mock.calls).toEqual([['1.2']]);
  });

  it('opens only the asset selector and shows the wallet hint in the footer while disconnected', async () => {
    bridge.recipient = '';
    const wrapper = mountBridge();
    expect(wrapper.get('.bridge-footer__callout').text()).toBe('bridge.connectWallets');
    expect(wrapper.find('[data-test-name="nextButton"]').exists()).toBe(false);
    const asset = wrapper.getComponent({ name: 'BridgeSelectAsset' });
    expect(asset.props('visible')).toBe(false);
    wrapper.getComponent<TransferInput>('#bridgeFrom').vm.$emit('select');
    await nextTick();
    expect(asset.props('visible')).toBe(true);
    const sub = wrapper.getComponent(BridgeSelectSubAccount);
    expect(sub.vm.$attrs).not.toHaveProperty('visible');
    expect(sub.vm.$attrs).not.toHaveProperty('modelValue');
    asset.vm.$emit('update:visible', false);
    await nextTick();
    expect(asset.props('visible')).toBe(false);
  });

  it('uses only the selected Substrate network snapshot for readiness and loading', async () => {
    web3.networkType = BridgeNetworkType.Sub;
    const state = bridge.subNetworkConnectionState;
    state.connecting = true;
    const wrapper = validTransfer();
    const next = wrapper.get('[data-test-name="nextButton"]');
    const input = wrapper.getComponent<TransferInput>('#bridgeTo');
    expect(next.attributes('disabled')).toBeDefined();
    expect(input.props('loading')).toBe(true);
    wrapper.getComponent<AccountPanel>('[data-test-name="useMetamaskProvider"]').vm.$emit('connect');
    expect(connectSubWallet).toHaveBeenCalledOnce();
    web3.networkSelected = 2;
    await nextTick();
    expect(input.props('loading')).toBe(false);
    state.connecting = false;
    state.ready = true;
    await nextTick();
    expect(next.attributes('disabled')).toBeDefined();
    state.network = 2;
    await nextTick();
    expect(next.attributes('disabled')).toBeUndefined();
    await next.trigger('click');
    const review = wrapper.getComponent({ name: 'ConfirmBridgeTransactionDialog' });
    expect(review.props('visible')).toBe(true);
    state.ready = false;
    await nextTick();
    expect(review.props('visible')).toBe(false);
    review.vm.$emit('confirm');
    expect(bridge.generateHistoryItem).not.toHaveBeenCalled();
  });

  it('allows changing an invalid network before blocking a stale guided transfer', async () => {
    bridge.isValidNetwork = false;
    const wrapper = validTransfer();
    await wrapper.setProps({ fundingPreparationBlocked: true });
    const next = wrapper.get('[data-test-name="nextButton"]');
    expect(next.attributes('disabled')).toBeUndefined();
    await next.trigger('click');
    expect(changeEvmNetworkProvided).toHaveBeenCalledOnce();
    bridge.isValidNetwork = true;
    await nextTick();
    expect(next.attributes('disabled')).toBeDefined();
  });

  it('requires both fee approvals in order and cancels a stale review when fees change', async () => {
    settings.allowFeePopup = true;
    const wrapper = validTransfer();
    const next = wrapper.get('[data-test-name="nextButton"]');
    const review = wrapper.getComponent({ name: 'ConfirmBridgeTransactionDialog' });
    const [sora, external] = wrapper.findAllComponents(NetworkFeeWarningDialog);
    await next.trigger('click');
    expect(sora.props('visible')).toBe(true);
    expect(external.props('visible')).toBe(false);
    sora.vm.$emit('update:visible', false);
    sora.vm.$emit('confirm');
    await flushPromises();
    expect(external.props('visible')).toBe(true);
    expect(review.props('visible')).toBe(false);
    bridge.fees.externalNetworkFee = '210';
    await flushPromises();
    expect(external.props('visible')).toBe(false);
    external.vm.$emit('confirm');
    await flushPromises();
    expect(review.props('visible')).toBe(false);
    await next.trigger('click');
    expect(sora.props('visible')).toBe(true);
    sora.vm.$emit('confirm');
    await flushPromises();
    expect(external.props('visible')).toBe(true);
    external.vm.$emit('confirm');
    await flushPromises();
    expect(review.props('visible')).toBe(true);
    expect(bridge.generateHistoryItem).not.toHaveBeenCalled();
  });

  it.each([true, false])('opens one reviewed transfer with wallet confirmation disabled = %s', async (disabled) => {
    wallet.isConfirmTxDialogDisabled = disabled;
    bridge.generateHistoryItem.mockResolvedValueOnce({ id: 'transfer', assetAddress: 'dai' });
    const wrapper = validTransfer();
    const review = wrapper.getComponent({ name: 'ConfirmBridgeTransactionDialog' });
    await wrapper.get('[data-test-name="nextButton"]').trigger('click');
    expect(review.props('visible')).toBe(!disabled);
    if (!disabled) {
      expect(bridge.generateHistoryItem).not.toHaveBeenCalled();
      review.vm.$emit('confirm');
    }
    await flushPromises();
    expect(wallet.addAsset).toHaveBeenCalledWith('dai');
    expect(bridge.setHistoryId).toHaveBeenCalledWith('transfer');
    expect(push).toHaveBeenCalledWith({ name: 'BridgeTransaction' });
    review.vm.$emit('confirm');
    expect(bridge.generateHistoryItem).toHaveBeenCalledOnce();
  });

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
    const wrapper = validTransfer();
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
    const input = wrapper.getComponent<TransferInput>('#bridgeFrom');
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
