import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, shallowReactive } from 'vue';

import { FPNumber, Operation } from '@/lib/substrate/sdk';
import CreateVaultDialog from '@/modules/vault/components/CreateVaultDialog.vue';

const createVault = vi.hoisted(() => vi.fn());
const showAppAlert = vi.fn();
const withNotifications = vi.fn(async (submit: () => Promise<void>) => {
  await submit();
  return { submitted: true };
});

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();
  return {
    ...wallet,
    api: { ...wallet.api, kensetsu: { ...wallet.api.kensetsu, createVault } },
  };
});
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ loading: ref(false), withNotifications }),
}));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppAlert }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ slippageTolerance: '0.03' }) }));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({ networkFees, isLoggedIn: true, shouldBalanceBeHidden: false, fiatPriceObject: {} }),
}));
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => ({ xor }) }));
vi.mock('@/stores/vault', () => ({
  useVaultStore: () => ({
    collateralToken,
    debtToken,
    collaterals: { 'COLL-DEBT': collateral },
    averageCollateralPrice: FPNumber.ONE,
    getBorrowTax: () => 0.05,
    setCollateralTokenAddress: vi.fn(),
  }),
}));

const networkFees = { [Operation.CreateVault]: '0' };
const xor = { symbol: 'XOR', balance: { transferable: '0' } };
const balance = { transferable: FPNumber.fromNatural('1000').toCodecString() };
const collateralToken = { address: 'COLL', symbol: 'COLL', decimals: 18, balance };
const debtToken = { address: 'DEBT', symbol: 'DEBT', decimals: 18, balance };
const collateral = shallowReactive({
  lockedAssetId: collateralToken.address,
  debtAssetId: debtToken.address,
  riskParams: {
    minDeposit: FPNumber.fromNatural('5'),
    stabilityFeeAnnual: FPNumber.fromNatural('0.12'),
    liquidationRatioReversed: 150,
    hardCap: FPNumber.fromNatural('10000'),
  },
  debtSupply: FPNumber.ZERO,
});

/** Wait for the dialog's opening reset before entering the two amounts. */
async function mountDialog(deposit = '20', borrow = '5') {
  const wrapper = mount(CreateVaultDialog, { props: { visible: true }, shallow: true });
  await flushPromises();
  wrapper.vm.collateralValue = deposit;
  wrapper.vm.borrowValue = borrow;
  return wrapper;
}

describe('CreateVaultDialog.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    networkFees[Operation.CreateVault] = FPNumber.fromNatural('0.01').toCodecString();
    xor.balance.transferable = FPNumber.fromNatural('100').toCodecString();
    collateral.debtSupply = FPNumber.ZERO;
  });

  it('prevents creation when XOR balance is insufficient for the network fee', async () => {
    networkFees[Operation.CreateVault] = FPNumber.fromNatural('200').toCodecString();
    xor.balance.transferable = FPNumber.ONE.toCodecString();

    const { vm } = await mountDialog('10', '5');
    expect(vm.disabled).toBe(true);
    expect(vm.errorMessage).toBe('insufficientBalanceText');
    await vm.handleCreate();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('insufficientBalanceText', 'errorText');
    expect(createVault).not.toHaveBeenCalled();
  });

  it('shows a validation alert when collateral is below the minimum deposit', async () => {
    const { vm } = await mountDialog('1', '0.5');
    expect(vm.disabled).toBe(true);
    await vm.handleCreate();

    expect(showAppAlert).toHaveBeenCalledExactlyOnceWith('kensetsu.error.insufficientCollateral', 'errorText');
    expect(createVault).not.toHaveBeenCalled();
  });

  it('submits a valid vault and closes the dialog', async () => {
    const wrapper = await mountDialog();
    expect(wrapper.vm.disabled).toBe(false);
    await wrapper.vm.handleCreate();

    expect(withNotifications).toHaveBeenCalledOnce();
    expect(createVault).toHaveBeenCalledExactlyOnceWith(collateralToken, debtToken, '20', '5', '0.03');
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
  });

  it('rechecks the exact available debt when another borrower uses the remaining capacity', async () => {
    const { vm } = await mountDialog('20', '4.750000000000000001');
    expect(vm.disabled).toBe(false);

    collateral.debtSupply = FPNumber.fromNatural('9995');
    await vm.handleCreate();
    expect(createVault).not.toHaveBeenCalled();
    expect(vm.errorMessage).toBe('kensetsu.error.borrowMoreThanAvailable');

    vm.borrowValue = '4.75';
    expect(vm.disabled).toBe(false);
    await vm.handleCreate();
    expect(createVault).toHaveBeenCalledOnce();
  });

  it('keeps the dialog open when submission is rejected', async () => {
    withNotifications.mockImplementationOnce(async (submit) => {
      await submit();
      return { submitted: false };
    });
    const wrapper = await mountDialog();
    expect(wrapper.vm.disabled).toBe(false);
    await wrapper.vm.handleCreate();

    expect(createVault).toHaveBeenCalledOnce();
    expect(wrapper.vm.isVisible).toBe(true);
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });
});
