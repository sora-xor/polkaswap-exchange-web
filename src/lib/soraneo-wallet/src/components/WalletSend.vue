<template>
  <wallet-base
    show-back
    :reset-focus="step.toString()"
    :title="t(`walletSend.${step === 1 ? 'title' : 'confirmTitle'}`)"
    :tooltip="tooltipContent"
    :show-header="showAdditionalInfo"
    @back="handleBack"
  >
    <div class="wallet-send">
      <template v-if="step === 1">
        <address-book-input
          v-model="address"
          class="wallet-send-address"
          exclude-connected
          :is-valid="validAddress"
          @update:name="updateName"
        ></address-book-input>

        <template v-if="validAddress && isNotSoraAddress">
          <p class="wallet-send-address-warning">{{ t('walletSend.addressWarning') }}</p>
          <s-tooltip :content="copyValueAssetId" placement="top">
            <p class="wallet-send-address-formatted" @click="handleCopyAddress(formattedSoraAddress, $event)">
              {{ formattedSoraAddress }}
            </p>
          </s-tooltip>
        </template>
        <p v-if="isAccountAddress" class="wallet-send-address-error">{{ t('walletSend.addressError') }}</p>

        <s-float-input
          v-model="amount"
          class="wallet-send-input"
          size="medium"
          has-locale-string
          :delimiters="delimiters"
          :decimals="asset.decimals"
          :max="MaxInputNumber"
          @update:model-value="handleAmountInput"
        >
          <template #top>
            <div class="wallet-send-amount">
              <div class="wallet-send-amount-title">{{ t('amountText') }}</div>
              <div class="wallet-send-amount-balance">
                <span class="wallet-send-amount-balance-title">{{ t('walletSend.balance') }}</span>
                <formatted-amount-with-fiat-value
                  value-can-be-hidden
                  fiat-format-as-value
                  with-left-shift
                  value-class="wallet-send-amount-balance-value"
                  :value="formattedBalance"
                  :asset-symbol="asset.symbol"
                  :fiat-value="getFiatBalance(asset)"
                ></formatted-amount-with-fiat-value>
              </div>
            </div>
          </template>
          <template #right>
            <div class="asset s-flex">
              <s-button
                v-if="isMaxButtonAvailable"
                class="asset-max s-typography-button--small"
                type="primary"
                alternative
                size="mini"
                border-radius="mini"
                @click="handleMaxClick"
              >
                {{ t('walletSend.max') }}
              </s-button>
              <div class="asset-box">
                <div class="asset-box__logo">
                  <token-logo :token="asset" size="small"></token-logo>
                </div>
                <span class="asset-name">{{ asset.symbol }}</span>
              </div>
            </div>
          </template>
          <template #bottom>
            <div class="asset-info">
              <formatted-amount v-if="fiatAmount" :value="fiatAmount" is-fiat-value></formatted-amount>
            </div>
          </template>
        </s-float-input>
        <template v-if="!isXorAccountAsset">
          <div class="wallet-send__switch-btn">
            <s-switch v-model="withVesting"></s-switch>
            <span>{{ t('walletSend.enableVesting') }}</span>
          </div>
          <template v-if="withVesting">
            <s-select
              v-model="selectedVestingPeriod"
              class="wallet-send__vesting-period"
              :label="t('walletSend.unlockFrequency')"
              :options="vestingPeriodOptions"
            ></s-select>
            <s-float-input
              v-model="vestingPercentage"
              class="wallet-send__vesting-input"
              has-locale-string
              :placeholder="t('walletSend.vestingPercentage')"
              :decimals="2"
              :delimiters="delimiters"
              :min="0.01"
              :max="100"
            >
              <template #right>
                <span>%</span>
              </template>
            </s-float-input>
            <div class="wallet-send__vesting-start-container">
              <span class="wallet-send__vesting-start-placeholder">{{ t('walletSend.startUnlockingDate') }}</span>
              <s-date-picker
                v-model="vestingStart"
                class="wallet-send__vesting-start"
                popper-class="wallet-send__vesting-start-datepicker"
                size="big"
                border-radius="small"
                value-format="timestamp"
                type="date"
                input-type="input"
                :clearable="false"
                :picker-options="{ disabledDate }"
              ></s-date-picker>
            </div>
          </template>
        </template>
        <s-button
          class="wallet-send-action s-typography-button--large"
          type="primary"
          :disabled="sendButtonDisabled"
          :loading="loading"
          @click="handleSend"
        >
          {{ sendButtonDisabledText || t('walletSend.title') }}
        </s-button>
      </template>
      <template v-else-if="step === 2">
        <network-fee-warning :fee="formattedFee" @confirm="confirmNextTxFailure"></network-fee-warning>
      </template>
      <template v-else>
        <div class="confirm">
          <div class="confirm-asset s-flex">
            <span class="confirm-asset-title">{{ formattedAmount }}</span>
            <div class="confirm-asset-value s-flex">
              <div class="confirm-asset-icon">
                <token-logo :token="asset"></token-logo>
              </div>
              <span class="asset-name">{{ asset.symbol }}</span>
            </div>
          </div>

          <div class="confirm-address">
            <wallet-account class="confirm-address-card" with-identity></wallet-account>
            <s-icon name="arrows-arrow-bottom-24"></s-icon>
            <wallet-account class="confirm-address-card" :polkadot-account="recipient" with-identity></wallet-account>
          </div>

          <template v-if="withVesting">
            <info-line
              :label="t('walletSend.unlockFrequency')"
              :value="formatDuration(selectedVestingPeriod)"
            ></info-line>
            <info-line
              asset-symbol="%"
              :label="t('walletSend.vestingPercentage')"
              :value="vestingPercentage"
            ></info-line>
            <info-line :label="t('walletSend.startUnlockingDate')" :value="formattedVestingStart"></info-line>
          </template>

          <account-confirmation-option with-hint></account-confirmation-option>
        </div>

        <s-button
          class="wallet-send-action s-typography-button--large"
          type="primary"
          :disabled="sendButtonDisabled"
          :loading="loading"
          @click="handleConfirm"
        >
          {{ sendButtonDisabledText || t('confirmText') }}
        </s-button>
      </template>

      <wallet-fee v-if="showAdditionalInfo && feeAvailable" :value="fee"></wallet-fee>
      <info-line v-else-if="showAdditionalInfo && vestingFeeFailed" :label="t('networkFeeText')">
        <s-button size="mini" @click="fetchNetworkFee()">{{ t('retryText') }}</s-button>
      </info-line>
    </div>
  </wallet-base>
</template>

<script lang="ts">
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { isTransferRecipient, transferUnits } from '@/lib/substrate/sdk/assets/transfer';
import { XOR, ZeroBalance } from '@/lib/substrate/sdk/assets/consts';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import '../plugins/days-js-duration';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import {
  getWalletCurrentParams,
  getWalletPreviousParams,
  getWalletPreviousRoute,
  type WalletNavigationTarget,
} from '@/platform/wallet/navigation';
import { useCopyAddress } from '../composables/useCopyAddress';
import { useFormattedAmount } from '../composables/useFormattedAmount';
import { useNetworkFeeWarning } from '../composables/useNetworkFeeWarning';
import { useTransaction } from '../composables/useTransaction';
import { useWalletStore } from '@/stores/wallet';

import { api } from '../api';
import { RouteNames } from '../consts';
import { AppError, validateAddress, formatAccountAddress, delay } from '../util';
import { isBalanceCodec } from '../util/assetAmount';
import { vestingStartBlock } from '../util/walletSendVesting';
import { getWalletSendMaxAmount, isWalletSendMaxAvailable } from '../util/walletSendMax';

import AccountConfirmationOption from './Account/Settings/ConfirmationOption.vue';
import WalletAccount from './Account/WalletAccount.vue';
import AddressBookInput from './AddressBook/Input.vue';
import FormattedAmount from './FormattedAmount.vue';
import FormattedAmountWithFiatValue from './FormattedAmountWithFiatValue.vue';
import InfoLine from './InfoLine.vue';
import NetworkFeeWarning from './NetworkFeeWarning.vue';
import TokenLogo from './TokenLogo.vue';
import WalletBase from './WalletBase.vue';
import WalletFee from './WalletFee.vue';

import type { VestedTransferParams } from '@/stores/wallet/account/types';
import type { CodecString } from '@/lib/substrate/sdk';
import type { AccountAsset, AccountBalance, UnlockPeriodDays } from '@/lib/substrate/sdk/assets/types';
import type { Subscription } from 'rxjs';

// Duration.humanize requires relativeTime even when this route loads first.
dayjs.extend(relativeTime);

const MS_IN_DAY = 24 * 60 * 60_000;

export default {
  components: {
    WalletBase,
    WalletAccount,
    FormattedAmount,
    FormattedAmountWithFiatValue,
    NetworkFeeWarning,
    WalletFee,
    TokenLogo,
    AddressBookInput,
    AccountConfirmationOption,
    InfoLine,
  },
  setup() {
    const walletStore = useWalletStore();
    const {
      t,
      account,
      loading: transactionLoading,
      dayjsLocale,
      formatDate,
      getFPNumber,
      getFPNumberFromCodec,
      MaxInputNumber,
      shouldBalanceBeHidden,
      withNotifications,
    } = useTransaction();
    const { getFiatBalance, getFiatAmountByString } = useFormattedAmount();
    const { handleCopyAddress, copyTooltip } = useCopyAddress();
    const { allowFeePopup, networkFees, isXorSufficientForNextTx } = useNetworkFeeWarning();

    const delimiters = FPNumber.DELIMITERS_CONFIG;
    const vestingPeriodsInDays = [1, 7, 30, 60, 90] as UnlockPeriodDays[];
    const disabledDate = (date: Date) => {
      const currentDate = new Date().setHours(0, 0, 0, 0);
      return date.getTime() < currentDate;
    };
    const emptyAsset: AccountAsset = {
      address: '',
      symbol: '',
      name: '',
      decimals: 0,
      isMintable: false,
      balance: ZeroBalance,
    };

    const step = ref(1);
    const address = ref('');
    const name = ref('');
    const amount = ref('');
    const isMaxSelected = ref(false);
    const showAdditionalInfo = ref(true);
    const withVesting = ref(false);
    const selectedVestingPeriod = ref<UnlockPeriodDays>(1);
    const vestingPercentage = ref('10');
    const vestingStart = ref(Date.now());
    const vestedQuote = shallowRef<{ fee: FPNumber; params: VestedTransferParams } | null>(null);
    const transferFee = computed(() => networkFees.value?.Transfer);
    const sending = ref(false);
    const estimatingFee = ref(false);
    const loading = computed(() => transactionLoading.value || estimatingFee.value || sending.value);
    const fee = computed(() =>
      withVesting.value
        ? (vestedQuote.value?.fee ?? FPNumber.ZERO)
        : getFPNumberFromCodec(isBalanceCodec(transferFee.value) ? transferFee.value : '0', XOR.decimals)
    );
    const feeAvailable = computed(() => (withVesting.value ? !!vestedQuote.value : isBalanceCodec(transferFee.value)));
    const assetBalance = ref<Nullable<AccountBalance>>(null);
    const assetBalanceSubscription = shallowRef<Nullable<Subscription>>(null);
    let disposed = false;

    const previousRoute = computed<RouteNames>(() => (getWalletPreviousRoute() as RouteNames) ?? RouteNames.Wallet);
    const previousRouteParams = computed<Record<string, unknown>>(() =>
      getWalletPreviousParams<Record<string, unknown>>()
    );
    const currentRouteParams = computed<Record<string, AccountAsset | string>>(() =>
      getWalletCurrentParams<Record<string, AccountAsset | string>>()
    );
    const accountAssets = computed<Array<AccountAsset>>(() => walletStore.accountAssets as Array<AccountAsset>);
    const isConfirmTxDisabled = computed<boolean>(() => walletStore.isConfirmTxDialogDisabled);
    const recipient = computed(() => ({ address: address.value, name: name.value }));
    const assetParams = computed<Nullable<AccountAsset>>(
      () => currentRouteParams.value.asset as Nullable<AccountAsset>
    );
    const accountAsset = computed<Nullable<AccountAsset>>(() => {
      if (!assetParams.value) return null;

      return accountAssets.value.find((entry) => entry.address === assetParams.value?.address) ?? null;
    });
    const asset = computed<AccountAsset>(() => {
      const selected = accountAsset.value ?? assetParams.value;
      if (
        !selected?.address ||
        !Number.isInteger(selected.decimals) ||
        selected.decimals < 0 ||
        selected.decimals > FPNumber.DEFAULT_PRECISION
      )
        return emptyAsset;
      if (accountAsset.value) return accountAsset.value;
      if (assetParams.value) {
        return {
          ...assetParams.value,
          balance: assetBalance.value ?? ZeroBalance,
        };
      }

      return emptyAsset;
    });
    // The warning names the cost of the next ordinary transfer, even after a vested send.
    const formattedFee = computed(() =>
      isBalanceCodec(transferFee.value)
        ? getFPNumberFromCodec(transferFee.value, XOR.decimals).toLocaleString(XOR.decimals)
        : ''
    );
    const tooltipContent = computed(() => (step.value === 1 ? t('walletSend.tooltip') : ''));
    const copyValueAssetId = computed(() => copyTooltip(t('assets.assetId')));
    const transferableBalance = computed<CodecString>(() =>
      isBalanceCodec(asset.value.balance?.transferable) ? asset.value.balance.transferable : '0'
    );
    const formattedBalance = computed(() =>
      getFPNumberFromCodec(transferableBalance.value, asset.value.decimals).toLocaleString(asset.value.decimals)
    );
    const formattedAmount = computed(() =>
      getFPNumber(amount.value, asset.value.decimals).toLocaleString(asset.value.decimals)
    );
    const fiatAmount = computed(() => getFiatAmountByString(amount.value, asset.value));
    const emptyAddress = computed(() => !address.value.trim());
    const formattedSoraAddress = computed(() => formatAccountAddress(address.value));
    /** The same account can appear with a different SS58 prefix in an extension or pasted address. */
    const isAccountAddress = computed(() => {
      const sender = account.value?.address;
      if (!sender || !address.value) return false;
      return (
        sender === address.value ||
        (!!formattedSoraAddress.value && formatAccountAddress(sender) === formattedSoraAddress.value)
      );
    });
    const validAddress = computed(
      () =>
        isTransferRecipient(address.value, account.value?.address) &&
        validateAddress(address.value) &&
        !isAccountAddress.value
    );
    const isNotSoraAddress = computed(() => !!formattedSoraAddress.value && !address.value.startsWith('cn'));
    const units = computed(() => transferUnits(amount.value, asset.value.decimals));
    const emptyAmount = computed(() => units.value === 0n);
    const validAmount = computed(
      () => !!asset.value.address && units.value > 0n && units.value <= BigInt(transferableBalance.value)
    );
    const parsedVestingPercentage = computed<number | null>(() => {
      const normalized = vestingPercentage.value.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) return null;

      const percent = Number(normalized);
      return Number.isFinite(percent) && percent > 0 && percent <= 100 ? percent : null;
    });
    const isXorAccountAsset = computed(() => asset.value.address === XOR.address);
    const maxAmount = computed(() =>
      getWalletSendMaxAmount({
        assetAddress: asset.value.address,
        balance: transferableBalance.value,
        decimals: asset.value.decimals,
        fee: fee.value,
      })
    );
    const vestingFeeFailed = computed(
      () =>
        withVesting.value &&
        validAddress.value &&
        !feeAvailable.value &&
        !estimatingFee.value &&
        validAmount.value &&
        parsedVestingPercentage.value !== null
    );
    watch(
      [maxAmount, step],
      ([nextMax, currentStep]) => {
        // Keep an explicitly selected MAX current while editing, preserving the reviewed amount afterward.
        if (isMaxSelected.value && currentStep === 1) amount.value = nextMax.toString();
      },
      { flush: 'sync' }
    );
    const isMaxButtonAvailable = computed(() =>
      isWalletSendMaxAvailable({
        maxAmount: maxAmount.value,
        shouldBalanceBeHidden: shouldBalanceBeHidden.value,
      })
    );
    const hasEnoughXor = computed(() => {
      if (!validAmount.value || !feeAvailable.value) return false;
      if (isXorAccountAsset.value && fee.value.isGtZero() && units.value > BigInt(maxAmount.value.toCodecString()))
        return false;
      if (!isXorAccountAsset.value) {
        const xor = walletStore.accountAssetsAddressTable?.[XOR.address];
        if (xor)
          return (
            isBalanceCodec(xor.balance?.transferable) &&
            BigInt(xor.balance.transferable) >= BigInt(fee.value.toCodecString())
          );
      }
      return api.hasEnoughXor(asset.value, amount.value, fee.value);
    });
    const sendButtonDisabled = computed(
      () =>
        loading.value ||
        !account.value?.address ||
        !feeAvailable.value ||
        !validAddress.value ||
        !validAmount.value ||
        !hasEnoughXor.value ||
        (withVesting.value && parsedVestingPercentage.value === null)
    );
    const sendButtonDisabledText = computed(() => {
      if (!validAddress.value) {
        return t(`walletSend.${emptyAddress.value ? 'enterAddress' : 'badAddress'}`);
      }

      if (!validAmount.value) {
        return emptyAmount.value
          ? t('walletSend.enterAmount')
          : t('insufficientBalanceText', { tokenSymbol: asset.value.symbol });
      }

      if (withVesting.value && parsedVestingPercentage.value === null) {
        return t('walletSend.enterVestingPercentage');
      }

      if (feeAvailable.value && !hasEnoughXor.value) {
        return t('insufficientBalanceText', { tokenSymbol: XOR.symbol });
      }

      return '';
    });
    const formattedVestingStart = computed(() => formatDate(vestingStart.value, 'll'));

    const navigate = (options: WalletNavigationTarget): void => {
      walletStore.navigate(options);
    };

    const updateName = (value: string): void => {
      name.value = value;
    };

    const formatDuration = (days: UnlockPeriodDays): string => {
      return dayjs
        .duration(days * MS_IN_DAY)
        .locale(dayjsLocale.value)
        .humanize();
    };
    const vestingPeriodOptions = computed(() =>
      vestingPeriodsInDays.map((period) => ({
        label: formatDuration(period),
        value: period,
      }))
    );

    let balanceRequest = 0;

    /** Revoke old callbacks before disposing the connection or switching accounts. */
    const resetAssetBalanceSubscription = (): void => {
      balanceRequest++;
      assetBalance.value = null;
      assetBalanceSubscription.value?.unsubscribe();
      assetBalanceSubscription.value = null;
    };

    const waitForWalletApiReady = async (request: number): Promise<boolean> => {
      for (let attempt = 0; attempt < 80 && !disposed && request === balanceRequest; attempt += 1) {
        try {
          await api.api.isReady;
          return true;
        } catch {
          await delay(250);
        }
      }

      return false;
    };

    /** Route metadata may carry a balance from another account. Only accept a current subscription. */
    const subscribeToRouteAssetBalance = async (): Promise<void> => {
      resetAssetBalanceSubscription();
      const token = assetParams.value;
      const request = balanceRequest;
      if (!token || !account.value?.address || accountAsset.value || !asset.value.address) return;
      if (!(await waitForWalletApiReady(request)) || disposed || request !== balanceRequest) return;
      try {
        assetBalanceSubscription.value = api.assets.getAssetBalanceObservable(token).subscribe({
          next: (balance) => {
            if (request === balanceRequest) assetBalance.value = balance;
          },
          error: () => {
            if (request === balanceRequest) resetAssetBalanceSubscription();
          },
        });
      } catch {
        if (request === balanceRequest) resetAssetBalanceSubscription();
      }
    };
    watch(
      [
        () => account.value?.address,
        () => walletStore.accountSource,
        () => walletStore.soraNetwork,
        () => assetParams.value?.address,
        () => assetParams.value?.decimals,
        () => accountAsset.value?.address,
      ],
      subscribeToRouteAssetBalance,
      { immediate: true, flush: 'sync' }
    );

    let feeRequest = 0;

    /** Invalidate the previous schedule immediately, even during the input delay or an outstanding read. */
    const fetchNetworkFee = async (defer = false): Promise<boolean> => {
      const request = ++feeRequest;
      vestedQuote.value = null;
      estimatingFee.value = false;
      if (!withVesting.value) return true;
      const percent = parsedVestingPercentage.value;
      if (
        percent === null ||
        !validAmount.value ||
        !validAddress.value ||
        isXorAccountAsset.value ||
        !vestingPeriodsInDays.includes(selectedVestingPeriod.value)
      )
        return false;

      estimatingFee.value = true;
      try {
        if (defer) await delay(250);
        if (request !== feeRequest) return false;
        const startBlock = vestingStartBlock(vestingStart.value, walletStore.blockNumber);
        if (startBlock === null) return false;
        const params: VestedTransferParams = {
          amount: amount.value,
          asset: asset.value,
          unlockPeriodInDays: selectedVestingPeriod.value,
          vestingPercent: percent,
          to: address.value,
          startBlock,
        };
        const nextFee = await walletStore.getVestedTransferFee(params);
        if (
          request !== feeRequest ||
          !nextFee?.isFinity() ||
          nextFee.isLtZero() ||
          !isBalanceCodec(nextFee.toCodecString())
        )
          return false;
        vestedQuote.value = { fee: nextFee, params };
        return true;
      } catch {
        return false;
      } finally {
        if (request === feeRequest) estimatingFee.value = false;
      }
    };

    watch(
      [
        withVesting,
        vestingStart,
        address,
        () => account.value?.address,
        () => walletStore.accountSource,
        () => walletStore.blockNumber > 0,
        amount,
        validAmount,
        selectedVestingPeriod,
        parsedVestingPercentage,
        () => asset.value.address,
        () => asset.value.decimals,
        () => walletStore.soraNetwork,
      ],
      () => void fetchNetworkFee(true),
      { flush: 'sync' }
    );

    /** Manual edits stop following MAX. */
    const handleAmountInput = (): void => {
      isMaxSelected.value = false;
    };

    const handleBack = (): void => {
      reviewed = null;
      if (step.value !== 1) {
        showAdditionalInfo.value = true;
        step.value = 1;
        return;
      }

      navigate({
        name: previousRoute.value,
        params: previousRouteParams.value,
      });
    };

    const handleMaxClick = async (): Promise<void> => {
      isMaxSelected.value = true;
      amount.value = maxAmount.value.toString();
    };

    const handleSend = async (): Promise<void> => {
      if (disposed || step.value !== 1 || sendButtonDisabled.value) return;
      reviewed = transferReviewKey.value;

      if (
        allowFeePopup.value &&
        isBalanceCodec(transferFee.value) &&
        !isXorSufficientForNextTx(
          {
            type: Operation.Transfer,
            isXor: isXorAccountAsset.value,
            amount: getFPNumber(amount.value, asset.value.decimals),
          },
          fee.value
        )
      ) {
        showAdditionalInfo.value = false;
        step.value = 2;
        return;
      }

      if (isConfirmTxDisabled.value) {
        await handleConfirm();
      } else {
        step.value = 3;
      }
    };

    /** Bind a click to the transfer shown before the asynchronous wallet prompt. */
    const transferReviewKey = computed(() =>
      JSON.stringify([
        walletStore.soraNetwork,
        walletStore.accountSource,
        account.value?.address,
        address.value,
        asset.value.address,
        asset.value.decimals,
        amount.value,
        feeAvailable.value,
        fee.value.toCodecString(),
        vestedQuote.value?.params.startBlock,
        withVesting.value ? [selectedVestingPeriod.value, parsedVestingPercentage.value, vestingStart.value] : null,
      ])
    );

    let reviewed: string | null = null;
    /** A change and reversal while the wallet is preparing still requires a new approval. */
    const invalidateReview = () => {
      if (reviewed === null) return;
      reviewed = null;
      showAdditionalInfo.value = true;
      step.value = 1;
    };
    watch(transferReviewKey, invalidateReview, { flush: 'sync' });

    /** Recheck the click after wallet preparation, including the exact schedule used for the fee. */
    const handleConfirm = async (): Promise<void> => {
      if (
        disposed ||
        !reviewed ||
        sendButtonDisabled.value ||
        (step.value !== 3 && !(step.value === 1 && isConfirmTxDisabled.value))
      )
        return;
      const approved = reviewed;
      const schedule = vestedQuote.value?.params;
      const transfer = { asset: asset.value, to: address.value, amount: amount.value };
      sending.value = true;
      try {
        await withNotifications(async () => {
          if (
            disposed ||
            reviewed !== approved ||
            transferReviewKey.value !== approved ||
            !feeAvailable.value ||
            !validAddress.value
          ) {
            throw new AppError({ key: 'ux.swap.status.reviewChanged' });
          }
          if (!validAmount.value || !hasEnoughXor.value) {
            throw new AppError({
              key: 'insufficientBalanceText',
              payload: { tokenSymbol: validAmount.value ? XOR.symbol : asset.value.symbol },
            });
          }
          if (schedule) {
            if (disabledDate(new Date(vestingStart.value))) {
              invalidateReview();
              vestedQuote.value = null;
              throw new AppError({ key: 'ux.swap.status.reviewChanged' });
            }
            await walletStore.vestedTransfer(schedule);
          } else {
            await walletStore.transfer(transfer);
          }
          if (!disposed && reviewed === approved) {
            reviewed = null;
            navigate({ name: RouteNames.Wallet });
          }
        });
      } finally {
        sending.value = false;
      }
    };

    const confirmNextTxFailure = (): void => {
      if (disposed || !reviewed || step.value !== 2 || sendButtonDisabled.value) {
        invalidateReview();
        return;
      }
      showAdditionalInfo.value = true;
      step.value = 3;
    };

    onMounted(() => {
      if (!assetParams.value) {
        handleBack();
        return;
      }

      if (currentRouteParams.value.address) {
        address.value = currentRouteParams.value.address as string;
      }

      if (currentRouteParams.value.amount) {
        amount.value = currentRouteParams.value.amount as string;
      }
    });

    onBeforeUnmount(() => {
      disposed = true;
      feeRequest += 1;
      resetAssetBalanceSubscription();
    });

    return {
      t,
      loading,
      delimiters,
      vestingPeriodsInDays,
      disabledDate,
      step,
      address,
      amount,
      showAdditionalInfo,
      withVesting,
      selectedVestingPeriod,
      vestingPeriodOptions,
      vestingPercentage,
      vestingStart,
      fee,
      feeAvailable,
      vestingFeeFailed,
      asset,
      recipient,
      formattedFee,
      tooltipContent,
      copyValueAssetId,
      formattedBalance,
      fiatAmount,
      validAddress,
      isAccountAddress,
      formattedSoraAddress,
      isNotSoraAddress,
      sendButtonDisabled,
      sendButtonDisabledText,
      isXorAccountAsset,
      isMaxButtonAvailable,
      hasEnoughXor,
      formattedVestingStart,
      fetchNetworkFee,
      handleAmountInput,
      handleBack,
      handleCopyAddress,
      handleMaxClick,
      handleSend,
      handleConfirm,
      confirmNextTxFailure,
      updateName,
      formatDuration,
      formattedAmount,
      getFiatBalance,
      MaxInputNumber,
    };
  },
};
</script>

<style lang="scss">
.wallet-send {
  &-amount-balance {
    .formatted-amount--fiat-value {
      text-align: right;
    }
  }
  &-input,
  &-address.address-input__field.s-input,
  &__vesting-input {
    // Keep focus on the rounded recessed surface instead of the square native input.
    transition: box-shadow 160ms ease-out;

    &:has(input.el-input__inner:focus-visible) {
      outline: none;
      box-shadow:
        var(--s-shadow-element),
        inset 0 0 0 2px var(--s-color-focus-ring),
        0 0 0 4px color-mix(in srgb, var(--s-color-focus-ring) 18%, transparent);
    }

    input.el-input__inner {
      &:focus-visible {
        outline: none !important;
        outline-offset: 0 !important;
      }
    }

    @media (forced-colors: active) {
      &:has(input.el-input__inner:focus-visible) {
        outline: 2px solid Highlight;
        outline-offset: 2px;
      }
    }
  }
  &-input .el-input__inner {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
    font-size: var(--s-font-size-large);
    line-height: var(--s-line-height-small);
    font-weight: 800;
  }
  &__vesting {
    &-period.s-select > .s-placeholder {
      color: var(--s-color-base-content-secondary);
      letter-spacing: var(--s-letter-spacing-small);
      font-weight: 300;
    }
    &-start {
      &.s-date-picker.neumorphic.s-input-type .el-date-editor {
        > .el-input__inner {
          padding-top: 16px;
          box-shadow: var(--s-shadow-element);
        }
        &:hover,
        & {
          .el-input__inner {
            background-color: var(--s-color-base-background);
            border-color: var(--s-color-base-background);
          }
        }
      }
      &-datepicker.el-picker-panel {
        border-radius: var(--s-border-radius-small);
        .popper__arrow {
          display: none;
        }
        td.disabled .cell {
          &,
          &:hover {
            color: var(--s-color-base-content-secondary);
            background-color: var(--s-color-base-background);
          }
        }
        .el-year-table,
        .el-year-table td .cell {
          td .cell {
            border-radius: var(--s-border-radius-small);
          }
        }
      }
    }
  }
}
</style>

<style scoped lang="scss">
$logo-size: var(--s-size-mini);
$telegram-web-app-width: 500px;
// TODO: fix typography issues here

.wallet-send {
  .asset {
    align-items: center;

    & > * {
      margin-left: var(--s-basic-spacing);
    }

    &-balance {
      margin-left: auto;
      &-title {
        color: var(--s-color-base-content-tertiary);
        font-size: var(--s-font-size-mini);
      }
      &-value {
        margin-left: $basic-spacing-mini;
        letter-spacing: var(--s-letter-spacing-big);
      }
    }
    &-box {
      display: flex;
      align-items: center;
      background-color: var(--s-color-utility-surface);
      border-radius: var(--s-border-radius-mini);
      box-shadow: var(--s-shadow-element);
      padding: $basic-spacing-mini #{$basic-spacing-tiny};
      &__logo {
        @include asset-logo-styles;
        margin-right: var(--s-basic-spacing) !important;
      }
    }
    &-max {
      height: var(--s-size-mini);
      padding: $basic-spacing-mini var(--s-basic-spacing);
    }
    &-max,
    &-name {
      font-weight: 800;
    }
    &-name {
      font-size: var(--s-icon-font-size-small);
      line-height: var(--s-line-height-reset);
    }
    &-info {
      display: flex;
      align-items: baseline;
      .formatted-amount--fiat-value {
        margin-right: $basic-spacing-mini;
        font-weight: 600;
      }
    }
    &-highlight {
      margin-left: auto;
      color: var(--s-color-base-content-secondary);
      font-size: var(--s-font-size-extra-mini);
      font-weight: 300;
      line-height: var(--s-line-height-medium);
      letter-spacing: var(--s-letter-spacing-small);
      text-align: right;
    }
  }

  &__new-address {
    background: rgba(248, 8, 123, 0.09);
    height: 50px;
    width: 100%;
    border-radius: 16px;
    margin-bottom: 8px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: var(--s-color-base-content-primary);
    padding: 0 10px;

    &-msg {
      font-weight: 330;
    }

    &-save {
      color: var(--s-color-theme-accent);
      &:hover {
        cursor: pointer;
      }
    }
  }
  .nft-image {
    position: absolute;
    z-index: 1;
  }
  .asset-id,
  &-address-formatted {
    cursor: pointer;
    &:hover {
      text-decoration: underline;
    }
  }
  &-address-formatted,
  .confirm-from,
  .confirm-to {
    word-break: break-all;
  }
  > .address-input {
    margin-bottom: var(--s-basic-spacing);
  }
  &-address {
    &-description {
      margin-bottom: #{$basic-spacing-medium};
    }
    &-warning,
    &-error,
    &-formatted {
      padding-right: calc(var(--s-basic-spacing) * 1.25);
      padding-left: calc(var(--s-basic-spacing) * 1.25);
    }
    &-warning,
    &-error {
      margin-bottom: var(--s-basic-spacing);
      font-weight: 400;
      font-size: var(--s-font-size-extra-small);
      line-height: var(--s-line-height-base);
    }
    &-warning {
      color: var(--s-color-status-warning);
    }
    &-error {
      color: var(--s-color-status-error);
    }
    &-formatted {
      margin-bottom: calc(var(--s-basic-spacing) * 2);
      font-weight: 200;
      font-size: var(--s-font-size-mini);
      line-height: var(--s-line-height-base);
      letter-spacing: var(--s-letter-spacing-small);
    }
  }
  &-amount {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: var(--s-basic-spacing);
    font-size: var(--s-font-size-mini);
    font-weight: 300;
    line-height: var(--s-line-height-medium);
    text-transform: uppercase;

    &-title,
    &-balance {
      display: inline-flex;
      align-items: baseline;

      &-title {
        margin-right: $basic-spacing-mini;
      }
    }
    &-balance {
      flex-wrap: wrap;
      justify-content: flex-end;
      margin-left: var(--s-basic-spacing);
      &-title {
        color: var(--s-color-base-content-secondary);
      }
    }
  }
  &__switch-btn {
    display: flex;
    flex-direction: row;
    align-items: center;
    margin: var(--s-basic-spacing) 0;
    > :first-child {
      margin-right: var(--s-basic-spacing);
    }
  }
  &__vesting {
    &-input {
      margin-top: var(--s-basic-spacing);
    }
    &-start {
      &-container {
        position: relative;
        margin-top: var(--s-basic-spacing);
      }
      &-placeholder {
        position: absolute;
        z-index: 1;
        padding: 8px 16px;
        font-size: var(--s-font-size-mini);
        color: var(--s-color-base-content-secondary);
        letter-spacing: var(--s-letter-spacing-small);
        font-weight: 300;
      }
    }
  }
  &-action {
    margin-top: #{$basic-spacing-medium};
    width: 100%;
  }
  .confirm {
    display: flex;
    flex-flow: column nowrap;
    gap: $basic-spacing-medium;

    &-asset {
      font-size: var(--s-heading2-font-size);
      line-height: var(--s-line-height-small);
      font-weight: 800;
      &-title {
        line-height: 1.33;
        flex: 1;
        word-break: break-word;
      }
      &-value {
        align-items: center;
        justify-content: flex-end;
        white-space: nowrap;
        .asset {
          &-name {
            font-size: var(--s-heading2-font-size);
            line-height: var(--s-line-height-small);
          }
        }
      }
      &-icon {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        white-space: nowrap;
        position: relative;
        margin-right: calc(var(--s-basic-spacing) * 2);
      }
    }

    &-address {
      display: flex;
      flex-flow: column nowrap;
      align-items: center;
      gap: var(--s-basic-spacing);

      font-size: var(--s-font-size-mini);
      font-weight: 600;
      overflow-wrap: break-word;

      &-card {
        width: 100%;
      }

      span {
        @media screen and (max-width: $telegram-web-app-width) {
          font-size: 9.65px;
        }
      }
    }
  }
}
</style>
