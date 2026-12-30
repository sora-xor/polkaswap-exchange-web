<template>
  <transaction-details class="s-flex-column" :info-only="infoOnly">
    <info-line
      :label="t('orderBook.txDetails.orderType')"
      :label-tooltip="t('orderBook.tooltip.txDetails.orderType')"
      :value="isBuy ? t('orderBook.Buy') : t('orderBook.Sell')"
      :class="infoOnly && (isBuy ? 'limit-order-type--buy' : 'limit-order-type--sell')"
    ></info-line>
    <info-line
      :label="t('orderBook.txDetails.limitPrice')"
      :label-tooltip="t('orderBook.tooltip.txDetails.limit')"
      :asset-symbol="quoteAsset?.symbol"
      :value="quoteValue || toValue || '0'"
      is-formatted
    ></info-line>
    <info-line
      :label="t('orderBook.amount')"
      :label-tooltip="t('orderBook.tooltip.txDetails.amount')"
      :asset-symbol="baseAsset?.symbol"
      :value="baseValue || '0'"
      is-formatted
    ></info-line>
    <info-line
      v-if="locked"
      :label="t('assets.balance.locked')"
      :label-tooltip="t('orderBook.tooltip.txDetails.locked')"
      :value="locked.amount"
      :asset-symbol="locked.asset.symbol"
      :fiat-value="getFiatAmount(locked.amount, locked.asset)"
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
      :value="formatCodecNumber(networkFee)"
      :asset-symbol="XOR.symbol"
      :fiat-value="getFiatAmountByCodecString(networkFee)"
      is-formatted
    ></info-line>
  </transaction-details>
</template>

<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';

import TransactionDetails from '@/components/shared/TransactionDetails.vue';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useOrderBook } from '@/composables/useOrderBook';
import { useSwapAmounts } from '@/composables/useSwapAmounts';
import { useTranslation } from '@/composables/useTranslation';
import { ZeroStringValue } from '@/consts';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { MAX_TIMESTAMP as LIMIT_ORDER_LIFESPAN_MS } from '@/lib/substrate/sdk/orderBook/consts';
import { useWalletStore } from '@/stores/wallet';

const props = withDefaults(defineProps<{ infoOnly?: boolean; isMarketType?: boolean }>(), {
  infoOnly: true,
  isMarketType: false,
});

const { t, language } = useTranslation();
const { getFPNumber, formatCodecNumber, getFiatAmount, getFiatAmountByCodecString } = useFormattedAmount();
const { fromValue, toValue } = useSwapAmounts();
const walletStore = useWalletStore();
const { baseValue, quoteValue, side, baseAsset, quoteAsset } = useOrderBook();
const isBuy = computed(() => side.value === PriceVariant.Buy);
const networkFee = computed(() => {
  const operation = props.isMarketType ? Operation.Swap : Operation.OrderBookPlaceLimitOrder;
  return walletStore.networkFees?.[operation] ?? ZeroStringValue;
});

/** Keep the locked amount in natural units. A market buy can fill across several price levels. */
const locked = computed(() => {
  const base = baseAsset.value;
  const quote = quoteAsset.value;
  if (!base || !quote) return null;
  if (!isBuy.value) return { asset: base, amount: baseValue.value };

  const cost = props.isMarketType
    ? getFPNumber(fromValue.value, quote.decimals)
    : getFPNumber(baseValue.value).mul(getFPNumber(quoteValue.value));
  return { asset: quote, amount: cost.toString() };
});

const limitOrderExpiryDate = ref('');

/** Preview the same fixed 30-day lifespan that the SDK submits for limit orders. */
watchEffect((onCleanup) => {
  if (props.isMarketType) return;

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
</script>
