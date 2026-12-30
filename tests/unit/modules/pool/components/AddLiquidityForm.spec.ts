import { Operation } from '@/lib/substrate/sdk';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';

import './liquidityReview';

const wallet = reactive({
  fiatPriceObject: { a: '2000000000000000000', b: '3000000000000000000' },
  isLoggedIn: true,
  address: 'account-a',
  accountSource: 'extension',
  soraNetwork: 'main',
  isConfirmTxDialogDisabled: false,
});
const settings = reactive({
  nodeIsConnected: true,
  slippageTolerance: '0.5',
  networkFees: { [Operation.AddLiquidity]: '10', [Operation.CreatePair]: '20' },
});
const pool = reactive({
  poolApyObject: { pool: '150000000000000000' },
  setAddLiquidityFirstTokenValue: vi.fn(),
  setAddLiquiditySecondTokenValue: vi.fn(),
  addLiquidityFirstToken: { address: 'a', symbol: 'AAA', decimals: 18 },
  addLiquiditySecondToken: { address: 'b', symbol: 'BBB', decimals: 6 },
  addLiquidityFirstTokenValue: '1.000000000000000001',
  addLiquiditySecondTokenValue: '0.000001',
  addLiquidityPrice: '2',
  addLiquidityPriceReversed: '0.5',
  addLiquidityShareOfPool: '10',
  addLiquidityLiquidityInfo: { firstBalance: '1', secondBalance: '32000000', balance: '50' },
  addLiquidityReserveA: '100',
  addLiquidityReserveB: '200',
  addLiquidityTotalSupply: '300',
  addLiquidityMinted: '1',
  addLiquidityReady: true,
  addLiquidityIsAvailable: true,
  addLiquidityIsNotFirstLiquidityProvider: true,
  updateAddLiquiditySubscriptions: vi.fn(),
  resetAddLiquiditySubscriptions: vi.fn(),
  submitAddLiquidity: vi.fn(),
});
const allowFeePopup = ref(false);
const warning = ref(false);
const approved = ref(false);
const insufficientFee = ref(false);
const waitForApproval = vi.fn(async () => {});
const withNotifications = vi.fn(async (handler: () => Promise<void>) => {
  try {
    await handler();
    return { submitted: true };
  } catch {
    return { submitted: false };
  }
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/pool', () => ({ usePoolStore: () => pool }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor: { symbol: 'XOR' } }) }));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string, options?: { tokenSymbol: string }) => options?.tokenSymbol ?? key }),
}));
vi.mock('@/composables/useTransaction', () => ({ useTransaction: () => ({ loading: ref(false), withNotifications }) }));
vi.mock('@/composables/useTokenSelect', () => ({ useTokenSelect: () => ({ isSelectAssetLoading: ref(false) }) }));
vi.mock('@/composables/useNetworkFeeWarning', () => ({
  useNetworkFeeWarning: () => ({ allowFeePopup, isXorSufficientForNextTx: () => false }),
}));
vi.mock('@/composables/useNetworkFeeDialog', () => ({
  useNetworkFeeDialog: () => ({
    showWarningFeeDialog: warning,
    isWarningFeeDialogConfirmed: approved,
    openWarningFeeDialog: () => {
      warning.value = true;
    },
    closeWarningFeeDialog: () => {
      warning.value = false;
    },
    waitOnFeeWarningConfirmation: waitForApproval,
    confirmNetworkFeeWariningDialog: vi.fn(),
  }),
}));
vi.mock('@/utils', () => ({
  getMaxValue: () => '1',
  isMaxButtonAvailable: () => true,
  hasInsufficientBalance: () => false,
  hasInsufficientXorForFee: () => insufficientFee.value,
  getAssetBalance: () => '1',
}));
vi.mock('@/utils/sanitize', () => ({ sanitizeHtml: (value: string) => value }));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: { poolXyk: { getInfo: () => ({ address: 'pool' }) } },
}));
vi.mock('@/components/shared/Dialog/NetworkFeeWarning.vue', () => ({ default: { render: () => null } }));
vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: { name: 'TokenInput', props: ['token', 'modelValue', 'isMaxAvailable'], render: () => null },
}));
vi.mock('@/components/shared/SelectAsset/SelectToken.vue', () => ({ default: { render: () => null } }));
vi.mock('@/components/shared/Settings/SlippageTolerance.vue', () => ({ default: { render: () => null } }));
vi.mock('@/components/shared/PairTokenLogo.vue', () => ({ default: { render: () => null } }));
const Form = (await import('@/modules/pool/components/AddLiquidity/Form.vue')).default;

/** Mount the actual form, confirmation, pair composable and position details together. */
function mountForm() {
  return mount(Form, {
    global: {
      stubs: {
        SForm: { template: '<div><slot/></div>' },
        SButton: { template: '<button><slot/></button>' },
        SIcon: true,
        SRow: true,
        SDivider: true,
      },
    },
  });
}
let wrapper: ReturnType<typeof mountForm>;
describe('AddLiquidityForm.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(wallet, {
      address: 'account-a',
      isLoggedIn: true,
      isConfirmTxDialogDisabled: false,
      soraNetwork: 'main',
      accountSource: 'extension',
    });
    settings.nodeIsConnected = true;
    settings.slippageTolerance = '0.5';
    settings.networkFees[Operation.AddLiquidity] = '10';
    pool.addLiquidityFirstTokenValue = '1.000000000000000001';
    pool.addLiquiditySecondTokenValue = '0.000001';
    pool.addLiquidityReserveA = '100';
    pool.addLiquidityMinted = '1';
    pool.addLiquidityReady = true;
    pool.addLiquidityIsAvailable = true;
    approved.value = allowFeePopup.value = warning.value = insufficientFee.value = false;
    wrapper = mountForm();
  });
  afterEach(() => wrapper.unmount());

  it.each([0, 1])('updates only deposit side %i on input and Max', async (index) => {
    const input = wrapper.findAllComponents({ name: 'TokenInput' })[index];
    const setters = [pool.setAddLiquidityFirstTokenValue, pool.setAddLiquiditySecondTokenValue];
    expect(input.props('isMaxAvailable')).toBe(true);
    input.vm.$emit('update:modelValue', '0.012345');
    input.vm.$emit('max', input.props('token'));
    await flushPromises();
    expect(setters[index].mock.calls).toEqual([['0.012345'], ['1']]);
    expect(setters[1 - index]).not.toHaveBeenCalled();
    settings.networkFees[Operation.AddLiquidity] = '';
    await flushPromises();
    expect(input.props('isMaxAvailable')).toBe(false);
    input.vm.$emit('max', input.props('token'));
    expect(setters[index]).toHaveBeenCalledTimes(2);
  });

  it('shows matching bonus rates in details and review using the shared pool formatter', async () => {
    await wrapper.vm.handleAddLiquidity();
    expect(wrapper.get('.positions').text()).toContain('15%');
    expect(wrapper.get('.review').text()).toContain('15%');
  });

  it('projects the deposit in the correct fiat units only while both amounts are valid', async () => {
    pool.addLiquiditySecondTokenValue = '1.25';
    await flushPromises();
    const second = () => wrapper.findAll('.positions .info-line').find((line) => line.text().startsWith('BBB '));
    expect(second()?.text()).toBe('BBB 33.25');
    expect(second()?.attributes('data-fiat')).toBe('99.75');
    pool.addLiquidityFirstTokenValue = '';
    await flushPromises();
    expect(second()?.text()).toBe('BBB 32');
    expect(second()?.attributes('data-fiat')).toBe('96');
  });

  it('submits once and navigates back when confirmations are disabled', async () => {
    wallet.isConfirmTxDialogDisabled = true;
    await wrapper.get('.action-button').trigger('click');
    await flushPromises();
    expect(withNotifications).toHaveBeenCalledTimes(1);
    expect(pool.submitAddLiquidity).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('back')).toHaveLength(1);
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
  });

  it('uses the precision of each token for both current and estimated positions and the review', async () => {
    expect(wrapper.get('.positions').text()).toContain('createPair.yourPosition');
    expect(wrapper.get('.positions').text()).not.toContain('yourPositionEstimated');
    expect(wrapper.get('.positions').text()).toContain('32.000001');
    expect(wrapper.get('.positions').text()).toContain('1.000000000000000002');
    await wrapper.get('.action-button').trigger('click');
    expect(wrapper.get('.review').text()).toContain('1.000000000000000001');
    expect(wrapper.get('.review').text()).toContain('0.000001');
    expect(pool.submitAddLiquidity).not.toHaveBeenCalled();
    await wrapper.get('.review button').trigger('click');
    await flushPromises();
    expect(pool.submitAddLiquidity).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.review').exists()).toBe(false);
  });

  it.each([
    [true, '0.00000000000000001'],
    [false, '0.00000000000000002'],
  ] as const)(
    'keeps the full network fee in the details and confirmation for existing pool %s',
    async (existing, fee) => {
      pool.addLiquidityIsAvailable = existing;
      await wrapper.vm.handleAddLiquidity();
      expect(wrapper.get('.positions').text()).toContain(fee);
      expect(wrapper.get('.review').text()).toContain(fee);
    }
  );

  it('keeps the real confirmation open after cancellation and accepts a retry', async () => {
    withNotifications.mockResolvedValueOnce({ submitted: false });
    await wrapper.vm.handleAddLiquidity();
    await wrapper.get('.review button').trigger('click');
    await flushPromises();
    expect(wrapper.find('.review').exists()).toBe(true);
    expect(pool.submitAddLiquidity).not.toHaveBeenCalled();
    expect(wrapper.emitted('back')).toBeUndefined();
    await wrapper.get('.review button').trigger('click');
    expect(pool.submitAddLiquidity).toHaveBeenCalledTimes(1);
  });

  it('requires approval of the optional future fee warning', async () => {
    allowFeePopup.value = true;
    await wrapper.vm.handleAddLiquidity();
    expect(waitForApproval).toHaveBeenCalledOnce();
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
    expect(pool.submitAddLiquidity).not.toHaveBeenCalled();
  });

  it('resets balances and reviews synchronously on account changes but retains public reads on logout', async () => {
    expect(pool.updateAddLiquiditySubscriptions).toHaveBeenCalledOnce();
    await wrapper.vm.handleAddLiquidity();
    warning.value = true;
    const count = pool.resetAddLiquiditySubscriptions.mock.calls.length;
    wallet.address = 'account-b';
    expect(pool.resetAddLiquiditySubscriptions).toHaveBeenCalledTimes(count + 1);
    expect(pool.updateAddLiquiditySubscriptions).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
    expect(warning.value).toBe(false);
    wallet.isLoggedIn = false;
    expect(pool.updateAddLiquiditySubscriptions).toHaveBeenCalledTimes(3);
    expect(pool.resetAddLiquiditySubscriptions).toHaveBeenCalledTimes(count + 2);
  });

  it('starts public subscriptions while logged out and prevents submitting', async () => {
    wrapper.unmount();
    wallet.isLoggedIn = false;
    vi.clearAllMocks();
    wrapper = mountForm();
    expect(pool.resetAddLiquiditySubscriptions).toHaveBeenCalledOnce();
    expect(pool.updateAddLiquiditySubscriptions).toHaveBeenCalledOnce();
    await wrapper.vm.handleAddLiquidity();
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
  });

  it.each([
    'fee',
    'slippage',
    'amount',
    'pool',
    'reserve',
    'network',
    'source',
    'balance',
    'reconnect',
    'wallet round trip',
  ])('revokes a pending review on %s change', async (change) => {
    await wrapper.vm.handleAddLiquidity();
    expect(wrapper.vm.confirmDialogVisible).toBe(true);
    switch (change) {
      case 'fee':
        settings.networkFees[Operation.AddLiquidity] = '11';
        break;
      case 'slippage':
        settings.slippageTolerance = '5';
        break;
      case 'amount':
        pool.addLiquidityFirstTokenValue = '2';
        break;
      case 'pool':
        pool.addLiquidityIsAvailable = false;
        break;
      case 'reserve':
        pool.addLiquidityReserveA = '101';
        break;
      case 'network':
        wallet.soraNetwork = 'test';
        break;
      case 'source':
        wallet.accountSource = 'local';
        break;
      case 'balance':
        insufficientFee.value = true;
        break;
      case 'reconnect':
        settings.nodeIsConnected = false;
        settings.nodeIsConnected = true;
        break;
      case 'wallet round trip':
        wallet.address = 'b';
        wallet.address = 'account-a';
        break;
    }
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
    await wrapper.vm.depositLiquidity();
    expect(withNotifications).not.toHaveBeenCalled();
  });

  it.each(['missing fee', 'no XOR', 'zero mint', 'loading', 'disconnected'])(
    'blocks the button and the handler for %s',
    async (reason) => {
      if (reason === 'missing fee') settings.networkFees[Operation.AddLiquidity] = '';
      if (reason === 'no XOR') insufficientFee.value = true;
      if (reason === 'zero mint') pool.addLiquidityMinted = '0';
      if (reason === 'loading') pool.addLiquidityReady = false;
      if (reason === 'disconnected') settings.nodeIsConnected = false;
      await wrapper.vm.handleAddLiquidity();
      expect(wrapper.vm.confirmDialogVisible).toBe(false);
      expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
      if (reason === 'no XOR') expect(wrapper.get('.action-button').text()).toBe('XOR');
    }
  );

  it('does not reuse a fee approval after an edit or start two reviews at once', async () => {
    allowFeePopup.value = true;
    waitForApproval.mockImplementationOnce(async () => {
      await Promise.resolve();
      approved.value = true;
    });
    const first = wrapper.vm.handleAddLiquidity();
    const second = wrapper.vm.handleAddLiquidity();
    pool.addLiquidityFirstTokenValue = '2';
    await Promise.all([first, second]);
    expect(waitForApproval).toHaveBeenCalledOnce();
    expect(wrapper.vm.confirmDialogVisible).toBe(false);
    expect(approved.value).toBe(false);
  });

  it.each(['edit', 'unmount', 'cancel', 'duplicate'])(
    'checks the review after wallet preparation for %s',
    async (action) => {
      withNotifications.mockImplementationOnce(async (handler) => {
        await Promise.resolve();
        try {
          await handler();
          return { submitted: true };
        } catch {
          return { submitted: false };
        }
      });
      await wrapper.vm.handleAddLiquidity();
      const first = wrapper.vm.depositLiquidity();
      if (action === 'edit') pool.addLiquidityFirstTokenValue = '2';
      if (action === 'cancel') wrapper.vm.confirmDialogVisible = false;
      if (action === 'unmount') wrapper.unmount();
      if (action === 'duplicate') await wrapper.vm.depositLiquidity();
      await first;
      expect(withNotifications).toHaveBeenCalledOnce();
      expect(pool.submitAddLiquidity).toHaveBeenCalledTimes(action === 'duplicate' ? 1 : 0);
    }
  );
});
