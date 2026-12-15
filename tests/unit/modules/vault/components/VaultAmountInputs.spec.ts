import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber } from '@/lib/substrate/sdk';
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
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ networkFees: {}, fiatPriceObject: {} }) }));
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

const balance = { transferable: FPNumber.fromNatural(100).toCodecString() };
const lockedAsset = { address: 'collateral', symbol: 'COLL', decimals: 18, balance };
const debtAsset = { address: 'debt', symbol: 'DEBT', decimals: 18, balance };
const vault = { debt: FPNumber.fromNatural(5), lockedAmount: FPNumber.fromNatural(20) };
const collateral = {
  debtSupply: vault.debt,
  riskParams: { hardCap: FPNumber.fromNatural(100), minDeposit: FPNumber.ONE, liquidationRatioReversed: 50 },
};
const available = FPNumber.fromNatural(5);

describe('vault amount entry', () => {
  beforeEach(() => {
    submit.mockClear();
  });

  it.each([
    { action: 'create', dialog: CreateVaultDialog, props: {} },
    { action: 'deposit', dialog: AddCollateralDialog, props: { vault, collateral, lockedAsset, debtAsset } },
    { action: 'borrow', dialog: BorrowMoreDialog, props: { vault, collateral, debtAsset, available } },
    { action: 'repay', dialog: RepayDebtDialog, props: { vault, debtAsset } },
  ])('blocks negative $action amounts typed into the actual token input', async ({ dialog, props, action }) => {
    const wrapper = mount(dialog, {
      props: { ...props, visible: true },
      shallow: true,
      global: {
        stubs: {
          DialogBase: { template: '<div><slot /></div>' },
          TokenInput: false,
          's-float-input': SFloatInput,
          's-button': { template: '<button><slot /></button>' },
          's-slider': true,
          's-icon': true,
        },
      },
    });
    await flushPromises();
    const inputs = wrapper.findAll('input');
    if (action === 'create') await inputs[0].setValue('20');
    const amount = inputs.at(-1)!;
    const button = wrapper.get('button.action-button');
    await amount.setValue('-1');
    await button.trigger('click');
    expect(submit).not.toHaveBeenCalled();
    expect(button.attributes('disabled')).toBeDefined();

    await amount.setValue('1');
    await button.trigger('click');
    expect(submit).toHaveBeenCalledOnce();
    wrapper.unmount();
  });
});
