import { FPNumber } from '@/lib/substrate/sdk';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import SSlider from '@/components/shared/compat/SSlider.vue';
import RemoveLiquidityForm from '@/modules/pool/components/RemoveLiquidity/Form.vue';

const beforeSign = vi.fn(async () => {});
const wallet = reactive({
  isConfirmTxDialogDisabled: true,
  shouldBalanceBeHidden: false,
  address: 'wallet-a',
  soraNetwork: 'Prod',
});
const poolStore = reactive({
  removeLiquidityOutputs: [FPNumber.ONE, FPNumber.ONE],
  submitRemoveLiquidity: vi.fn(),
  removeLiquidityRemovePart: '10',
  removeLiquidityLiquidityAmount: '10',
  removeLiquidityFirstTokenAmount: '2',
  removeLiquiditySecondTokenAmount: '3',
  removeLiquidityFocusedField: null as string | null,
  removeLiquidityLiquidity: null as { balance: string } | null,
  removeLiquidityLiquidityBalanceFull: FPNumber.fromNatural(100),
  removeLiquidityLiquidityBalance: FPNumber.fromNatural(100),
  removeLiquidityDemeterLockedBalance: FPNumber.ZERO,
  removeLiquidityCeresLockedBalance: FPNumber.ZERO,
  removeLiquidityFirstToken: { address: 'first', symbol: 'FIRST', decimals: 18 },
  removeLiquiditySecondToken: { address: 'second', symbol: 'SECOND', decimals: 18 },
  removeLiquidityFirstTokenBalance: FPNumber.fromNatural(100),
  removeLiquiditySecondTokenBalance: FPNumber.fromNatural(100),
  removeLiquidityShareOfPool: '',
  removeLiquidityPrice: '',
  removeLiquidityPriceReversed: '',
  setRemoveLiquidityPart: vi.fn(async (value: string) => {
    poolStore.removeLiquidityRemovePart = value;
  }),
  setRemoveLiquidityFirstTokenAmount: vi.fn(async (value: string) => {
    poolStore.removeLiquidityFirstTokenAmount = value;
  }),
  setRemoveLiquiditySecondTokenAmount: vi.fn(async (value: string) => {
    poolStore.removeLiquiditySecondTokenAmount = value;
  }),
  setRemoveLiquidityFocusedField: vi.fn(),
  resetRemoveLiquidityFocusedField: vi.fn(),
});

vi.mock('@/stores/pool', () => ({ usePoolStore: () => poolStore }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ slippageTolerance: '0.5' }) }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor: null }) }));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => wallet,
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatCodecNumber: (value: string) => value,
    getFPNumber: (value: string | number) => new FPNumber(value),
  }),
}));
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({
    loading: ref(false),
    withNotifications: async (fn: () => Promise<void>) => {
      await beforeSign();
      try {
        await fn();
        return { submitted: true };
      } catch {
        return { submitted: false };
      }
    },
  }),
}));
vi.mock('@/composables/useNetworkFeeWarning', () => ({
  useNetworkFeeWarning: () => ({
    allowFeePopup: ref(false),
    isXorSufficientForNextTx: vi.fn(() => true),
    networkFees: ref({}),
  }),
}));
vi.mock('@/composables/useNetworkFeeDialog', () => ({
  useNetworkFeeDialog: () => ({
    showWarningFeeDialog: ref(false),
    isWarningFeeDialogConfirmed: ref(false),
    openWarningFeeDialog: vi.fn(),
    closeWarningFeeDialog: vi.fn(),
    confirmNetworkFeeWariningDialog: vi.fn(),
    waitOnFeeWarningConfirmation: vi.fn(),
  }),
}));
vi.mock('@/utils', () => ({
  hasInsufficientXorForFee: () => false,
  formatDecimalPlaces: (value: FPNumber) => value.toString(),
}));
vi.mock('@/components/shared/Dialog/NetworkFeeWarning.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/shared/Input/TokenInput.vue', () => ({ default: { name: 'TokenInput', template: '<div />' } }));
vi.mock('@/components/shared/Settings/SlippageTolerance.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/modules/pool/components/RemoveLiquidity/Confirm.vue', () => ({
  default: { name: 'Confirm', props: ['visible'], template: '<div />' },
}));
vi.mock('@/modules/pool/components/RemoveLiquidity/TransactionDetails.vue', () => ({
  default: { template: '<div />' },
}));

/** Mount the production percentage controls while isolating unrelated wallet and transaction flows. */
function mountForm() {
  return mount(RemoveLiquidityForm, {
    global: {
      components: { 's-float-input': SFloatInput, 's-slider': SSlider },
      stubs: { 's-form': { template: '<form><slot /></form>' } },
    },
  });
}

describe('Remove liquidity percentage controls', () => {
  beforeEach(() => {
    wallet.isConfirmTxDialogDisabled = true;
    wallet.address = 'wallet-a';
    poolStore.removeLiquidityOutputs = [FPNumber.ONE, FPNumber.ONE];
    poolStore.removeLiquidityLiquidity = null;
    poolStore.removeLiquidityFocusedField = null;
    poolStore.removeLiquidityFirstTokenAmount = '2';
    poolStore.removeLiquiditySecondTokenAmount = '3';
    poolStore.removeLiquidityFirstTokenBalance = FPNumber.fromNatural(100);
    poolStore.removeLiquiditySecondTokenBalance = FPNumber.fromNatural(100);
    vi.clearAllMocks();
    poolStore.removeLiquidityRemovePart = '10';
    poolStore.removeLiquidityLiquidityBalance = FPNumber.fromNatural(100);
  });

  it.each([
    ['', 'one-char', '0'],
    ['1', 'one-char', '1'],
    ['10', 'two-char', '10'],
    ['100', 'three-char', '100'],
  ])('renders percentage %j with separate suffix and matching slider', (value, charClass, sliderValue) => {
    poolStore.removeLiquidityRemovePart = value;
    const wrapper = mountForm();
    const percentage = wrapper.get('.s-input--remove-part');

    expect(percentage.classes()).toContain(charClass);
    expect((percentage.get('.s-input__input input').element as HTMLInputElement).value).toBe(value);
    expect(percentage.get('.s-input__right .percent').text()).toBe('%');
    expect((percentage.get('input[type="range"]').element as HTMLInputElement).value).toBe(sliderValue);
    expect(percentage.find('.el-button--max').exists()).toBe(value !== '100');
    expect(percentage.get('.s-input__bottom > .remove-part-bottom .s-slider').exists()).toBe(true);
  });

  it('updates the percentage through the real numeric input and clamps it to 100', async () => {
    const wrapper = mountForm();
    const input = wrapper.get('.s-input--remove-part .el-input__inner');

    await input.setValue('25');
    await flushPromises();

    expect(poolStore.setRemoveLiquidityPart).toHaveBeenLastCalledWith('25');
    expect(wrapper.get('.s-input--remove-part').classes()).toContain('two-char');
    expect((wrapper.get('input[type="range"]').element as HTMLInputElement).value).toBe('25');

    await input.setValue('101');
    await flushPromises();

    expect(poolStore.setRemoveLiquidityPart).toHaveBeenLastCalledWith('100');
    expect((input.element as HTMLInputElement).value).toBe('100');
    expect(wrapper.get('.s-input--remove-part').classes()).toContain('three-char');
    expect(wrapper.find('.el-button--max').exists()).toBe(false);
  });

  it('sets 100 through Max and updates both percentage controls', async () => {
    const wrapper = mountForm();

    await wrapper.get('.el-button--max').trigger('click');
    await flushPromises();

    expect(poolStore.setRemoveLiquidityPart).toHaveBeenCalledExactlyOnceWith('100');
    expect((wrapper.get('.s-input--remove-part .el-input__inner').element as HTMLInputElement).value).toBe('100');
    expect((wrapper.get('input[type="range"]').element as HTMLInputElement).value).toBe('100');
  });

  it('forwards native slider changes to the percentage input', async () => {
    const wrapper = mountForm();

    await wrapper.get('input[type="range"]').setValue('75');
    await flushPromises();

    expect(poolStore.setRemoveLiquidityPart).toHaveBeenCalledExactlyOnceWith('75');
    expect((wrapper.get('.s-input--remove-part .el-input__inner').element as HTMLInputElement).value).toBe('75');
  });

  it.each([0, 1])('preserves exact token %i input after blur and pool updates', async (index) => {
    const wrapper = mountForm();
    const input = wrapper.findAllComponents({ name: 'TokenInput' })[index];
    const setter =
      index === 0 ? poolStore.setRemoveLiquidityFirstTokenAmount : poolStore.setRemoveLiquiditySecondTokenAmount;
    input.vm.$emit('update:modelValue', '99.999999999999999999');
    await flushPromises();
    poolStore.removeLiquidityRemovePart = '100';
    input.vm.$emit('blur');
    setter.mockClear();
    poolStore.removeLiquidityLiquidity = { balance: '200' };
    await flushPromises();
    expect(setter).toHaveBeenCalledExactlyOnceWith('99.999999999999999999');
    expect(poolStore.setRemoveLiquidityPart).not.toHaveBeenCalled();
    await wrapper.get('input[type="range"]').setValue('50');
    await flushPromises();
    setter.mockClear();
    poolStore.removeLiquidityLiquidity = { balance: '210' };
    await flushPromises();
    expect(poolStore.setRemoveLiquidityPart).toHaveBeenLastCalledWith('50');
    expect(setter).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('clamps focused amounts exactly when available liquidity decreases by one base unit', async () => {
    poolStore.removeLiquidityFocusedField = 'firstTokenAmount';
    poolStore.removeLiquidityFirstTokenAmount = '100';
    const wrapper = mountForm();
    poolStore.removeLiquidityFirstTokenBalance = FPNumber.fromNatural('99.999999999999999999');
    poolStore.removeLiquidityLiquidity = { balance: '100' };
    await flushPromises();
    expect(poolStore.setRemoveLiquidityFirstTokenAmount).toHaveBeenLastCalledWith('99.999999999999999999');
    wrapper.unmount();
  });

  it.each(['wallet', 'output', 'amount'])('invalidates a pending confirmation when the %s changes', async (change) => {
    wallet.isConfirmTxDialogDisabled = false;
    const wrapper = mountForm();
    await wrapper.get('.action-button').trigger('click');
    await flushPromises();
    const dialog = wrapper.getComponent({ name: 'Confirm' });
    expect(dialog.props('visible')).toBe(true);
    if (change === 'wallet') wallet.address = 'wallet-b';
    if (change === 'amount') poolStore.removeLiquidityFirstTokenAmount = '10';
    if (change === 'output') poolStore.removeLiquidityOutputs = [FPNumber.ONE, FPNumber.TWO];
    await flushPromises();
    expect(dialog.props('visible')).toBe(false);
    dialog.vm.$emit('confirm');
    await flushPromises();
    expect(poolStore.submitRemoveLiquidity).not.toHaveBeenCalled();
  });

  it('blocks duplicate starts and a changed wallet during the signer prompt', async () => {
    const gate = Promise.withResolvers<void>();
    beforeSign.mockReturnValueOnce(gate.promise);
    const wrapper = mountForm();
    await wrapper.get('.action-button').trigger('click');
    await wrapper.get('.action-button').trigger('click');
    expect(beforeSign).toHaveBeenCalledTimes(1);
    wallet.address = 'wallet-b';
    wallet.address = 'wallet-a';
    gate.resolve();
    await flushPromises();
    expect(poolStore.submitRemoveLiquidity).not.toHaveBeenCalled();
    expect(wrapper.emitted('back')).toBeUndefined();
  });

  it('allows the reviewed removal only once and blocks zero-output withdrawals', async () => {
    const wrapper = mountForm();
    await wrapper.get('.action-button').trigger('click');
    await flushPromises();
    expect(poolStore.submitRemoveLiquidity).toHaveBeenCalledTimes(1);
    poolStore.removeLiquidityOutputs = [FPNumber.ZERO, FPNumber.ONE];
    await wrapper.get('.action-button').trigger('click');
    await flushPromises();
    expect(poolStore.submitRemoveLiquidity).toHaveBeenCalledTimes(1);
  });

  it('disables both percentage controls when all liquidity is locked', () => {
    poolStore.removeLiquidityLiquidityBalance = FPNumber.ZERO;
    const wrapper = mountForm();

    expect((wrapper.get('.s-input--remove-part .el-input__inner').element as HTMLInputElement).disabled).toBe(true);
    expect((wrapper.get('input[type="range"]').element as HTMLInputElement).disabled).toBe(true);
    expect(wrapper.find('.el-button--max').exists()).toBe(false);
  });
});
