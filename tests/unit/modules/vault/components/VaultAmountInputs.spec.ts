import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import TokenInput from '@/components/shared/Input/TokenInput.vue';
import NetworkFeeLine from '@/components/shared/NetworkFeeLine.vue';
import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import AddCollateralDialog from '@/modules/vault/components/AddCollateralDialog.vue';
import BorrowMoreDialog from '@/modules/vault/components/BorrowMoreDialog.vue';
import CreateVaultDialog from '@/modules/vault/components/CreateVaultDialog.vue';
import RepayDebtDialog from '@/modules/vault/components/RepayDebtDialog.vue';

const submit = vi.hoisted(() => vi.fn(async () => ({ submitted: false })));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock();
});
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: ref(false), withNotifications: submit }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppAlert: vi.fn() }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ networkFees, fiatPriceObject: {} }) }));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor: lockedAsset }) }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ slippageTolerance: '0.5' }) }));
vi.mock('@/stores/vault', () => ({
  useVaultStore: () => ({
    collaterals: { 'collateral-debt': collateral },
    averageCollateralPrice: FPNumber.ONE,
    collateralToken: lockedAsset,
    debtToken: debtAsset,
    getBorrowTax: () => 0,
  }),
}));

const networkFees = reactive<Record<string, string>>({});
const balance = { transferable: FPNumber.fromNatural(100).toCodecString() };
const lockedAsset = { address: 'collateral', symbol: 'COLL', decimals: 18, balance };
const debtAsset = { address: 'debt', symbol: 'DEBT', decimals: 18, balance };
const vault = { debt: FPNumber.fromNatural(5), lockedAmount: FPNumber.fromNatural(20) };
const collateral = {
  debtSupply: vault.debt,
  riskParams: { hardCap: FPNumber.fromNatural(100), minDeposit: FPNumber.ONE, liquidationRatioReversed: 50 },
};
const available = FPNumber.fromNatural(5);
const stubs = {
  DialogBase: { template: '<div><slot /></div>' },
  TokenInput: false,
  's-float-input': SFloatInput,
  's-button': { template: '<button><slot /></button>' },
  's-slider': true,
  's-icon': true,
};

beforeEach(() => {
  submit.mockClear();
  for (const operation of Object.keys(networkFees)) delete networkFees[operation];
});

it('reserves the exact fee only for XOR collateral and never offers a negative maximum', async () => {
  networkFees[Operation.DepositCollateral] = '1250000000000000000';
  const wrapper = mount(AddCollateralDialog, {
    props: { visible: true, vault, collateral, lockedAsset, debtAsset },
    shallow: true,
    global: { stubs },
  });
  await flushPromises();
  const input = wrapper.getComponent(TokenInput);
  input.vm.$emit('max');
  await nextTick();
  expect(input.props('modelValue')).toBe('100');

  await wrapper.setProps({ lockedAsset: { ...XOR, balance } });
  input.vm.$emit('max');
  await nextTick();
  expect(input.props('modelValue')).toBe('98.75');

  networkFees[Operation.DepositCollateral] = '100000000000000000001';
  input.vm.$emit('max');
  await nextTick();
  expect(input.props('modelValue')).toBe('0');
  wrapper.unmount();
});

describe.each([
  { operation: Operation.CreateVault, dialog: CreateVaultDialog, props: {} },
  {
    operation: Operation.DepositCollateral,
    dialog: AddCollateralDialog,
    props: { vault, collateral, lockedAsset, debtAsset },
  },
  {
    operation: Operation.BorrowVaultDebt,
    dialog: BorrowMoreDialog,
    props: { vault, collateral, debtAsset, available },
  },
  { operation: Operation.RepayVaultDebt, dialog: RepayDebtDialog, props: { vault, debtAsset } },
])('$operation amount entry', ({ operation, dialog, props }) => {
  /** Enter a valid collateral amount when creating a vault, leaving its debt input for each scenario. */
  async function mountDialog() {
    const wrapper = mount(dialog, {
      props: { ...props, visible: true },
      shallow: true,
      global: { stubs },
    });
    await flushPromises();
    const inputs = wrapper.findAll('input');
    if (operation === Operation.CreateVault) await inputs[0].setValue('20');
    return { wrapper, amount: inputs.at(-1)!, button: wrapper.get('button.action-button') };
  }

  it('blocks negative amounts typed into the actual token input', async () => {
    const { wrapper, amount, button } = await mountDialog();
    await amount.setValue('-1');
    await button.trigger('click');
    expect(submit).not.toHaveBeenCalled();
    expect(button.attributes('disabled')).toBeDefined();

    await amount.setValue('1');
    await button.trigger('click');
    expect(submit).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('uses the displayed operation fee to check the exact transferable XOR balance', async () => {
    const { wrapper, amount, button } = await mountDialog();
    const line = wrapper.getComponent(NetworkFeeLine);
    expect(line.props('fee')).toBe('0');
    await amount.setValue('1');

    const overBalance = '100000000000000000001';
    networkFees[operation] = overBalance;
    await nextTick();
    expect(line.props('fee')).toBe(overBalance);
    expect(button.attributes('disabled')).toBeDefined();
    await button.trigger('click');
    expect(submit).not.toHaveBeenCalled();

    networkFees[operation] = balance.transferable;
    await nextTick();
    expect(line.props('fee')).toBe(balance.transferable);
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    expect(submit).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
});
