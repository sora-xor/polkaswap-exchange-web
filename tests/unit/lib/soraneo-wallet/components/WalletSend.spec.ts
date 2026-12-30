import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { SoraPrefix } from '@/lib/substrate/sdk/apiAccount';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, reactive, ref, type Ref } from 'vue';
import type { AccountAsset, UnlockPeriodDays } from '@/lib/substrate/sdk/assets/types';

import { mountSetup } from '@stubs/mountSetup';
import { api } from '@/lib/soraneo-wallet/src/api';
import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';

vi.unmock('@polkadot/util-crypto');
vi.unmock('@/lib/substrate/sdk/assets/consts');

const isXorSufficientForNextTx = vi.hoisted(() => vi.fn(() => false));
const navigate = vi.hoisted(() => vi.fn());
const withNotifications = vi.hoisted(() => vi.fn((handler: () => Promise<unknown>) => handler()));
const currentRouteParams = ref<Record<string, unknown>>({});
const session = reactive({ blockNumber: 120, source: 'wallet-a', network: 'main' });
const recipientAddress = encodeAddress(new Uint8Array(32).fill(2), SoraPrefix);
const networkFees = ref({ Transfer: '0' });
const senderKey = new Uint8Array(32).fill(1);
const sender = ref({ address: encodeAddress(senderKey, SoraPrefix) });
const walletStoreMock = vi.hoisted(() => ({
  accountAssets: [] as Array<Record<string, unknown>>,
  isConfirmTxDialogDisabled: false,
  transfer: vi.fn(),
  vestedTransfer: vi.fn(),
  getVestedTransferFee: vi.fn(),
}));

vi.mock('@/platform/wallet/navigation', () => ({
  getWalletPreviousRoute: () => 'Wallet',
  getWalletPreviousParams: () => ({}),
  getWalletCurrentParams: () => currentRouteParams.value,
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    ...walletStoreMock,
    get blockNumber() {
      return session.blockNumber;
    },
    get soraNetwork() {
      return session.network;
    },
    get accountSource() {
      return session.source;
    },
    navigate,
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useTransaction', () => ({
  useTransaction: () => ({
    t: (key: string) => key,
    account: sender,
    loading: ref(false),
    dayjsLocale: ref('en'),
    formatDate: vi.fn(() => ''),
    getFPNumber: vi.fn((value: string | number, decimals?: number) => new FPNumber(value, decimals)),
    getFPNumberFromCodec: vi.fn((value: string, decimals?: number) => FPNumber.fromCodecValue(value, decimals)),
    getStringFromCodec: vi.fn((value: string) => FPNumber.fromCodecValue(value).toString()),
    formatCodecNumber: vi.fn((value: string) => FPNumber.fromCodecValue(value).toLocaleString()),
    formatStringValue: vi.fn((value: string) => value),
    MaxInputNumber: '1000000',
    shouldBalanceBeHidden: ref(false),
    withNotifications,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    getFiatBalance: vi.fn(),
    getFiatAmountByString: vi.fn(),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useCopyAddress', () => ({
  useCopyAddress: () => ({
    handleCopyAddress: vi.fn(),
    copyTooltip: vi.fn((value: string) => value),
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/composables/useNetworkFeeWarning', () => ({
  useNetworkFeeWarning: () => ({
    allowFeePopup: ref(true),
    networkFees,
    isXorSufficientForNextTx,
  }),
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    api: { isReady: Promise.resolve() },
    validateAddress: vi.fn(() => true),
    formatAddress: (address: string) => encodeAddress(decodeAddress(address), SoraPrefix),
    hasEnoughXor: vi.fn(() => true),
    assets: {
      getAssetBalanceObservable: vi.fn(() => ({ subscribe: vi.fn() })),
    },
  },
}));

import WalletSend from '@/lib/soraneo-wallet/src/components/WalletSend.vue';
import walletSendSource from '@/lib/soraneo-wallet/src/components/WalletSend.vue?raw';
import { RouteNames } from '@/lib/soraneo-wallet/src/consts';

const createAsset = (address: string, symbol: string, transferable = '1000000000000000000') => ({
  address,
  symbol,
  name: symbol,
  decimals: 18,
  balance: { transferable },
});

const SCardStub = defineComponent({
  name: 'SCardStub',
  template: '<section class="s-card-stub"><header><slot name="header" /></header><main><slot /></main></section>',
});

const SButtonStub = defineComponent({
  name: 'SButtonStub',
  template: '<button type="button" @click="$emit(\'click\', $event)"><slot /></button>',
});

const AddressBookInputStub = defineComponent({
  name: 'AddressBookInput',
  props: {
    modelValue: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'update:name'],
  template:
    '<input class="address-book-input-stub" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
});

type SendState = {
  [
    K in
      | 'address'
      | 'amount'
      | 'vestingPercentage'
      | 'formattedFee'
      | 'formattedBalance'
      | 'formattedAmount'
      | 'sendButtonDisabledText'
  ]: Ref<string>;
} & {
  [
    K in
      | 'sendButtonDisabled'
      | 'isMaxButtonAvailable'
      | 'withVesting'
      | 'vestingFeeFailed'
      | 'loading'
      | 'isAccountAddress'
      | 'showAdditionalInfo'
      | 'feeAvailable'
  ]: Ref<boolean>;
} & {
  step: Ref<number>;
  vestingStart: Ref<number>;
  selectedVestingPeriod: Ref<UnlockPeriodDays>;
  vestingPeriodOptions: Ref<{ label: string; value: UnlockPeriodDays }[]>;
  fee: Ref<FPNumber>;
  asset: Ref<AccountAsset>;
  fetchNetworkFee: () => Promise<boolean>;
  handleAmountInput: () => void;
  handleSend: () => Promise<void>;
  handleConfirm: () => Promise<void>;
  handleBack: () => void;
  handleMaxClick: () => Promise<void>;
  confirmNextTxFailure: () => void;
};

/** Preserve raw setup refs when testing lifecycle and signer callbacks outside the template. */
const mountSend = () => mountSetup(WalletSend as unknown as { setup: () => SendState }, {});

describe('Wallet WalletSend', () => {
  beforeEach(() => {
    Object.assign(session, { blockNumber: 120, source: 'wallet-a', network: 'main' });
    const xorAsset = createAsset(XOR.address, 'XOR');

    currentRouteParams.value = { asset: xorAsset };
    sender.value.address = encodeAddress(senderKey, SoraPrefix);
    walletStoreMock.accountAssets = [xorAsset];
    networkFees.value = { Transfer: '0' };
    walletStoreMock.isConfirmTxDialogDisabled = false;
    walletStoreMock.transfer.mockClear();
    walletStoreMock.vestedTransfer.mockClear();
    walletStoreMock.getVestedTransferFee.mockReset();
    withNotifications.mockClear();
    vi.mocked(api.assets.getAssetBalanceObservable).mockClear();
    isXorSufficientForNextTx.mockClear().mockReturnValue(false);
    navigate.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('routes through the fee warning step when the next transaction would fail the XOR fee check', async () => {
    const { state } = mountSend();

    state.address.value = encodeAddress(new Uint8Array(32).fill(2), SoraPrefix);
    state.amount.value = '1';
    await state.handleSend();

    expect(isXorSufficientForNextTx).toHaveBeenCalledWith(
      {
        type: Operation.Transfer,
        isXor: true,
        amount: expect.any(FPNumber),
      },
      FPNumber.ZERO
    );
    expect(state.showAdditionalInfo.value).toBe(false);
    expect(state.step.value).toBe(2);
  });

  it.each([
    [SoraPrefix, SoraPrefix],
    [SoraPrefix, 42],
    [42, SoraPrefix],
  ])('blocks a self-transfer from SS58 prefix %i to %i before review or submission', async (from, to) => {
    sender.value.address = encodeAddress(senderKey, from);
    const { state } = mountSend();
    state.address.value = encodeAddress(senderKey, to);
    state.amount.value = '0.5';

    expect(state.isAccountAddress.value).toBe(true);
    expect(state.sendButtonDisabled.value).toBe(true);
    await state.handleSend();
    expect(state.step.value).toBe(1);
    await state.handleConfirm();
    expect(walletStoreMock.transfer).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('accepts a different recipient across prefixes and rechecks the account at confirmation', async () => {
    vi.useFakeTimers();
    const asset = createAsset('0xdai', 'DAI');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    const { state } = mountSend();
    const recipientKey = new Uint8Array(32).fill(2);
    state.address.value = encodeAddress(recipientKey, 42);
    state.amount.value = '0.5';
    expect(state.sendButtonDisabled.value).toBe(false);

    walletStoreMock.getVestedTransferFee.mockResolvedValueOnce(new FPNumber('0.3'));
    state.withVesting.value = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(state.sendButtonDisabled.value).toBe(false);
    state.step.value = 3;
    sender.value.address = encodeAddress(recipientKey, SoraPrefix);
    expect(state.sendButtonDisabled.value).toBe(true);
    await state.handleConfirm();
    expect(walletStoreMock.vestedTransfer).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(['1.0000001', '1e-2', '1,0', '0.0000001', '+1', ' 1'])(
    'rejects unrepresentable route amount %s without silently normalizing it',
    async (amount) => {
      const asset = { ...createAsset('usd', 'USD', '2000000'), decimals: 6 };
      walletStoreMock.accountAssets = [asset];
      currentRouteParams.value = { asset, amount, address: recipientAddress };
      const { state } = mountSend();
      expect(state.sendButtonDisabled.value).toBe(true);
      await state.handleSend();
      expect(state.step.value).toBe(1);
    }
  );

  it.each(['', '-1', '0.1', '1e4', '340282366920938463463374607431768211456'])(
    'withholds ordinary transfers for invalid network fee %s',
    async (invalid) => {
      networkFees.value.Transfer = invalid;
      const { state } = mountSend();
      state.address.value = recipientAddress;
      state.amount.value = '0.5';
      expect(state.feeAvailable.value).toBe(false);
      expect(state.sendButtonDisabled.value).toBe(true);
      await state.handleSend();
      expect(state.step.value).toBe(1);
      networkFees.value.Transfer = '0';
      expect(state.sendButtonDisabled.value).toBe(false);
    }
  );

  it('keeps single base units visible in the balance, review and next-transaction warning', () => {
    const asset = createAsset(XOR.address, 'XOR', '3');
    walletStoreMock.accountAssets = [asset];
    currentRouteParams.value = { asset };
    networkFees.value.Transfer = '1';
    const { state } = mountSend();
    state.amount.value = '0.000000000000000001';
    expect(state.formattedBalance.value).toBe('0.000000000000000003');
    expect(state.formattedAmount.value).toBe('0.000000000000000001');
    expect(state.formattedFee.value).toBe('0.000000000000000001');
  });

  it.each(['account', 'source', 'network', 'fee', 'recipient', 'back', 'token'])(
    'withdraws an already-open confirmation after a change of %s',
    async (change) => {
      isXorSufficientForNextTx.mockReturnValue(true);
      const { state } = mountSend();
      state.address.value = recipientAddress;
      state.amount.value = '0.25';
      await state.handleSend();
      expect(state.step.value).toBe(3);
      if (change === 'account') sender.value.address = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
      if (change === 'source') session.source = 'wallet-b';
      if (change === 'network') session.network = 'test';
      if (change === 'fee') networkFees.value.Transfer = '10';
      if (change === 'recipient') state.address.value = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
      if (change === 'back') state.handleBack();
      if (change === 'token') currentRouteParams.value = { asset: createAsset('new', 'OTHER') };
      expect(state.step.value).toBe(1);
      await state.handleConfirm();
      expect(walletStoreMock.transfer).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    }
  );

  it('drops a pending confirmation after changing accounts and back while the signer is preparing', async () => {
    walletStoreMock.isConfirmTxDialogDisabled = true;
    isXorSufficientForNextTx.mockReturnValue(true);
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.5';
    withNotifications.mockImplementationOnce(async (submit) => {
      const initial = sender.value.address;
      sender.value.address = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
      sender.value.address = initial;
      await expect(submit()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    });
    await state.handleSend();
    expect(withNotifications).toHaveBeenCalledOnce();
    expect(walletStoreMock.transfer).not.toHaveBeenCalled();
  });

  it('keeps a cancelled review available, then accepts exactly one retry', async () => {
    isXorSufficientForNextTx.mockReturnValue(true);
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.5';
    await state.handleSend();
    withNotifications.mockResolvedValueOnce({ submitted: false });
    await state.handleConfirm();
    expect(state.step.value).toBe(3);
    expect(navigate).not.toHaveBeenCalled();
    await Promise.all([state.handleConfirm(), state.handleConfirm()]);
    expect(walletStoreMock.transfer).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledOnce();
  });

  it('does not carry fee acknowledgement to an edited transfer', async () => {
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.5';
    await state.handleSend();
    expect(state.step.value).toBe(2);
    state.amount.value = '0.3';
    state.confirmNextTxFailure();
    expect(state.step.value).toBe(1);
    expect(state.showAdditionalInfo.value).toBe(true);
  });

  it('waits for an untracked balance and rejects the previous wallet callback after a switch', async () => {
    const asset = createAsset('usd', 'USD');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [];
    const updates: ((b: { transferable: string }) => void)[] = [];
    const unsubscribe = vi.fn();
    vi.mocked(api.assets.getAssetBalanceObservable).mockImplementation(
      () =>
        ({
          subscribe: ({ next }: { next: (b: { transferable: string }) => void }) => {
            updates.push(next);
            return { unsubscribe };
          },
        }) as never
    );
    const { state } = mountSend();
    await flushPromises();
    state.address.value = recipientAddress;
    state.amount.value = '0.1';
    expect(state.sendButtonDisabled.value).toBe(true);
    updates[0]({ transferable: '500000000000000000' });
    expect(state.sendButtonDisabled.value).toBe(false);
    sender.value.address = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(state.sendButtonDisabled.value).toBe(true);
    await flushPromises();
    updates[1]({ transferable: '1' });
    updates[0]({ transferable: '500000000000000000' });
    expect(state.sendButtonDisabled.value).toBe(true);
  });

  it('quotes and submits the same vested start block and recipient despite a later block', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 1, 12));
    const asset = createAsset('usd', 'USD');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    walletStoreMock.isConfirmTxDialogDisabled = true;
    isXorSufficientForNextTx.mockReturnValue(true);
    walletStoreMock.getVestedTransferFee.mockResolvedValue(new FPNumber('0.2'));
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.1';
    state.withVesting.value = true;
    state.vestingStart.value = new Date(2026, 4, 3).getTime();
    await vi.advanceTimersByTimeAsync(500);
    const quote = { to: recipientAddress, startBlock: 28920, amount: '0.1' };
    expect(walletStoreMock.getVestedTransferFee).toHaveBeenCalledWith(expect.objectContaining(quote));
    networkFees.value.Transfer = '100000000000000001';
    expect(state.formattedFee.value).toBe('0.100000000000000001');
    session.blockNumber++;
    await state.handleSend();
    expect(walletStoreMock.vestedTransfer).toHaveBeenCalledWith(expect.objectContaining(quote));
  });

  it('withdraws vesting estimates after an invalid or changed date, recipient or block status', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 1, 12));
    const asset = createAsset('usd', 'USD');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    walletStoreMock.getVestedTransferFee.mockResolvedValue(new FPNumber('0.2'));
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.1';
    state.withVesting.value = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(state.sendButtonDisabled.value).toBe(false);
    state.vestingStart.value = new Date(2026, 4, 5).getTime();
    expect(state.feeAvailable.value).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    state.address.value = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
    expect(state.feeAvailable.value).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(state.feeAvailable.value).toBe(true);
    session.blockNumber = 0;
    expect(state.feeAvailable.value).toBe(false);
    session.blockNumber = 120;
    for (const date of [NaN, 0, new Date(2026, 3, 30).getTime(), new Date(3000, 1, 1).getTime()]) {
      state.vestingStart.value = date;
      await vi.advanceTimersByTimeAsync(500);
      expect(state.sendButtonDisabled.value).toBe(true);
      expect(state.feeAvailable.value).toBe(false);
    }
  });

  it('routes back through the wallet store navigation boundary from the first step', () => {
    const { state } = mountSend();

    state.handleBack();

    expect(navigate).toHaveBeenCalledWith({ name: RouteNames.Wallet, params: {} });
  });

  it('does not open a late balance subscription after leaving the send screen', async () => {
    walletStoreMock.accountAssets = [];
    const { unmount } = mountSend();
    unmount();
    await flushPromises();
    expect(api.assets.getAssetBalanceObservable).not.toHaveBeenCalled();
  });

  it.each(['recipient', 'amount', 'account', 'asset', 'fee', 'balance', 'unmount'])(
    'cancels when the transfer changes during wallet preparation (%s)',
    async (change) => {
      const asset = reactive(createAsset(XOR.address, 'XOR'));
      currentRouteParams.value = { asset };
      walletStoreMock.accountAssets = [asset];
      walletStoreMock.isConfirmTxDialogDisabled = true;
      isXorSufficientForNextTx.mockReturnValue(true);
      networkFees.value.Transfer = '100000000000000000';
      const { state, unmount } = mountSend();
      state.address.value = encodeAddress(new Uint8Array(32).fill(2), SoraPrefix);
      await state.handleMaxClick();
      expect(state.amount.value).toBe('0.899999');

      withNotifications.mockImplementationOnce(async (submit) => {
        const anotherAddress = encodeAddress(new Uint8Array(32).fill(3), SoraPrefix);
        if (change === 'recipient') state.address.value = anotherAddress;
        if (change === 'account') sender.value.address = anotherAddress;
        if (change === 'amount') asset.balance.transferable = '3000000000000000000';
        if (change === 'asset') asset.address = '0xdai';
        if (change === 'fee') networkFees.value.Transfer = '200000000000000000';
        if (change === 'balance') {
          state.step.value = 3;
          asset.balance.transferable = '100000000000000000';
        }
        if (change === 'unmount') unmount();
        await expect(submit()).rejects.toMatchObject(
          change === 'balance'
            ? { key: 'insufficientBalanceText', payload: { tokenSymbol: 'XOR' } }
            : { key: 'ux.swap.status.reviewChanged' }
        );
      });

      await state.handleSend();
      expect(withNotifications).toHaveBeenCalledOnce();
      expect(walletStoreMock.transfer).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    }
  );

  it('shows MAX for a funded non-XOR send asset and applies the full transferable balance', async () => {
    const daiAsset = createAsset('0xdai', 'DAI', '5000000000000000000');
    currentRouteParams.value = { asset: daiAsset };
    walletStoreMock.accountAssets = [daiAsset];

    const { state } = mountSend();

    expect(state.isMaxButtonAvailable.value).toBe(true);

    state.amount.value = '5';
    expect(state.isMaxButtonAvailable.value).toBe(true);

    await state.handleMaxClick();

    expect(state.amount.value).toBe('5');
  });

  it('does not treat a cn prefix alone as a valid recipient', async () => {
    const { state } = mountSend();
    state.address.value = 'cnRXua6zs8TaE87BQFL6uWVbT2g6GXsUjwk6PTvL6UHcHDCvo';
    state.amount.value = '0.5';
    expect(state.sendButtonDisabledText.value).toBe('walletSend.badAddress');
    await state.handleSend();
    expect(state.step.value).toBe(1);
  });

  it('keeps the signed fee allowance when the user types a manual XOR amount', () => {
    networkFees.value.Transfer = '100000000000000000';
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.899999000000000001';
    expect(state.sendButtonDisabled.value).toBe(true);
    state.amount.value = '0.899999';
    expect(state.sendButtonDisabled.value).toBe(false);
  });

  it('clears stale quote data if the wallet prompt crosses into a later vesting day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 1, 23, 59, 58));
    const asset = createAsset('usd', 'USD');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    walletStoreMock.getVestedTransferFee.mockResolvedValue(new FPNumber('0.2'));
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '0.1';
    state.withVesting.value = true;
    await vi.advanceTimersByTimeAsync(500);
    isXorSufficientForNextTx.mockReturnValue(true);
    await state.handleSend();
    expect(state.step.value).toBe(3);
    withNotifications.mockImplementationOnce(async (submit) => {
      vi.setSystemTime(new Date(2026, 4, 2));
      await expect(submit()).rejects.toMatchObject({ key: 'ux.swap.status.reviewChanged' });
    });
    await state.handleConfirm();
    expect(walletStoreMock.vestedTransfer).not.toHaveBeenCalled();
    expect(state.feeAvailable.value).toBe(false);
    expect(state.step.value).toBe(1);
  });

  it('rejects negative transfer amounts even when their magnitude is below the balance', () => {
    const { state } = mountSend();

    state.address.value = recipientAddress;
    state.amount.value = '-0.5';

    expect(state.sendButtonDisabled.value).toBe(true);
  });

  it('sends XOR MAX with enough remaining balance for the real sender nonce length fee', async () => {
    networkFees.value.Transfer = '100018412589707326';
    const actualFee = FPNumber.fromCodecValue('100018812589707326');
    walletStoreMock.transfer.mockImplementationOnce(async ({ amount }: { amount: string }) => {
      if (FPNumber.gt(new FPNumber(amount).add(actualFee), FPNumber.ONE)) {
        throw new Error('Insufficient balance for the signed transfer');
      }
    });
    const { state } = mountSend();
    state.address.value = recipientAddress;
    isXorSufficientForNextTx.mockReturnValue(true);
    await state.handleMaxClick();
    expect(state.amount.value).toBe('0.899980587410292674');
    await state.handleSend();
    expect(state.step.value).toBe(3);
    await state.handleConfirm();

    expect(walletStoreMock.transfer).toHaveBeenCalledWith({
      to: state.address.value,
      asset: state.asset.value,
      amount: '0.899980587410292674',
    });
  });

  it('enables XOR MAX when a transfer fee arrives after mount', async () => {
    const { state } = mountSend();
    expect(state.isMaxButtonAvailable.value).toBe(false);

    networkFees.value.Transfer = '100000000000000000';

    expect(state.fee.value.toString()).toBe('0.1');
    expect(state.isMaxButtonAvailable.value).toBe(true);
    await state.handleMaxClick();
    expect(state.amount.value).toBe('0.899999');
  });

  it('updates a selected XOR MAX when the cached transfer fee changes', async () => {
    networkFees.value.Transfer = '100000000000000000';
    const { state } = mountSend();
    await state.handleMaxClick();

    networkFees.value = { Transfer: '200000000000000000' };

    expect(state.fee.value.toString()).toBe('0.2');
    expect(state.amount.value).toBe('0.799999');
  });

  it('follows transferable balance changes only while editing a selected MAX', async () => {
    networkFees.value.Transfer = '100000000000000000';
    const xorAsset = reactive(createAsset(XOR.address, 'XOR'));
    currentRouteParams.value = { asset: xorAsset };
    walletStoreMock.accountAssets = [xorAsset];
    const { state } = mountSend();
    await state.handleMaxClick();

    xorAsset.balance.transferable = '2000000000000000000';
    expect(state.amount.value).toBe('1.899999');

    state.step.value = 3;
    xorAsset.balance.transferable = '3000000000000000000';
    expect(state.amount.value).toBe('1.899999');
  });

  it('preserves manual edits after MAX when the cached transfer fee changes', async () => {
    networkFees.value.Transfer = '100000000000000000';
    const { state } = mountSend();
    await state.handleMaxClick();
    state.amount.value = '0.5';
    state.handleAmountInput();

    networkFees.value.Transfer = '200000000000000000';

    expect(state.fee.value.toString()).toBe('0.2');
    expect(state.amount.value).toBe('0.5');
  });

  it('preserves the reviewed MAX amount until returning to the edit step', async () => {
    networkFees.value.Transfer = '100000000000000000';
    const { state } = mountSend();
    await state.handleMaxClick();
    state.step.value = 3;

    networkFees.value.Transfer = '200000000000000000';

    expect(state.amount.value).toBe('0.899999');
    state.handleBack();
    expect(state.amount.value).toBe('0.799999');
  });

  it('does not overwrite a vested-transfer fee when the ordinary transfer fee changes', async () => {
    vi.useFakeTimers();
    const daiAsset = createAsset('0xdai', 'DAI');
    currentRouteParams.value = { asset: daiAsset };
    walletStoreMock.accountAssets = [daiAsset];
    walletStoreMock.getVestedTransferFee.mockResolvedValueOnce(new FPNumber('0.3'));
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '1';
    state.withVesting.value = true;
    await vi.advanceTimersByTimeAsync(500);

    networkFees.value.Transfer = '200000000000000000';

    expect(state.fee.value.toString()).toBe('0.3');
    state.withVesting.value = false;
    expect(state.fee.value.toString()).toBe('0.2');
  });

  it('discards a late vesting quote when switching back to an ordinary transfer', async () => {
    vi.useFakeTimers();
    const asset = createAsset('0xdai', 'DAI');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    const pending = Promise.withResolvers<FPNumber>();
    walletStoreMock.getVestedTransferFee.mockReturnValueOnce(pending.promise);
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '1';
    state.withVesting.value = true;
    const request = state.fetchNetworkFee();
    await vi.advanceTimersByTimeAsync(500);
    expect(walletStoreMock.getVestedTransferFee).toHaveBeenCalledOnce();

    state.withVesting.value = false;
    networkFees.value.Transfer = '200000000000000000';
    pending.resolve(new FPNumber('0.5'));
    await request;

    expect(state.fee.value.toString()).toBe('0.2');
    expect(state.loading.value).toBe(false);
  });

  it('requires a current vesting fee for MAX and period changes, including when confirmation is disabled', async () => {
    vi.useFakeTimers();
    const asset = createAsset('0xdai', 'DAI');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    walletStoreMock.isConfirmTxDialogDisabled = true;
    isXorSufficientForNextTx.mockReturnValue(true);
    const pending = Promise.withResolvers<FPNumber>();
    walletStoreMock.getVestedTransferFee
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(new FPNumber('0.4'));
    const { state } = mountSend();
    state.address.value = encodeAddress(new Uint8Array(32).fill(2), SoraPrefix);
    state.withVesting.value = true;
    await state.handleMaxClick();
    expect(state.sendButtonDisabled.value).toBe(true);
    await state.handleSend();
    expect(walletStoreMock.vestedTransfer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(walletStoreMock.getVestedTransferFee).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '1', unlockPeriodInDays: 1 })
    );

    state.selectedVestingPeriod.value = 7;
    await vi.advanceTimersByTimeAsync(500);
    expect(state.fee.value.toString()).toBe('0.4');
    pending.resolve(new FPNumber('0.3'));
    await vi.advanceTimersByTimeAsync(0);
    expect(state.fee.value.toString()).toBe('0.4');
    expect(state.sendButtonDisabled.value).toBe(false);
    await state.handleSend();
    expect(walletStoreMock.vestedTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '1', unlockPeriodInDays: 7 })
    );
  });

  it('preserves an explicit zero from a successful strict vested fee quote', async () => {
    vi.useFakeTimers();
    const asset = createAsset('usd', 'USD');
    currentRouteParams.value = { asset };
    walletStoreMock.accountAssets = [asset];
    walletStoreMock.getVestedTransferFee.mockResolvedValueOnce(FPNumber.ZERO);
    const { state } = mountSend();
    state.address.value = recipientAddress;
    state.amount.value = '1';
    state.withVesting.value = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(state.feeAvailable.value).toBe(true);
    expect(state.sendButtonDisabled.value).toBe(false);
  });

  it.each([null, new FPNumber('-1'), new FPNumber('NaN')])(
    'withdraws a previous estimate when a vesting fee is unavailable (%s)',
    async (invalidFee) => {
      vi.useFakeTimers();
      const asset = createAsset('0xdai', 'DAI');
      currentRouteParams.value = { asset };
      walletStoreMock.accountAssets = [asset];
      walletStoreMock.getVestedTransferFee.mockResolvedValueOnce(new FPNumber('0.3')).mockResolvedValueOnce(invalidFee);
      const { state } = mountSend();
      state.address.value = encodeAddress(new Uint8Array(32).fill(2), SoraPrefix);
      state.amount.value = '1';
      state.withVesting.value = true;
      await vi.advanceTimersByTimeAsync(500);
      expect(state.sendButtonDisabled.value).toBe(false);
      state.vestingPercentage.value = '30';
      await vi.advanceTimersByTimeAsync(500);
      expect(state.sendButtonDisabled.value).toBe(true);
      expect(state.loading.value).toBe(false);
      expect(state.vestingFeeFailed.value).toBe(true);
      await state.handleConfirm();
      expect(walletStoreMock.vestedTransfer).not.toHaveBeenCalled();

      walletStoreMock.getVestedTransferFee.mockResolvedValueOnce(new FPNumber('0.2'));
      await state.fetchNetworkFee();
      expect(state.vestingFeeFailed.value).toBe(false);
      expect(state.fee.value.toString()).toBe('0.2');
      expect(state.sendButtonDisabled.value).toBe(false);
    }
  );

  it.each(['-1', '101', '0.001', '100.000000000000001', 'NaN', 'Infinity'])(
    'blocks invalid vesting percentage %s instead of falling back to an immediate transfer',
    async (invalidPercentage) => {
      const daiAsset = createAsset('0xdai', 'DAI');
      currentRouteParams.value = { asset: daiAsset };
      walletStoreMock.accountAssets = [daiAsset];
      const { state } = mountSend();

      state.address.value = recipientAddress;
      state.amount.value = '1';
      state.withVesting.value = true;
      state.vestingPercentage.value = invalidPercentage;

      expect(state.sendButtonDisabled.value).toBe(true);
      expect(state.sendButtonDisabledText.value).toBe('walletSend.enterVestingPercentage');

      await state.handleConfirm();

      expect(walletStoreMock.vestedTransfer).not.toHaveBeenCalled();
      expect(walletStoreMock.transfer).not.toHaveBeenCalled();
    }
  );

  it('spaces the whole recipient card above the amount for both typed addresses and saved contacts', () => {
    expect(walletSendSource).toMatch(/> \.address-input\s*\{\s*margin-bottom: var\(--s-basic-spacing\);/);
  });

  it('keeps the amount input focused across successive model updates', async () => {
    const wrapper = mount(WalletSend as any, {
      attachTo: document.body,
      global: {
        components: {
          's-float-input': SFloatInput,
        },
        directives: {
          loading: () => undefined,
        },
        stubs: {
          's-card': SCardStub,
          's-button': SButtonStub,
          's-tooltip': { template: '<span><slot /></span>' },
          's-icon': true,
          's-select': true,
          's-date-picker': true,
          AddressBookInput: AddressBookInputStub,
          FormattedAmount: true,
          FormattedAmountWithFiatValue: true,
          TokenLogo: true,
          WalletFee: true,
        },
      },
    });
    const element: Element = wrapper.element;
    const amountInput = element.querySelector<HTMLInputElement>('.wallet-send-input input.el-input__inner');

    expect(amountInput).toBeTruthy();

    amountInput!.focus();
    expect(document.activeElement).toBe(amountInput);

    amountInput!.value = '1';
    amountInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(document.activeElement).toBe(amountInput);

    amountInput!.value = '12';
    amountInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await wrapper.vm.$nextTick();

    expect(document.activeElement).toBe(amountInput);

    await new Promise((resolve) => setTimeout(resolve, 150));
    await wrapper.vm.$nextTick();

    expect(document.activeElement).toBe(amountInput);

    wrapper.unmount();
  });

  it('can render all vesting period labels without opening wallet settings first', () => {
    const { state } = mountSend();
    expect(state.vestingPeriodOptions.value.map(({ value }) => value)).toEqual([1, 7, 30, 60, 90]);
    expect(state.vestingPeriodOptions.value.every(({ label }) => label.length > 0)).toBe(true);
  });

  it('passes vesting periods through the current select options contract', () => {
    expect(walletSendSource).toContain(':options="vestingPeriodOptions"');
    expect(walletSendSource).not.toContain('<s-option');
  });
});
