<template>
  <div class="order-book order-books">
    <s-popover-panel
      popper-class="order-book-whitelist"
      trigger="click"
      v-model:show="visibleBookList"
      :visible-arrow="false"
    >
      <pair-list-popover @close="visibleBookList = false" />
      <template #reference>
        <div class="order-book-choose-pair">
          <div>{{ t('orderBook.tokenPair') }}</div>
          <div class="order-book-choose-btn">
            <div class="order-book-pair-name">
              <pair-token-logo :first-token="baseAsset" :second-token="quoteAsset" />
              <span v-if="baseAsset && quoteAsset">{{ `${baseSymbol}-${quoteSymbol}` }}</span>
            </div>
            <s-icon :name="icon" class="order-book-choose-btn-icon" size="24px" />
          </div>
          <div class="delimiter" />
          <div class="order-book-pair-data">
            <div class="order-book-pair-data-item">
              <span>{{ t('priceText') }}</span>
              <span class="order-book-pair-data-item__value order-book-fiat">
                <formatted-amount v-if="orderBookPrice != null" :value="orderBookPrice" />
                <market-unavailable v-else />
              </span>
            </div>
            <div class="order-book-pair-data-item">
              <span>{{ t('orderBook.change') }}</span>
              <span class="order-book-pair-data-item__value">
                <price-change v-if="orderBookPriceChange != null" :value="orderBookPriceChange" />
                <market-unavailable v-else />
              </span>
            </div>
            <div class="order-book-pair-data-item">
              <span>{{ t('orderBook.dayVolume') }}</span>
              <span class="order-book-pair-data-item__value">
                <formatted-amount :value="orderBookVolume" is-fiat-value />
              </span>
            </div>
          </div>
        </div>
      </template>
    </s-popover-panel>

    <s-tabs class="order-book__tab" v-model="limitOrderType" type="rounded" @click="setTokens">
      <s-tab name="limit">
        <span>{{ t('orderBook.limit') }}</span>
        <s-tooltip border-radius="mini" :content="t('orderBook.tooltip.limitOrder')" placement="top" tabindex="-1">
          <s-icon name="info-16" size="14px" />
        </s-tooltip>
      </s-tab>
      <s-tab name="market" :disabled="marketOptionDisabled">
        <span>{{ t('orderBook.market') }}</span>
        <s-tooltip border-radius="mini" :content="t('orderBook.tooltip.marketOrder')" placement="top" tabindex="-1">
          <s-icon name="info-16" size="14px" />
        </s-tooltip>
      </s-tab>
    </s-tabs>

    <token-input
      :balance="isLoggedIn ? getTokenBalance(quoteAsset) : null"
      :is-max-available="false"
      :title="t('priceText')"
      :token="quoteAsset"
      :model-value="quoteValue"
      :disabled="isMarketType"
      @update:model-value="handleInputFieldQuote"
      class="order-book-input"
    />

    <token-input
      :balance="isLoggedIn ? getTokenBalance(baseAsset) : null"
      :is-max-available="isMaxAmountAvailable"
      :with-slider="isSliderAvailable"
      :title="t('orderBook.amount')"
      :token="baseAsset"
      :model-value="baseValue"
      :slider-value="amountSliderValue"
      @slide="handleSlideInputChange"
      @update:model-value="handleInputFieldBase"
      @max="handleMaxValue"
      class="order-book-input s-input--with-slider"
    />

    <div class="order-book-total">
      <info-line class="total-line" :label="t(`orderBook.${side}`)" :value="formattedAmountAtPrice" />
      <info-line class="total-line" :label="t('orderBook.total')" :value="formattedTotal" :asset-symbol="quoteSymbol" />
    </div>

    <s-popover-panel popper-class="book-validation__popover" trigger="hover" :visible-arrow="false">
      <div v-if="isLoggedIn && validationError" class="book-validation">
        <div class="book-validation__disclaimer">
          <h4 class="book-validation__disclaimer-header">
            {{ t(`orderBook.error.${validationError.key}.reason`) }}
          </h4>
          <p class="book-validation__disclaimer-paragraph">
            {{ t(`orderBook.error.${validationError.key}.reading`, validationError.params) }}
          </p>
          <div class="book-validation__disclaimer-warning icon">
            <s-icon name="notifications-alert-triangle-24" size="28px" />
          </div>
        </div>
      </div>
      <template #reference>
        <s-button
          type="primary"
          class="btn s-typography-button--medium"
          :class="{ 'buy-btn': isLoggedIn && isBuySide, 'order-book-connect-btn': !isLoggedIn && !buttonDisabled }"
          :disabled="buttonDisabled || submitting"
          @click="handleOrderPlacement"
        >
          <template v-if="bookStopped">{{ t('orderBook.stop') }}</template>
          <error v-else-if="userReachedSpotLimit || userReachedOwnLimit" />
          <template v-else-if="!isLoggedIn">{{ t('connectWalletText') }}</template>
          <template v-else-if="!canTradePair">{{ t('orderBook.stop') }}</template>
          <template v-else-if="isLimitOrder && isInvalidPrice">{{ t('orderBook.setPrice') }}</template>
          <error v-else-if="isBalanceLessThanStepSize" />
          <template v-else-if="isZeroAmount">{{ t('orderBook.enterAmount') }}</template>
          <error v-else-if="validationError || (isMarketType && !marketQuotePrice)" />
          <template v-else-if="isInsufficientXorForFee">
            {{ t('insufficientBalanceText', { tokenSymbol: xor?.symbol }) }}
          </template>
          <template v-else-if="isInsufficientBalance">
            {{ t('insufficientBalanceText', { tokenSymbol: tokenFrom?.symbol }) }}
          </template>
          <error v-else-if="buttonDisabled" />
          <template v-else>{{ t(`orderBook.${side}`, { asset: baseSymbol }) }}</template>
        </s-button>
      </template>
    </s-popover-panel>

    <place-transaction-details
      v-if="areTokensSelected && !hasZeroAmount && !validationError"
      class="info-line-container"
      :info-only="false"
      :is-market-type="isMarketType"
    />

    <place-confirm
      v-model:visible="confirmDialogVisible"
      :is-insufficient-balance="buttonDisabled || submitting"
      :is-buy-side="isBuySide"
      :is-market-type="isMarketType"
      @confirm="placeOrder"
    />
  </div>
</template>

<script setup lang="ts">
import MarketUnavailable from '@/shared/ui/MarketUnavailable.vue';
import { PriceVariant, OrderBookStatus } from '@/lib/substrate/liquidity-proxy';
import { LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { FPNumber, Operation } from '@/lib/substrate/sdk';
import { DexId } from '@/lib/substrate/sdk/dex/consts';
import PlaceConfirm from '@/features/misc/components/order-book/Dialogs/PlaceOrder.vue';
import PairListPopover from '@/features/misc/components/order-book/Popovers/PairListPopover.vue';
import PlaceTransactionDetails from '@/features/misc/components/order-book/TransactionDetails.vue';
import Error from '@/features/misc/components/order-book/common/ErrorButton.vue';
import {
  calculateOrderBookSliderAmount,
  calculateOrderBookSliderPercent,
  doesOrderBookPriceExceedSpread,
  formatOrderBookInputValue,
  isOrderBookAmountOutOfBounds,
  isOrderBookPriceUnique,
} from '@/features/misc/components/order-book/form';
import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';
import PriceChange from '@/components/shared/PriceChange.vue';
import TokenInput from '@/components/shared/Input/TokenInput.vue';
import { api } from '@/lib/soraneo-wallet/src/api';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import InfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { LimitOrderType, ZeroStringValue } from '@/consts';
import { useConfirmDialog } from '@/composables/useConfirmDialog';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
import { useNotification } from '@/composables/useNotification';
import { useInternalConnect } from '@/composables/useInternalConnect';
import { useOrderBook } from '@/composables/useOrderBook';
import { useOrderBookUserOrders } from '@/composables/useOrderBookUserOrders';
import { useOrderBookManagement } from '@/composables/useOrderBookManagement';
import { hasHistoryBackPrefix } from '@/shared/navigation/history';
import { useSwapAmounts } from '@/composables/useSwapAmounts';
import { useTransaction } from '@/composables/useTransaction';
import { useTranslation } from '@/composables/useTranslation';
import { useSettingsStore } from '@/stores/settings';
import { useSwapStore } from '@/stores/swap';
import { useAssetsStore } from '@/stores/assets';
import { useWalletStore } from '@/stores/wallet';
import { AppError } from '@/util';
import {
  asZeroValue,
  getAssetBalance as getTokenBalance,
  getMaxValue,
  hasInsufficientBalance,
  hasInsufficientXorForFee,
  isMaxButtonAvailable,
} from '@/utils';
import { MAX_ORDERS_PER_SIDE, MAX_ORDERS_PER_USER } from '@/utils/orderBook';

const {
  tokenFrom,
  tokenTo,
  fromValue,
  toValue,
  areTokensSelected: swapTokensSelected,
  setTokenFromAddress,
  setTokenToAddress,
  setFromValue,
  setToValue,
} = useSwapAmounts();

const swapStore = useSwapStore();
const assetsStore = useAssetsStore();
const { t } = useTranslation();
const { confirmDialogVisible, confirmOrExecute } = useConfirmDialog();
const { isLoggedIn, connectSoraWallet } = useInternalConnect();
const { getFPNumber } = useFormattedAmount();
const { withNotifications } = useTransaction();
const {
  baseAsset,
  quoteAsset,
  asks,
  bids,
  dexId,
  baseValue,
  quoteValue,
  amountPrecision,
  bookPrecision,
  limitOrderType,
  side,
  amountSliderValue,
  baseAssetAddress,
  currentOrderBook,
  orderBookStats,
} = useOrderBook();
const { userLimitOrders } = useOrderBookUserOrders();
const { updateBalanceSubscription, updateOrderBooksStats } = useOrderBookManagement();

const { showAppAlert } = useNotification();
const isSwapBackNavigation = computed(() => hasHistoryBackPrefix('/swap'));
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();
const slippageTolerance = computed(() => settingsStore.slippageTolerance);
const xor = computed(() => assetsStore.xor);

const visibleBookList = ref(false);
const limitForSinglePriceReached = ref(false);
const submitting = ref(false);
const marketQuotePrice = ref('');
const prevSwapFromAddress = ref('');
const prevSwapToAddress = ref('');

const isMarketType = computed(() => limitOrderType.value === LimitOrderType.market);
const networkFeeOperation = computed(() => (isMarketType.value ? Operation.Swap : Operation.OrderBookPlaceLimitOrder));
const networkFee = computed(() => settingsStore.networkFees?.[networkFeeOperation.value] ?? ZeroStringValue);

const availableBalance = computed(() =>
  baseAsset.value ? getMaxValue(baseAsset.value, networkFee.value) : ZeroStringValue
);
const isSliderAvailable = computed(() => new FPNumber(availableBalance.value).isGtZero());
const isBalanceLessThanStepSize = computed(() => {
  const book = currentOrderBook.value;
  return (
    !!book &&
    !amountPrecision.value &&
    baseValue.value === '0' &&
    !isBuySide.value &&
    new FPNumber(availableBalance.value).lt(book.stepLotSize)
  );
});

const formattedAmountAtPrice = computed(() => {
  if (!(baseValue.value && quoteValue.value)) return '';

  const priceDecimals = isMarketType.value ? quoteAsset.value?.decimals : bookPrecision.value;
  return t('orderBook.tradingPair.total', {
    amount: getFPNumber(baseValue.value).toLocaleString(amountPrecision.value),
    symbol: baseSymbol.value,
    amount2: getFPNumber(quoteValue.value).toLocaleString(priceDecimals),
    symbol2: quoteSymbol.value,
  });
});

/** A weighted market price is for display only. The quote supplies the actual trade total. */
const orderTotal = computed(() =>
  isMarketType.value
    ? getFPNumber(isBuySide.value ? fromValue.value : toValue.value, quoteAsset.value?.decimals)
    : getFPNumber(baseValue.value).mul(getFPNumber(quoteValue.value))
);
const formattedTotal = computed(() => orderTotal.value.toLocaleString(quoteAsset.value?.decimals));

const isLimitOrder = computed(() => limitOrderType.value === LimitOrderType.limit);
const baseAddress = computed(() => baseAsset.value?.address);
const quoteAddress = computed(() => quoteAsset.value?.address);
const areTokensSelected = computed(() => Boolean(baseAddress.value && quoteAddress.value));
const canTradePair = computed(() => areTokensSelected.value && settingsStore.nodeIsConnected);
const baseSymbol = computed(() => baseAsset.value?.symbol ?? '');
const quoteSymbol = computed(() => quoteAsset.value?.symbol ?? '');

const orderBookStatus = computed(() => currentOrderBook.value?.status ?? OrderBookStatus.Stop);
const bookStopped = computed(
  () => ![OrderBookStatus.Trade, OrderBookStatus.PlaceAndCancel].includes(orderBookStatus.value)
);
const isBuySide = computed(() => side.value === PriceVariant.Buy);

const maxPossibleAmount = computed(() => {
  const orderBook = currentOrderBook.value;
  if (!orderBook) return FPNumber.ZERO;

  const { maxLotSize } = orderBook;
  if (isBuySide.value) return maxLotSize;
  const max = FPNumber.fromNatural(availableBalance.value, amountPrecision.value);
  return FPNumber.lte(max, maxLotSize) ? max : maxLotSize;
});

const userReachedSpotLimit = computed(() => {
  if (isMarketType.value || !quoteValue.value) return false;
  const levels = isBuySide.value ? bids.value : asks.value;
  return (
    levels.length >= MAX_ORDERS_PER_SIDE &&
    (limitForSinglePriceReached.value || isOrderBookPriceUnique(levels, quoteValue.value))
  );
});

const userReachedOwnLimit = computed(() => {
  if (isMarketType.value) return false;
  return userLimitOrders.value?.length === MAX_ORDERS_PER_USER;
});

const preparedForSwap = computed(() => isLoggedIn.value && swapTokensSelected.value);

const isInsufficientXorForFee = computed(() => hasInsufficientXorForFee(xor.value, networkFee.value));

const isInsufficientBalance = computed(() => {
  const token = tokenFrom.value;
  if (!token) return false;

  let value = isBuySide.value ? orderTotal.value.toString() : baseValue.value;
  if (isBuySide.value && isMarketType.value && tokenTo.value && marketQuotePrice.value) {
    const maximum = api.swap.getMinMaxValue(
      token,
      tokenTo.value,
      fromValue.value,
      toValue.value,
      true,
      slippageTolerance.value
    );
    value = FPNumber.fromCodecValue(maximum, token.decimals).toString();
  }

  return preparedForSwap.value && hasInsufficientBalance(token, value, networkFee.value);
});

const isZeroAmount = computed(() => asZeroValue(baseValue.value));
const isInvalidPrice = computed(() => {
  const price = new FPNumber(quoteValue.value || '0');
  return !price.isFinity() || !price.isGtZero();
});
const hasZeroAmount = computed(() => isZeroAmount.value || isInvalidPrice.value);

const orderBookPrice = computed(() => {
  const price = orderBookStats.value?.price;
  return price?.toLocaleString(bookPrecision.value) ?? null;
});

const orderBookPriceChange = computed(() => (orderBookStats.value?.price ? orderBookStats.value.priceChange : null));
const orderBookVolume = computed(() => (orderBookStats.value?.volume ?? FPNumber.ZERO).toLocaleString());
const marketOptionDisabled = computed(() => orderBookStatus.value === OrderBookStatus.PlaceAndCancel);

const priceExceedsSpread = computed(
  () =>
    marketOptionDisabled.value &&
    doesOrderBookPriceExceedSpread({
      asks: asks.value,
      bids: bids.value,
      quoteValue: quoteValue.value,
      side: side.value,
    })
);
const matchesPriceTick = computed(() => {
  const tick = currentOrderBook.value?.tickSize;
  return !!tick && !!quoteValue.value && new FPNumber(quoteValue.value).isZeroMod(tick);
});
const isOutOfAmountBounds = computed(() => isOrderBookAmountOutOfBounds(currentOrderBook.value, baseValue.value));

const icon = computed(() =>
  visibleBookList.value ? 'arrows-circle-chevron-top-24' : 'arrows-circle-chevron-bottom-24'
);

const handleSlideInputChange = (percent: string) => {
  const value = calculateOrderBookSliderAmount(percent, maxPossibleAmount.value, amountPrecision.value);

  handleInputFieldBase(value.isZero() ? '' : value.toString());
};

const handleInputFieldQuote = (preciseValue: string) => {
  quoteValue.value = formatOrderBookInputValue(preciseValue, bookPrecision.value);
};

/** Withdraws both the displayed price and the exact amounts used by the swap call. */
const clearMarketQuote = () => {
  marketQuotePrice.value = '';
  quoteValue.value = '';
  setFromValue('');
  setToValue('');
};

const handleInputFieldBase = (preciseValue: string) => {
  const value = formatOrderBookInputValue(preciseValue, amountPrecision.value);
  baseValue.value = value;
  amountSliderValue.value = calculateOrderBookSliderPercent(value, maxPossibleAmount.value);
};

const prepareValuesForSwap = (total: FPNumber) => {
  if (!swapTokensSelected.value || asZeroValue(baseValue.value)) return;

  const from = isBuySide.value ? total.toString() : baseValue.value;
  const to = isBuySide.value ? baseValue.value : total.toString();

  setFromValue(from);
  setToValue(to);
  quoteValue.value = marketQuotePrice.value;
  swapStore.setLiquiditySource(LiquiditySourceTypes.OrderBook);
  swapStore.selectDexId(dexId.value);
};

const resetValues = (success?: boolean) => {
  baseValue.value = '';
  quoteValue.value = '';

  if (!success) {
    limitOrderType.value = LimitOrderType.limit;
  }
};

const handleMaxValue = () => {
  handleInputFieldBase(maxPossibleAmount.value.toString());
};

// A fresh object identifies each price level, including a return to the same pair after a reconnect.
const priceLevel = computed(() => {
  const base = baseAddress.value;
  const quote = quoteAddress.value;
  if (
    !isLimitOrder.value ||
    isInvalidPrice.value ||
    !base ||
    !quote ||
    !settingsStore.nodeIsConnected ||
    bookStopped.value
  )
    return null;
  return {
    base,
    quote,
    price: quoteValue.value,
    side: side.value,
    dex: dexId.value,
    network: walletStore.soraNetwork,
    status: orderBookStatus.value,
  };
});
let capacityRequest = 0;

/** Only the latest read of this price level may update the form. Submission always checks it again. */
async function singlePriceReachedLimit() {
  const level = priceLevel.value;
  if (!level) return false;
  const request = ++capacityRequest;
  const reached = !(await api.orderBook.isOrderPlaceable(level.base, level.quote, level.side, level.price));
  if (request === capacityRequest && level === priceLevel.value) limitForSinglePriceReached.value = reached;
  return reached;
}

watch(
  priceLevel,
  () => {
    limitForSinglePriceReached.value = false;
  },
  { flush: 'sync' }
);
watch(
  [priceLevel, baseValue, userLimitOrders],
  async () => {
    // A failed preview cannot establish capacity. The confirmation read must still succeed.
    await singlePriceReachedLimit().catch(() => undefined);
  },
  { deep: true }
);

/** Give a new market quote time to arrive before displaying the unavailable message. */
const quoteDelayed = ref(false);
watch(
  [isMarketType, baseValue, marketQuotePrice],
  ([market, amount, price], _, onCleanup) => {
    quoteDelayed.value = false;
    if (!market || price || asZeroValue(amount)) return;
    const timer = setTimeout(() => {
      quoteDelayed.value = true;
    }, 300);
    onCleanup(() => clearTimeout(timer));
  },
  { immediate: true }
);

/** Derive the tooltip from the current order, so an old RPC response cannot restore stale text. */
const validationError = computed(() => {
  const book = currentOrderBook.value;
  if (!book || bookStopped.value || !areTokensSelected.value) return null;
  if (isLimitOrder.value) {
    if (limitForSinglePriceReached.value) return { key: 'singlePriceLimit' };
    if (userReachedOwnLimit.value) return { key: 'accountLimit' };
    if (userReachedSpotLimit.value) return { key: 'spotLimit' };
    if (baseValue.value && !matchesPriceTick.value)
      return { key: 'multipleOf', params: { value: book.tickSize.toString() } };
  } else if (quoteDelayed.value && !marketQuotePrice.value) return { key: 'marketNotAvailable' };

  if (priceExceedsSpread.value) return { key: 'exceedsSpread' };
  if ((!isZeroAmount.value && isOutOfAmountBounds.value && quoteValue.value) || isBalanceLessThanStepSize.value) {
    return {
      key: 'outOfBounds',
      params: {
        max: `${book.maxLotSize.toLocaleString()} ${baseSymbol.value}`,
        min: `${book.minLotSize.toLocaleString()} ${baseSymbol.value}`,
      },
    };
  }
  return null;
});

/** Keep the accepted amounts, market settings and wallet identity stable through wallet preparation. */
const draftKey = computed(() =>
  JSON.stringify([
    walletStore.address,
    walletStore.soraNetwork,
    dexId.value,
    baseAddress.value,
    quoteAddress.value,
    side.value,
    limitOrderType.value,
    baseValue.value,
    isLimitOrder.value ? quoteValue.value : '',
  ])
);
const orderKey = computed(() =>
  JSON.stringify([
    draftKey.value,
    networkFee.value,
    ...(isMarketType.value
      ? [tokenFrom.value?.address, tokenTo.value?.address, fromValue.value, toValue.value, slippageTolerance.value]
      : []),
  ])
);
let reviewedOrder = '';

const handleOrderPlacement = async () => {
  if (!isLoggedIn.value) {
    connectSoraWallet();
    return;
  }

  if (buttonDisabled.value || submitting.value) return;
  reviewedOrder = orderKey.value;
  await confirmOrExecute(placeOrder);
};

/** Recheck the actual assets immediately before calling the wallet. */
function submitOrder() {
  if (isMarketType.value) {
    const from = tokenFrom.value;
    const to = tokenTo.value;
    if (!from || !to) throw new AppError({ key: 'ux.swap.status.reviewChanged' });
    return api.swap.execute(
      from,
      to,
      fromValue.value,
      toValue.value,
      slippageTolerance.value,
      isBuySide.value,
      LiquiditySourceTypes.OrderBook,
      dexId.value
    );
  }
  const base = baseAsset.value;
  const quote = quoteAsset.value;
  if (!base || !quote) throw new AppError({ key: 'ux.swap.status.reviewChanged' });
  return api.orderBook.placeLimitOrder(base, quote, quoteValue.value, baseValue.value, side.value);
}

const placeOrder = async () => {
  if (submitting.value || buttonDisabled.value || !isLoggedIn.value || !reviewedOrder) return;
  submitting.value = true;
  try {
    const level = priceLevel.value;
    const isLimitReached = await singlePriceReachedLimit();
    if (!reviewedOrder) return;
    if (orderKey.value !== reviewedOrder || level !== priceLevel.value) {
      showAppAlert(t('ux.swap.status.reviewChanged'), t('errorText'));
      return;
    }
    if (isLimitReached) {
      showAppAlert(t('orderBook.error.singlePriceLimit.reading'), t('errorText'));
      return;
    }

    await withNotifications(async () => {
      if (orderKey.value !== reviewedOrder || level !== priceLevel.value || buttonDisabled.value || !isLoggedIn.value)
        throw new AppError({ key: 'ux.swap.status.reviewChanged' });
      const submittedDraft = draftKey.value;
      await submitOrder();
      if (reviewedOrder && draftKey.value === submittedDraft) resetValues(true);
    });
  } finally {
    submitting.value = false;
    reviewedOrder = '';
  }
};

const setTokens = () => {
  if (!baseAsset.value || !quoteAsset.value) return;

  const { address: base } = baseAsset.value;
  const { address: quote } = quoteAsset.value;
  setTokenFromAddress(isBuySide.value ? quote : base);
  setTokenToAddress(isBuySide.value ? base : quote);
};

watch([side, baseAssetAddress], ([, address], [previousSide, previousAddress]) => {
  updateBalanceSubscription();
  setTokens();
  if (previousAddress && previousAddress !== address) amountSliderValue.value = 0;
  if (previousSide !== side.value && currentOrderBook.value?.maxLotSize.gt(new FPNumber(availableBalance.value))) {
    handleInputFieldBase('');
  }
});

watch([baseAsset, quoteAsset], setTokens);

// The live quote belongs to exactly one amount, pair and direction. Discard it before the next read.
const stopMarketQuote = watch(
  [
    isMarketType,
    baseValue,
    isBuySide,
    dexId,
    baseAddress,
    quoteAddress,
    () => tokenFrom.value?.address,
    () => tokenTo.value?.address,
    () => walletStore.soraNetwork,
    () => settingsStore.nodeIsConnected,
    orderBookStatus,
  ],
  ([market, base, buying, dex, baseAddress, quoteAddress, input, output], [wasMarket], onCleanup) => {
    if (!market && !wasMarket) return;
    clearMarketQuote();
    if (
      !market ||
      asZeroValue(base) ||
      !input ||
      !output ||
      !settingsStore.nodeIsConnected ||
      orderBookStatus.value !== OrderBookStatus.Trade
    )
      return;
    if (input !== (buying ? quoteAddress : baseAddress) || output !== (buying ? baseAddress : quoteAddress)) return;
    const sources = [LiquiditySourceTypes.OrderBook];
    const stream = api.swap.getSwapQuoteObservable(input, output, sources, dex);
    if (!stream) return;

    const subscription = stream.subscribe({
      next: ({ quote, isAvailable }) => {
        try {
          if (!isAvailable) return clearMarketQuote();
          const {
            result: { amount },
          } = quote(input, output, base, buying, sources);
          const total = FPNumber.fromCodecValue(amount, quoteAsset.value?.decimals);
          if (!total.isFinity() || !total.gt(FPNumber.ZERO)) return clearMarketQuote();
          marketQuotePrice.value = total.div(new FPNumber(base)).toString();
          prepareValuesForSwap(total);
        } catch {
          clearMarketQuote();
        }
      },
      error: clearMarketQuote,
      complete: clearMarketQuote,
    });
    onCleanup(() => subscription.unsubscribe());
  },
  { flush: 'sync', immediate: true }
);

watch(visibleBookList, (value) => {
  resetValues();
  if (value) {
    updateOrderBooksStats();
  }
});

onMounted(() => {
  updateBalanceSubscription();

  if (isSwapBackNavigation.value && tokenFrom.value?.address && tokenTo.value?.address) {
    prevSwapFromAddress.value = tokenFrom.value.address;
    prevSwapToAddress.value = tokenTo.value.address;
  }
  setTokens();
});

onBeforeUnmount(() => {
  stopMarketQuote();
  capacityRequest++;
  reviewedOrder = '';
  updateBalanceSubscription(true);

  if (prevSwapFromAddress.value && prevSwapToAddress.value) {
    setTokenFromAddress(prevSwapFromAddress.value);
    setTokenToAddress(prevSwapToAddress.value);
  } else {
    setTokenFromAddress(xor.value?.address ?? '');
    setTokenToAddress('');
  }

  setFromValue('');
  setToValue('');
  quoteValue.value = '';
  baseValue.value = '';
  swapStore.setLiquiditySource(LiquiditySourceTypes.Default);
  swapStore.selectDexId(DexId.XOR);
  side.value = PriceVariant.Buy;
  amountSliderValue.value = 0;
  limitOrderType.value = LimitOrderType.limit;
});
const buttonDisabled = computed(() => {
  if (bookStopped.value || limitForSinglePriceReached.value || userReachedSpotLimit.value || userReachedOwnLimit.value)
    return true;
  if (!isLoggedIn.value) return false;
  if (!canTradePair.value || hasZeroAmount.value || isOutOfAmountBounds.value) return true;
  if (
    isLimitOrder.value
      ? !matchesPriceTick.value || priceExceedsSpread.value
      : marketOptionDisabled.value || !marketQuotePrice.value
  )
    return true;
  return isInsufficientXorForFee.value || isInsufficientBalance.value;
});
const isMaxAmountAvailable = computed(() => {
  if (!baseAsset.value || !quoteAsset.value || !xor.value) return false;

  return isLoggedIn.value && isMaxButtonAvailable(baseAsset.value, baseValue.value, networkFee.value, xor.value, true);
});
</script>

<style lang="scss">
.book-validation {
  // override popover styles
  &__popover {
    width: 450px;
    background-color: var(--s-color-utility-body);
    border-radius: $basic-spacing;
    color: var(--s-color-base-content-primary);
    border: none;
    padding: 0 !important;
    word-break: normal !important;
    font-size: var(--s-font-size-small);
  }

  &__disclaimer {
    width: 100%;
    background-color: var(--s-color-base-background);
    border-radius: var(--s-border-radius-small);
    box-shadow: var(--s-shadow-dialog);
    padding: 20px $basic-spacing;
    position: relative;
    &-header {
      font-weight: 500;
      margin-bottom: 10px;
      width: 75%;
      text-align: left;
    }
    &-paragraph {
      color: var(--s-color-base-content-secondary);
      width: 75%;
      text-align: left;
    }
    &-warning.icon {
      position: absolute;
      background-color: #479aef;
      border: 2.25257px solid #f7f3f4;
      box-shadow: var(--s-shadow-element-pressed);
      top: 20px;
      right: 20px;
      border-radius: 50%;
      color: #fff;
      width: 46px;
      height: 46px;
      .s-icon-notifications-alert-triangle-24 {
        display: block;
        color: #fff;
        margin-top: 5px;
        margin-left: 7px;
      }
    }
  }
}

.order-book {
  @include custom-tabs;

  &__tab {
    margin-bottom: $inner-spacing-mini;
  }

  .s-tabs.s-rounded .el-tabs__nav-wrap .el-tabs__item {
    &:not(.is-active).is-disabled {
      color: var(--s-color-base-content-secondary);
    }
    &.is-disabled {
      cursor: not-allowed;
    }

    text-transform: uppercase;
  }

  &-input {
    margin-bottom: $inner-spacing-mini;

    // overwrite select-button styles
    button.el-button.neumorphic.s-tertiary:focus:not(:active) {
      outline: none;
    }

    button.el-button.el-button--select-token.token-select-button--token {
      &:hover,
      &:focus {
        box-shadow: var(--neu-button-tertiary-box-shadow);
        cursor: initial;
        outline: none;
      }
    }
  }

  .btn {
    width: 100%;

    &.is-disabled,
    &:disabled {
      background-color: var(--s-color-utility-body) !important;
      color: var(--s-color-base-content-tertiary) !important;
      border-color: var(--s-color-base-background) !important;
      box-shadow: var(--s-shadow-element-pressed) !important;
      opacity: 1;
    }
  }

  .buy-btn {
    width: 100%;
    background-color: #34ad87 !important;
  }

  .buy-btn.is-disabled,
  .buy-btn:disabled {
    background-color: var(--s-color-utility-body) !important;
  }
}

.order-book-whitelist.el-popover {
  @include popper-content;
  padding: $inner-spacing-mini 0;
  border: 1px solid color-mix(in srgb, var(--s-color-control-border) 55%, var(--s-color-base-border-secondary));
  border-radius: var(--s-border-radius-small);
}

.set-widget {
  .el-loading-mask {
    border-radius: 20px;
  }
}

.order-book-choose-pair {
  width: 100%;
  background: var(--s-color-base-background);
  box-shadow: var(--s-shadow-element);
  border-radius: var(--s-border-radius-small);
  margin-bottom: $inner-spacing-mini;
  padding: 10px $basic-spacing;

  &:hover {
    cursor: pointer;
  }
}

.book-inform-icon-btn {
  margin-left: $inner-spacing-mini;
}
</style>

<style lang="scss" scoped>
.order-book {
  padding: 4px $basic-spacing var(--s-size-small);

  &-choose-btn {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 6px;

    &-icon {
      color: var(--s-color-base-content-secondary);
      font-size: 24px;
      line-height: 24px;
      filter: drop-shadow(1px 1px 5px rgba(0, 0, 0, 0.01)) drop-shadow(-1px -1px 5px rgba(0, 0, 0, 0.01));

      &:hover {
        cursor: pointer;
      }
    }
  }

  &-pair-name {
    display: flex;
    align-items: center;
    font-size: 20px;
    font-weight: 700;
  }

  &-pair-data {
    display: flex;
    color: var(--s-color-base-content-secondary);

    &-item {
      display: flex;
      flex-direction: column;
      margin-right: 42px;

      > span {
        text-transform: capitalize;
      }

      &__value {
        font-size: var(--s-font-size-small);
      }
    }
  }

  &-fiat {
    color: var(--s-color-fiat-value);
    line-height: var(--s-line-height-medium);
    letter-spacing: var(--s-letter-spacing-small);
  }

  .order-book {
    &-total {
      display: flex;
      flex-direction: column;
      .total-line {
        border-bottom: none;
        &:last-child {
          margin-bottom: 4px;
        }
      }
    }
  }

  .delimiter {
    background: var(--s-color-base-border-secondary);
    margin: $inner-spacing-mini 0;
    height: 1px;
    width: 100%;
  }
}

.s-tabs.order-book__tab.el-tabs {
  i.s-icon-info-16 {
    margin-left: 6px;
  }
}
</style>
