import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { effectScope, nextTick } from 'vue';

import { book, settings } from '@stubs/orderBook';
import { useOrderBook, useOrderBookDepth } from '@/composables/useOrderBook';
import { LimitOrderType } from '@/consts';
import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { FPNumber } from '@/lib/substrate/sdk';

/** Dispose watchers before the next market fixture is installed. */
function observeDepth(maxRows?: number) {
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  return scope.run(() => useOrderBookDepth(maxRows))!;
}

describe('useOrderBook', () => {
  it('reads the selected market without subscribing, and routes edits through the store actions', () => {
    const form = useOrderBook();
    expect(form.baseAsset.value?.symbol).toBe('AAA');
    expect(form.quoteAsset.value?.symbol).toBe('BBB');
    expect(form.dexId.value).toBe(0);
    expect(form.bookPrecision.value).toBe(2);
    expect(form.amountPrecision.value).toBe(3);
    book.orderBookId = 'other';
    expect(form.orderBookId.value).toBe('other');
    form.baseValue.value = '1.001';
    form.quoteValue.value = '9007199254740993.01';
    form.amountSliderValue.value = 75;
    form.side.value = PriceVariant.Sell;
    form.limitOrderType.value = LimitOrderType.market;
    expect(book.setBaseValue).toHaveBeenCalledWith('1.001');
    expect(book.setQuoteValue).toHaveBeenCalledWith('9007199254740993.01');
    expect(book.setAmountSliderValue).toHaveBeenCalledWith(75);
    expect(book.setSide).toHaveBeenCalledWith(PriceVariant.Sell);
    expect(book.setLimitOrderType).toHaveBeenCalledWith(LimitOrderType.market);
    expect(book.subscribeToBidsAndAsks).not.toHaveBeenCalled();
  });
});

describe('useOrderBookDepth', () => {
  it('shows the last asks and first bids and pads short books', () => {
    book.asks = [
      [new FPNumber(11), FPNumber.ONE],
      [new FPNumber(10), FPNumber.ONE],
    ];
    book.bids = [
      [new FPNumber(9), FPNumber.ONE],
      [new FPNumber('8.5'), FPNumber.ONE],
    ];
    const depth = observeDepth(1);
    expect(depth.selectedStep.value).toBe('0.01');
    expect(depth.sellOrders.value.map((row) => row.price)).toEqual(['10.00']);
    expect(depth.buyOrders.value.map((row) => row.price)).toEqual(['9.00']);
    expect(depth.lastPriceFormatted.value).toBe('10');
    expect(depth.fiatValue.value).toBe('$20');
    expect(depth.sellMarginStyle.value).toBe('height: 0px');
    book.asks = [];
    expect(depth.sellMarginStyle.value).toBe('height: 24px');
  });

  it('uses the exact tick on a market change and preserves non-power-of-ten increments', async () => {
    book.currentOrderBook.tickSize = new FPNumber('0.05');
    book.asks = [[new FPNumber('1.05'), FPNumber.ONE]];
    const depth = observeDepth();
    expect(depth.selectedStep.value).toBe('0.05');
    expect(depth.steps.value).toEqual(['1', '0.1', '0.05']);
    depth.selectedStep.value = '1';
    book.orderBookId = 'other';
    await nextTick();
    expect(depth.selectedStep.value).toBe('0.05');
    book.currentOrderBook.tickSize = new FPNumber('0.00000001');
    book.lastDeal.price = new FPNumber('1.00000001');
    await nextTick();
    expect(depth.selectedStep.value).toBe('0.00000001');
    expect(depth.lastPriceFormatted.value).toBe('1.00000001');
  });

  it('returns no step options for an unavailable tick or price', () => {
    book.asks = [[FPNumber.ZERO, FPNumber.ONE]];
    const depth = observeDepth();
    expect(depth.steps.value).toEqual([]);
    book.currentOrderBook.tickSize = FPNumber.ZERO;
    book.asks = [[FPNumber.ONE, FPNumber.ONE]];
    expect(depth.steps.value).toEqual([]);
  });

  it('only fills limit prices, including after changing the order type', () => {
    const depth = observeDepth();
    depth.fillPrice.value('1.23', PriceVariant.Buy);
    expect(book.setSide).toHaveBeenCalledWith(PriceVariant.Buy);
    expect(book.setQuoteValue).toHaveBeenCalledWith('1.23');
    book.limitOrderType = LimitOrderType.market;
    expect(depth.isMarketOrder.value).toBe(true);
    depth.fillPrice.value('12', PriceVariant.Sell);
    expect(book.setSide).toHaveBeenCalledOnce();
    expect(book.setQuoteValue).toHaveBeenCalledOnce();
  });

  it('watches market and node connectivity until stopped', async () => {
    const stop = observeDepth().watchOrderBookSubscription();
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledOnce();
    expect(book.unsubscribeFromBidsAndAsks).not.toHaveBeenCalled();
    settings.nodeIsConnected = false;
    await nextTick();
    expect(book.unsubscribeFromBidsAndAsks).toHaveBeenCalledOnce();
    book.orderBookId = '';
    settings.nodeIsConnected = true;
    await nextTick();
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledOnce();
    book.orderBookId = 'other';
    await nextTick();
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledTimes(2);
    stop();
    book.orderBookId = 'after-stop';
    await nextTick();
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledTimes(2);
  });

  it('respects loader callbacks for explicit subscription and skips a missing pair', async () => {
    const depth = observeDepth();
    const withLoading = vi.fn((handler: () => Promise<void>) => handler());
    await depth.subscribeToOrderBook({ withLoading });
    depth.unsubscribeFromOrderBook();
    expect(book.unsubscribeFromBidsAndAsks).toHaveBeenCalledOnce();
    book.orderBookId = '';
    await depth.subscribeToOrderBook({ withLoading });
    expect(withLoading).toHaveBeenCalledOnce();
    expect(book.subscribeToBidsAndAsks).toHaveBeenCalledOnce();
  });
});
