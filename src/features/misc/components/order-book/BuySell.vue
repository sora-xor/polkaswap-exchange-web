<template>
  <div class="order-book order-books">
    <s-popover-panel
      popper-class="order-book-whitelist"
      trigger="click"
      v-model:show="visibleBookList"
      :visible-arrow="false"
    >
      <pair-list-popover @close="toggleBookList" />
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

    <s-tabs class="order-book__tab" v-model="limitOrderType" type="rounded" @click="handleTabClick">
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
      :disabled="isPriceInputDisabled"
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
      <div v-if="shouldErrorTooltipBeShown" class="book-validation">
        <div class="book-validation__disclaimer">
          <h4 class="book-validation__disclaimer-header">
            {{ reason }}
          </h4>
          <p class="book-validation__disclaimer-paragraph">
            {{ reading }}
          </p>
          <div class="book-validation__disclaimer-warning icon">
            <s-icon name="notifications-alert-triangle-24" size="28px" />
          </div>
        </div>
      </div>
      <template #reference>
        <s-button
          v-if="buttonDisabled"
          type="primary"
          class="btn s-typography-button--medium"
          :class="computedBtnClass"
          :disabled="buttonDisabled"
          @click="handleOrderPlacement"
        >
          <template v-if="bookStopped">
            {{ t('orderBook.stop') }}
          </template>
          <template v-else-if="userReachedSpotLimit || userReachedOwnLimit">
            <error />
          </template>
          <template v-else-if="isLimitOrder && isInvalidPrice">{{ t('orderBook.setPrice') }}</template>
          <template v-else-if="isBalanceLessThanStepSize">
            <error />
          </template>
          <template v-else-if="isLimitOrder && (!baseValue || isZeroAmount)">
            {{ t('orderBook.enterAmount') }}
          </template>
          <template v-else-if="isLimitOrder && !isPriceBeyondPrecision">
            <error />
          </template>
          <template v-else-if="isLimitOrder && isPlaceAndCancelMode && priceExceedsSpread">
            <error />
          </template>
          <template v-else-if="isLimitOrder && limitForSinglePriceReached">
            <error />
          </template>
          <template v-else-if="!isLimitOrder && isZeroAmount">
            {{ t('orderBook.enterAmount') }}
          </template>
          <template v-else-if="!isLimitOrder && !marketQuotePrice">
            <error />
          </template>
          <template v-else-if="isOutOfAmountBounds">
            <error />
          </template>
          <template v-else-if="isInsufficientXorForFee">
            {{ t('insufficientBalanceText', { tokenSymbol: xor?.symbol }) }}
          </template>
          <template v-else-if="isInsufficientBalance">
            {{ t('insufficientBalanceText', { tokenSymbol: tokenFrom?.symbol }) }}
          </template>
        </s-button>
        <s-button
          v-else
          type="primary"
          :disabled="submitting"
          class="btn s-typography-button--medium"
          :class="[computedBtnClass, { 'order-book-connect-btn': !isLoggedIn }]"
          @click="handleOrderPlacement"
        >
          <template v-if="!isLoggedIn">
            {{ t('connectWalletText') }}
          </template>
          <template v-else-if="isBuySide">
            {{ t('orderBook.Buy', { asset: baseAsset?.symbol }) }}
          </template>
          <template v-else>
            {{ t('orderBook.Sell', { asset: baseAsset?.symbol }) }}
          </template>
        </s-button>
      </template>
    </s-popover-panel>

    <place-transaction-details
      v-if="areTokensSelected && !hasZeroAmount && !hasExplainableError"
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
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { LimitOrderType, PageNames, ZeroStringValue } from '@/consts';
import { useConfirmDialog } from '@/composables/useConfirmDialog';
import { useFormattedAmount } from '@/composables/useFormattedAmount';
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
import type { OrderBookStats } from '@/types/orderBook';
import {
  asZeroValue,
  delay,
  getAssetBalance,
  getMaxValue,
  hasInsufficientBalance,
  hasInsufficientXorForFee,
  isMaxButtonAvailable,
} from '@/utils';
import { MAX_ORDERS_PER_SIDE, MAX_ORDERS_PER_USER } from '@/utils/orderBook';

import type { OrderBook, OrderBookPriceVolume } from '@/lib/substrate/liquidity-proxy';
import type { CodecString, NetworkFeesObject } from '@/lib/substrate/sdk';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';
import type { LimitOrder } from '@/lib/substrate/sdk/orderBook/types';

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

const vm = getCurrentInstance();
const isSwapBackNavigation = computed(() => hasHistoryBackPrefix('/swap'));
const settingsStore = useSettingsStore();
const walletStore = useWalletStore();
const networkFees = computed(() => settingsStore.networkFees as NetworkFeesObject);
const slippageTolerance = computed(() => settingsStore.slippageTolerance);
const xor = computed(() => assetsStore.xor as AccountAsset);

const visibleBookList = ref(false);
const limitForSinglePriceReached = ref(false);
const submitting = ref(false);
const marketQuotePrice = ref('');
const reason = ref('');
const reading = ref('');
const prevSwapFromAddress = ref('');
const prevSwapToAddress = ref('');

const isMarketType = computed(() => limitOrderType.value === LimitOrderType.market);
const networkFeeOperation = computed(() => (isMarketType.value ? Operation.Swap : Operation.OrderBookPlaceLimitOrder));
const networkFee = computed<CodecString>(() => networkFees.value[networkFeeOperation.value] ?? ZeroStringValue);

const isSliderAvailable = computed(() => {
  const asset = baseAsset.value;
  if (!asset) return false;
  const availableBalance = getMaxValue(asset, networkFee.value);
  return new FPNumber(availableBalance).gt(FPNumber.ZERO);
});

const isBalanceLessThanStepSize = computed(() => {
  const orderBook = currentOrderBook.value;
  if (!orderBook) return false;

  const availableBalance = getMaxValue(baseAsset.value, networkFee.value);

  if (!amountPrecision.value && baseValue.value === '0' && !isBuySide.value) {
    return new FPNumber(availableBalance).lt(orderBook.stepLotSize);
  }

  return false;
});

const hasExplainableError = computed(() => Boolean(reason.value && reading.value));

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

const shouldErrorTooltipBeShown = computed(() => isLoggedIn.value && hasExplainableError.value);

const isLimitOrder = computed(() => limitOrderType.value === LimitOrderType.limit);

const isPlaceAndCancelMode = computed(() => orderBookStatus.value === OrderBookStatus.PlaceAndCancel);
const setError = ({ reason: nextReason, reading: nextReading }: { reason: string; reading: string }) => {
  reason.value = nextReason;
  reading.value = nextReading;
};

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

  const max = getMaxValue(baseAsset.value, networkFee.value);
  const maxLotSize = orderBook.maxLotSize;
  const maxPossible = FPNumber.fromNatural(max, amountPrecision.value);

  if (isBuySide.value) return maxLotSize;

  return FPNumber.lte(maxPossible, maxLotSize) ? maxPossible : maxLotSize;
});

const userReachedSpotLimit = computed(() => {
  if (isMarketType.value) return false;

  const bookSide = isBuySide.value ? bids.value : asks.value;

  if (bookSide.length >= MAX_ORDERS_PER_SIDE && quoteValue.value) {
    if (isPriceUnique(quoteValue.value)) return true;
    if (limitForSinglePriceReached.value) return true;
  }

  return false;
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

const priceExceedsSpread = computed(() => {
  return doesOrderBookPriceExceedSpread({
    asks: asks.value,
    bids: bids.value,
    quoteValue: quoteValue.value,
    side: side.value,
  });
});
const setLiquiditySource = (source: string) => swapStore.setLiquiditySource(source as LiquiditySourceTypes);
const selectSwapDexId = (dex: DexId) => swapStore.selectDexId(dex);
const resetTokenToAddress = () => setTokenToAddress('');
const orderBookTokensSelected = computed(() => Boolean(baseAsset.value && quoteAsset.value));
const areTokensSelected = orderBookTokensSelected;
const isPriceTooHigh = computed(() => {
  if (!asks.value.length || isBuySide.value) return false;

  const bestAsk = asks.value[asks.value.length - 1]?.[0];
  if (!bestAsk) return false;

  const price = new FPNumber(quoteValue.value || '0');
  const fiftyPercentDelta = bestAsk.mul(new FPNumber(1.5));

  return FPNumber.gt(price, fiftyPercentDelta);
});

const isPriceTooLow = computed(() => {
  if (!bids.value.length || !isBuySide.value) return false;

  const bestBid = bids.value[0]?.[0];
  if (!bestBid) return false;

  const price = new FPNumber(quoteValue.value || '0');
  const fiftyPercentDelta = bestBid.div(new FPNumber(2));

  return FPNumber.lt(price, fiftyPercentDelta);
});

const isPriceBeyondPrecision = computed(() => {
  const orderBook = currentOrderBook.value;
  if (!orderBook || !quoteValue.value) return false;

  const tickSize = orderBook.tickSize;
  const price = new FPNumber(quoteValue.value);

  return price.isZeroMod(tickSize);
});

const isOutOfAmountBounds = computed(() => {
  return isOrderBookAmountOutOfBounds(currentOrderBook.value, baseValue.value);
});

const computedBtnClass = computed(() => {
  if (!isLoggedIn.value) return '';
  return isBuySide.value ? 'buy-btn' : '';
});

const isPriceInputDisabled = computed(() => isMarketType.value);

const icon = computed(() =>
  visibleBookList.value ? 'arrows-circle-chevron-top-24' : 'arrows-circle-chevron-bottom-24'
);

const getTokenBalance = (token: AccountAsset): CodecString => getAssetBalance(token);

const getPercent = (value: string) => {
  return calculateOrderBookSliderPercent(value, maxPossibleAmount.value);
};
const handleSlideInputChange = (percent: string) => {
  amountSliderValue.value = Number(percent);

  const value = calculateOrderBookSliderAmount(percent, maxPossibleAmount.value, amountPrecision.value);

  handleInputFieldBase(value.isZero() ? '' : value.toString());
};

const handleInputFieldQuote = (preciseValue: string) => {
  const value = formatOrderBookInputValue(preciseValue, bookPrecision.value);
  quoteValue.value = value;
  void checkInputValidation();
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
  amountSliderValue.value = getPercent(value);
  void checkInputValidation();
};

const prepareValuesForSwap = (total: FPNumber) => {
  if (!swapTokensSelected.value || asZeroValue(baseValue.value)) return;

  const from = isBuySide.value ? total.toString() : baseValue.value;
  const to = isBuySide.value ? baseValue.value : total.toString();

  setFromValue(from);
  setToValue(to);
  quoteValue.value = marketQuotePrice.value;
  setLiquiditySource(LiquiditySourceTypes.OrderBook);
  selectSwapDexId(dexId.value);
  void checkInputValidation();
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
  void checkInputValidation();
};

const toggleBookList = () => {
  visibleBookList.value = !visibleBookList.value;
};
const handleTabClick = () => {
  setTokens();
  void checkInputValidation();
};

const isPriceUnique = (statedPrice: string) => {
  return isOrderBookPriceUnique(!isBuySide.value ? asks.value : bids.value, statedPrice);
};

/** A price-level capacity check applies only to the selected side, pair and limit price. */
const priceLevel = computed(() =>
  isMarketType.value || isInvalidPrice.value
    ? null
    : ([baseAsset.value?.address, quoteAsset.value?.address, side.value, quoteValue.value] as const)
);
let capacityRequest = 0;
watch(
  priceLevel,
  () => {
    limitForSinglePriceReached.value = false;
  },
  { flush: 'sync' }
);

const singlePriceReachedLimit = async () => {
  const level = priceLevel.value;
  if (!level?.[0] || !level[1]) return false;

  const request = ++capacityRequest;
  const limitReached = !(await api.orderBook.isOrderPlaceable(level[0], level[1], level[2], level[3]));
  if (request === capacityRequest && level === priceLevel.value) limitForSinglePriceReached.value = limitReached;
  return limitReached;
};

/** Keep the accepted amounts, market settings and wallet identity stable through wallet preparation. */
const draftKey = computed(() =>
  JSON.stringify([
    walletStore.address,
    walletStore.soraNetwork,
    dexId.value,
    baseAsset.value?.address,
    quoteAsset.value?.address,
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

const placeMarketOrder = () =>
  api.swap.execute(
    tokenFrom.value as AccountAsset,
    tokenTo.value as AccountAsset,
    fromValue.value,
    toValue.value,
    slippageTolerance.value,
    isBuySide.value,
    LiquiditySourceTypes.OrderBook,
    dexId.value
  );

const placeLimitOrder = () =>
  api.orderBook.placeLimitOrder(baseAsset.value, quoteAsset.value, quoteValue.value, baseValue.value, side.value);

const placeOrder = async () => {
  if (submitting.value || buttonDisabled.value || !isLoggedIn.value || !reviewedOrder) return;
  submitting.value = true;
  try {
    const isLimitReached = await singlePriceReachedLimit();
    if (orderKey.value !== reviewedOrder) {
      vm?.proxy?.$alert(t('ux.swap.status.reviewChanged'), { title: t('errorText') });
      return;
    }
    if (isLimitReached) {
      vm?.proxy?.$alert(t('orderBook.error.singlePriceLimit.reading'), { title: t('errorText') });
      return;
    }

    await withNotifications(async () => {
      if (orderKey.value !== reviewedOrder || buttonDisabled.value || !isLoggedIn.value)
        throw new AppError({ key: 'ux.swap.status.reviewChanged' });
      const submittedDraft = draftKey.value;
      const orderExtrinsic = isMarketType.value ? placeMarketOrder : placeLimitOrder;
      await orderExtrinsic();
      if (reviewedOrder && draftKey.value === submittedDraft) resetValues(true);
    });
  } finally {
    submitting.value = false;
    reviewedOrder = '';
  }
};
let validationRequest = 0;
const checkInputValidation = async () => {
  const request = ++validationRequest;
  setError({ reason: '', reading: '' });

  if (orderBookStatus.value === OrderBookStatus.Stop) return;

  if (isLimitOrder.value) {
    const level = priceLevel.value;
    const limitReached = await singlePriceReachedLimit();
    if (request !== validationRequest || level !== priceLevel.value || !isLimitOrder.value) return;
    if (limitReached && quoteValue.value)
      return setError({
        reason: t('orderBook.error.singlePriceLimit.reason'),
        reading: t('orderBook.error.singlePriceLimit.reading'),
      });

    if (userReachedOwnLimit.value)
      return setError({
        reason: t('orderBook.error.accountLimit.reason'),
        reading: t('orderBook.error.accountLimit.reading'),
      });

    if (userReachedSpotLimit.value)
      return setError({
        reason: t('orderBook.error.spotLimit.reason'),
        reading: t('orderBook.error.spotLimit.reading'),
      });
  }

  // NOTE: corridor check could be enabled on blockchain later on; uncomment to return
  // if (isPriceTooHigh.value && quoteValue.value && baseValue.value)
  //   return setError({
  //     reason: 'Price is too far above/below the market price.',
  //     reading:
  //       'Price range alert: Your price is more than 50% above or below the current market price. Please enter a more closely aligned market price',
  //   });
  // if (isPriceTooLow.value && quoteValue.value && baseValue.value)
  //   return setError({
  //     reason: 'Price is too far above/below the market price.',
  //     reading:
  //       'Price range alert: Your price is more than 50% above or below the current market price. Please enter a more closely aligned market price',
  //   });

  if (!isPriceBeyondPrecision.value && baseValue.value && isLimitOrder.value) {
    const { tickSize } = currentOrderBook.value as OrderBook;

    return setError({
      reason: t('orderBook.error.multipleOf.reason'),
      reading: t('orderBook.error.multipleOf.reading', { value: tickSize?.toString() }),
    });
  }

  if (isMarketType.value) {
    // wait until any market quote being set to avoid error appearance
    await delay(300);
    if (request !== validationRequest || !isMarketType.value) return;

    if (!marketQuotePrice.value && !isZeroAmount.value) {
      return setError({
        reason: t('orderBook.error.marketNotAvailable.reason'),
        reading: t('orderBook.error.marketNotAvailable.reading'),
      });
    }
  }

  if (orderBookStatus.value === OrderBookStatus.PlaceAndCancel && priceExceedsSpread.value)
    return setError({
      reason: t('orderBook.error.exceedsSpread.reason'),
      reading: t('orderBook.error.exceedsSpread.reading'),
    });

  if ((!isZeroAmount.value && isOutOfAmountBounds.value && quoteValue.value) || isBalanceLessThanStepSize.value) {
    const { maxLotSize, minLotSize } = currentOrderBook.value as OrderBook;
    const { symbol } = baseAsset.value;

    return setError({
      reason: t('orderBook.error.outOfBounds.reason'),
      reading: t('orderBook.error.outOfBounds.reading', {
        max: `${maxLotSize?.toLocaleString()} ${symbol}`,
        min: `${minLotSize?.toLocaleString()} ${symbol}`,
      }),
    });
  }
};
const setTokens = () => {
  if (!baseAsset.value || !quoteAsset.value) return;

  if (isBuySide.value) {
    setTokenFromAddress(quoteAsset.value.address);
    setTokenToAddress(baseAsset.value.address);
  } else {
    setTokenFromAddress(baseAsset.value.address);
    setTokenToAddress(quoteAsset.value.address);
  }
};

const handleSideChange = (oldValue: string, newValue: string) => {
  updateBalanceSubscription();
  handleTabClick();

  if (oldValue?.startsWith('0x') && oldValue !== newValue) {
    amountSliderValue.value = 0;
  } else if (['Buy', 'Sell'].includes(oldValue) && oldValue !== newValue) {
    const orderBook = currentOrderBook.value;
    if (!orderBook) return;
    const maxLotSize = orderBook.maxLotSize;
    const maxBalance = getMaxValue(baseAsset.value, networkFee.value);

    const hasLessBalance = maxLotSize.gt(new FPNumber(maxBalance));

    if (hasLessBalance) {
      handleInputFieldBase('');
      amountSliderValue.value = 0;
    }
  }
};
watch(side, (newValue, oldValue) => {
  handleSideChange(oldValue as unknown as string, newValue as unknown as string);
});

watch(baseAssetAddress, (newValue, oldValue) => {
  handleSideChange(oldValue, newValue);
});

watch([baseAsset, quoteAsset], () => {
  setTokens();
});

// The live quote belongs to exactly one amount, pair and direction. Discard it before the next read.
const stopMarketQuote = watch(
  [
    isMarketType,
    baseValue,
    isBuySide,
    dexId,
    () => baseAsset.value?.address,
    () => quoteAsset.value?.address,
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

watch(marketQuotePrice, () => {
  void checkInputValidation();
});

watch(
  userLimitOrders,
  () => {
    void checkInputValidation();
  },
  { deep: true }
);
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
  reviewedOrder = '';
  updateBalanceSubscription(true);

  if (prevSwapFromAddress.value && prevSwapToAddress.value) {
    setTokenFromAddress(prevSwapFromAddress.value);
    setTokenToAddress(prevSwapToAddress.value);
  } else {
    setTokenFromAddress(xor.value?.address ?? '');
    resetTokenToAddress();
  }

  setFromValue('');
  setToValue('');
  quoteValue.value = '';
  baseValue.value = '';
  setLiquiditySource(LiquiditySourceTypes.Default);
  selectSwapDexId(DexId.XOR);
  side.value = PriceVariant.Buy;
  amountSliderValue.value = 0;
  limitOrderType.value = LimitOrderType.limit;
});
const buttonDisabled = computed(() => {
  if (bookStopped.value) return true;

  if (limitForSinglePriceReached.value || userReachedSpotLimit.value || userReachedOwnLimit.value) return true;

  if (!isLoggedIn.value) return false;

  if (limitOrderType.value === LimitOrderType.limit) {
    if (hasZeroAmount.value) return true;
    if (!isPriceBeyondPrecision.value) return true;

    if (orderBookStatus.value === OrderBookStatus.PlaceAndCancel) {
      if (priceExceedsSpread.value) return true;
    }
  } else {
    if (marketOptionDisabled.value || hasZeroAmount.value || !marketQuotePrice.value) return true;
  }

  if (isOutOfAmountBounds.value || isInsufficientXorForFee.value || isInsufficientBalance.value) return true;

  return false;
});
const isMaxAmountAvailable = computed(() => {
  if (!(baseAsset.value && quoteAsset.value)) return false;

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
