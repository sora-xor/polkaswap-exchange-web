<template>
  <transaction-details class="s-flex-column" :info-only="infoOnly">
    <info-line
      :label="t('orderBook.txDetails.orderType')"
      :label-tooltip="t('orderBook.tooltip.txDetails.orderType')"
      :value="sideText"
      :class="computedClass"
    ></info-line>
    <info-line
      :label="t('orderBook.txDetails.limitPrice')"
      :label-tooltip="t('orderBook.tooltip.txDetails.limit')"
      :asset-symbol="quoteSymbol"
      :value="quoteValue || toValue || '0'"
      is-formatted
    ></info-line>
    <info-line
      :label="t('orderBook.amount')"
      :label-tooltip="t('orderBook.tooltip.txDetails.amount')"
      :asset-symbol="baseSymbol"
      :value="baseValue || '0'"
      is-formatted
    ></info-line>
    <info-line
      :label="t(`assets.balance.locked`)"
      :label-tooltip="t('orderBook.tooltip.txDetails.locked')"
      :value="locked"
      :asset-symbol="lockedAssetSymbol"
      :fiat-value="getFiatAmountByCodecString(lockedCodec, lockedAsset)"
      is-formatted
    ></info-line>
    <info-line
      v-if="!isMarketType"
      :label="t('orderBook.txDetails.expiryDate')"
      :label-tooltip="t('orderBook.tooltip.txDetails.expiryDate')"
      :value="limitOrderExpiryDate"
    ></info-line>
    <info-line
      :label="t('networkFeeText')"
      :label-tooltip="t('networkFeeTooltipText')"
      :value="formattedNetworkFee"
      :asset-symbol="xorSymbol"
      :fiat-value="getFiatAmountByCodecString(networkFee)"
      is-formatted
    ></info-line>
  </transaction-details>
</template>

<script setup lang="ts">
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { Operation, type CodecString, type FPNumber, type NetworkFeesObject } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { MAX_TIMESTAMP as LIMIT_ORDER_LIFESPAN_MS } from '@/lib/substrate/sdk/orderBook/consts';
import TransactionDetails from '@/components/shared/TransactionDetails.vue';
import { computed, ref, watchEffect } from 'vue';

import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useSwapAmounts } from '@/composables/useSwapAmounts';
import { useOrderBook } from '@/composables/useOrderBook';
import { useTranslation } from '@/composables/useTranslation';
import { ZeroStringValue } from '@/consts';
import { useWalletStore } from '@/stores/wallet';

import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import WalletComponentInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';

const InfoLine = WalletComponentInfoLine;

const props = withDefaults(
  defineProps<{
    infoOnly?: boolean;
    isMarketType?: boolean;
  }>(),
  {
    infoOnly: true,
    isMarketType: false,
  }
);

const { t, language } = useTranslation();
const { getFPNumber, formatCodecNumber, getFiatAmountByCodecString } = useFormattedAmount();
const { fromValue, toValue } = useSwapAmounts();
const walletStore = useWalletStore();
const { baseValue, quoteValue, side, baseAsset, quoteAsset } = useOrderBook();
const networkFees = computed(() => (walletStore.networkFees as NetworkFeesObject) ?? ({} as NetworkFeesObject));

const xorSymbol = XOR.symbol;
const networkFeeOperation = computed(() => (props.isMarketType ? Operation.Swap : Operation.OrderBookPlaceLimitOrder));
const networkFee = computed<CodecString>(() => networkFees.value[networkFeeOperation.value] ?? ZeroStringValue);

const baseSymbol = computed(() => baseAsset.value.symbol);
const quoteSymbol = computed(() => quoteAsset.value.symbol);

const sideText = computed(() => (side.value === PriceVariant.Buy ? t('orderBook.Buy') : t('orderBook.Sell')));

/** A market buy spends the quoted input, which may span multiple price levels. */
const total = computed<FPNumber>(() =>
  props.isMarketType
    ? getFPNumber(fromValue.value, quoteAsset.value?.decimals)
    : getFPNumber(baseValue.value).mul(getFPNumber(quoteValue.value))
);
const isBuy = computed(() => side.value === PriceVariant.Buy);

const locked = computed(() => (isBuy.value ? total.value.toString() : baseValue.value));
const lockedAsset = computed(() => (isBuy.value ? quoteAsset.value : baseAsset.value));
const lockedCodec = computed(() => getFPNumber(locked.value, lockedAsset.value?.decimals).toCodecString());
const lockedAssetSymbol = computed(() => (isBuy.value ? quoteSymbol.value : baseSymbol.value));

const limitOrderExpiryDate = ref<Nullable<string>>(null);

/** Preview the same fixed 30-day lifespan that the SDK submits for limit orders. */
watchEffect((onCleanup) => {
  if (props.isMarketType) {
    limitOrderExpiryDate.value = null;
    return;
  }

  const formatter = new Intl.DateTimeFormat([language.value, 'en'], { dateStyle: 'long' });
  let timer: ReturnType<typeof setTimeout>;

  /** Refresh at midnight on the expiry date, accounting for daylight saving changes during the order's lifetime. */
  const refreshExpiry = () => {
    const expiry = Date.now() + LIMIT_ORDER_LIFESPAN_MS;
    limitOrderExpiryDate.value = formatter.format(expiry);
    const nextMidnight = new Date(expiry).setHours(24, 0, 0, 0);
    timer = setTimeout(refreshExpiry, nextMidnight - expiry);
  };

  refreshExpiry();
  onCleanup(() => clearTimeout(timer));
});

const formattedNetworkFee = computed(() => formatCodecNumber(networkFee.value));
const computedClass = computed(() => {
  if (!props.infoOnly) return undefined;
  return side.value === PriceVariant.Buy ? 'limit-order-type--buy' : 'limit-order-type--sell';
});
</script>
