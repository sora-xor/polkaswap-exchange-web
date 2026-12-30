<template>
  <dialog-base v-model:visible="visibility" class="moonpay-dialog">
    <template #title>
      <moonpay-logo :theme="libraryTheme"></moonpay-logo>
    </template>
    <p v-if="shownAddressHint" class="moonpay-dialog__address" data-test-name="moonpayAddressHint">
      <span>{{ t('getTs.cardDestination') }}</span>
      <code>{{ shownAddressHint }}</code>
      <button type="button" @click="copyAddressHint">
        {{ t(addressHintCopied ? 'assets.copied' : 'getTs.copyAddress') }}
      </button>
    </p>
    <i-frame-widget :src="widgetUrl" :allowed-origins="MOONPAY_WIDGET_ORIGINS"></i-frame-widget>
  </dialog-base>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';

import { MoonpayNotifications } from '@/features/deposit/components/moonpay/consts';
import MoonpayLogo from '@/components/shared/Logo/Moonpay.vue';
import IFrameWidget from '@/components/shared/Widget/IFrame.vue';
import { useMoonpayBridge } from '@/composables/useMoonpayBridge';
import { useTranslation } from '@/composables/useTranslation';
import { useMoonpayStore } from '@/stores/moonpay';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';
import { getCssVariableValue } from '@/utils';
import { MOONPAY_WIDGET_ORIGINS } from '@/utils/moonpay';

import type { MoonpayTransaction } from '@/utils/moonpay';
import type { FnWithoutArgs } from '@/types/common';
import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';

defineOptions({
  name: 'MoonpayDialog',
});

const props = withDefaults(
  defineProps<{
    /** Lock a guided purchase to MoonPay's native Ethereum-mainnet currency code. */
    currencyCode?: 'eth';
    /** Optional positive USD budget, with at most two decimal places, for the guided ETH purchase. */
    baseCurrencyAmount?: string;
    /** Matches completed guided deliveries only; never sent to an unsigned widget URL. */
    receivingAddress?: string;
    /** Let a guided flow convert received ETH before offering a separate bridge transaction. */
    autoPrepareBridge?: boolean;
    /**
     * Ethereum address shown above the checkout with a copy button. MoonPay cannot be pre-filled without a
     * signed URL, so the buyer pastes it; showing it here means they need not leave the dialog to copy it again.
     */
    addressHint?: string;
  }>(),
  { autoPrepareBridge: true }
);
const emit = defineEmits<{ completed: [transaction: MoonpayTransaction] }>();

const widgetUrl = ref('');
const addressHintCopied = ref(false);
const shownAddressHint = computed(() =>
  props.addressHint && /^0x[0-9a-fA-F]{40}$/.test(props.addressHint) ? props.addressHint : ''
);
interface Checkout {
  key: string;
  account: string;
  receiver: string;
  startedAt: number;
  knownIds: Set<string>;
}

const checkout = shallowRef<Checkout | null>(null);
let stopPolling: FnWithoutArgs | undefined;
let widgetTimer: ReturnType<typeof setTimeout> | undefined;
let pollingStarting = false;
let disposed = false;
const moonpayStore = useMoonpayStore();
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();

const {
  internalWallet,
  moonpayApi,
  withApi,
  initMoonpayApi,
  showNotification,
  prepareMoonpayTxForBridgeTransfer,
  setDialogVisibility,
  createTransactionsPolling,
} = useMoonpayBridge();

const { t, language } = useTranslation();

const libraryTheme = computed(() => settingsStore.libraryTheme);
const account = computed(() => walletStore.account);

/** Accept canonical USD text for widget budgets and provider amounts. */
function isUsdAmount(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 32 && /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value);
}

/** Compare provider amounts as exact cents, with a tighter bound than the widget accepts. */
function usdCents(value: unknown): bigint | null {
  const text = typeof value === 'number' ? String(value) : value;
  if (!isUsdAmount(text)) return null;
  const [dollars, fraction = ''] = text.split('.');
  const cents = BigInt(dollars + fraction.padEnd(2, '0'));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? cents : null;
}

const receiver = computed(() => props.receivingAddress?.toLowerCase() ?? '');
/** Trailing zeroes describe the same budget; invalid input still revokes a previous checkout context. */
const checkoutKey = computed(() => {
  const budget = props.baseCurrencyAmount;
  return JSON.stringify([
    account.value?.address ?? '',
    receiver.value,
    props.currencyCode,
    usdCents(budget)?.toString() ?? budget,
  ]);
});

/** Uses the documented transaction total/currency fields, not the fiat principal or a balance change. */
function matchesGuidedPurchase(transaction: MoonpayTransaction): boolean {
  if (props.autoPrepareBridge) return true;
  const target = usdCents(props.baseCurrencyAmount);
  const item = transaction as MoonpayTransaction & {
    currency?: { code?: unknown; type?: unknown };
    baseCurrency?: { code?: unknown; type?: unknown };
    externalTransactionId?: unknown;
    walletAddress?: unknown;
    areFeesIncluded?: unknown;
    feeAmount?: unknown;
    extraFeeAmount?: unknown;
    networkFeeAmount?: unknown;
  };
  if (
    props.currencyCode !== 'eth' ||
    target === null ||
    target <= 0n ||
    !/^0x[0-9a-f]{40}$/.test(receiver.value) ||
    /^0x0{40}$/.test(receiver.value) ||
    item.externalTransactionId !== account.value?.address ||
    typeof item.walletAddress !== 'string' ||
    item.walletAddress.toLowerCase() !== receiver.value ||
    item.currency?.code !== 'eth' ||
    item.currency.type !== 'crypto' ||
    item.baseCurrency?.code !== 'usd' ||
    item.baseCurrency.type !== 'fiat'
  )
    return false;
  let total = usdCents(item.baseCurrencyAmount);
  if (total === null) return false;
  if (item.areFeesIncluded === false) {
    for (const value of [item.feeAmount, item.extraFeeAmount, item.networkFeeAmount]) {
      const fee = usdCents(value);
      if (fee === null) return false;
      total += fee;
    }
  } else if (item.areFeesIncluded !== true) return false;
  return total === target;
}

const visibility = computed({
  get: () => Boolean(moonpayStore.dialogVisibility),
  set: setDialogVisibility,
});

const lastCompletedTransaction = computed<Nullable<MoonpayTransaction>>(() => {
  const { pollingTimestamp, transactions } = moonpayStore;
  if (!pollingTimestamp) return undefined;
  const current = checkout.value;
  if (!current || current.key !== checkoutKey.value || current.account !== account.value?.address) return undefined;

  const since = Math.max(pollingTimestamp, current.startedAt);
  return transactions.find(
    (item) =>
      !current.knownIds.has(item.id) &&
      Date.parse(item.createdAt) >= since &&
      item.status === 'completed' &&
      matchesGuidedPurchase(item)
  );
});

/** Build the existing widget URL, rejecting unsupported guided-purchase currencies. */
const createMoonpayWidgetUrl = (): string => {
  const currentAccount = account.value;
  if (!currentAccount) return '';
  const { currencyCode, baseCurrencyAmount } = props;
  if (currencyCode !== undefined && currencyCode !== 'eth') return '';
  if (
    baseCurrencyAmount !== undefined &&
    (currencyCode !== 'eth' || !isUsdAmount(baseCurrencyAmount) || !/[1-9]/.test(baseCurrencyAmount))
  )
    return '';

  return moonpayApi.value.createWidgetUrl({
    colorCode: getCssVariableValue('--s-color-theme-accent'),
    externalTransactionId: currentAccount.address,
    language: language.value,
    // Match the public card preview's fee schedule; the widget otherwise quotes an unspecified payment method.
    ...(currencyCode === 'eth' ? { currencyCode, paymentMethod: 'credit_debit_card' } : {}),
    ...(baseCurrencyAmount !== undefined ? { baseCurrencyCode: 'usd', baseCurrencyAmount, lockAmount: true } : {}),
  });
};

const updateWidgetUrl = () => {
  clearTimeout(widgetTimer);
  widgetUrl.value = '';

  const url = createMoonpayWidgetUrl();

  widgetTimer = setTimeout(() => {
    if (!disposed) widgetUrl.value = url;
  });
};

/** Finish starting a single poll before handing it over to a newer checkout. */
async function startPollingMoonpay() {
  const current = checkout.value;
  if (!current || pollingStarting || stopPolling || disposed) return;
  pollingStarting = true;
  console.info('Moonpay: start polling to get user transactions');
  try {
    const stop = await createTransactionsPolling();
    if (checkout.value === current) stopPolling = stop;
    else stop();
  } catch {
    // The same checkout can retry when the user reopens it.
  } finally {
    pollingStarting = false;
    if (checkout.value && checkout.value !== current) void startPollingMoonpay();
  }
}

/** Retire the pending request and its poll together so neither can complete the next checkout. */
function resetCheckout() {
  checkout.value = null;
  console.info('Moonpay: stop polling');
  stopPolling?.();
  stopPolling = undefined;
  if (!disposed) updateWidgetUrl();
}

/** A fresh context starts only when the user opens checkout, not when an amount is edited. */
const beginCheckout = () => {
  if (!account.value || !internalWallet.isLoggedIn.value) return;
  if (!checkout.value || checkout.value.key !== checkoutKey.value) {
    if (checkout.value) resetCheckout();
    checkout.value = {
      key: checkoutKey.value,
      account: account.value.address,
      receiver: receiver.value,
      startedAt: Date.now(),
      knownIds: new Set(moonpayStore.transactions.map((item) => item.id)),
    };
  }
  void startPollingMoonpay();
};

watch(
  internalWallet.isLoggedIn,
  (isLoggedIn) => {
    if (!isLoggedIn) {
      setDialogVisibility(false);
      resetCheckout();
    }
  },
  { immediate: true }
);

watch(
  visibility,
  (isVisible) => {
    if (isVisible) beginCheckout();
    else if (checkout.value && checkout.value.key !== checkoutKey.value) resetCheckout();
  },
  { immediate: true }
);

watch([language, libraryTheme, checkoutKey], () => {
  const current = checkout.value;
  if (current && (current.account !== account.value?.address || current.receiver !== receiver.value)) {
    setDialogVisibility(false);
    resetCheckout();
    return;
  }
  // Never reset a visible provider checkout. Its completion is nevertheless revoked when the plan differs.
  if (visibility.value && current) return;
  if (current && current.key !== checkoutKey.value) resetCheckout();
  else if (!current && !moonpayStore.pollingTimestamp) updateWidgetUrl();
});

watch(lastCompletedTransaction, async (transaction, previous) => {
  if (!transaction || (previous && previous.id === transaction.id)) return;
  setDialogVisibility(false);
  resetCheckout();

  if (!props.autoPrepareBridge) {
    emit('completed', transaction);
    return;
  }

  await showNotification(MoonpayNotifications.Success);
  await prepareMoonpayTxForBridgeTransfer(transaction, true);
});

/** Copies the shown address; "Copied" stays until the address changes. */
async function copyAddressHint(): Promise<void> {
  try {
    await navigator.clipboard.writeText(shownAddressHint.value);
    addressHintCopied.value = true;
  } catch {
    addressHintCopied.value = false;
  }
}

watch(shownAddressHint, () => {
  addressHintCopied.value = false;
});

onMounted(() => {
  void withApi(async () => {
    initMoonpayApi();
    updateWidgetUrl();
  });
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(widgetTimer);
  resetCheckout();
});

defineExpose({
  widgetUrl,
});
</script>

<style scoped lang="scss">
.moonpay-dialog__address {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--s-color-base-content-secondary);
  span {
    flex-basis: 100%;
  }
  code {
    flex: 1 1 0;
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--s-color-base-content-primary);
  }
  button {
    min-height: 44px;
    padding: 8px 14px;
    border: 0;
    border-radius: var(--s-border-radius-small);
    background: var(--s-color-utility-body);
    box-shadow: var(--s-shadow-element);
    color: var(--s-color-action-text);
    font: inherit;
    cursor: pointer;
    &:focus-visible {
      outline: 2px solid var(--s-color-focus-ring, var(--s-color-theme-accent));
      outline-offset: 3px;
    }
  }
}
</style>
