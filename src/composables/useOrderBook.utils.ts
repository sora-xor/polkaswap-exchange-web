import { FPNumber } from '@/lib/substrate/sdk';
import type { PriceVariant, OrderBookPriceVolume } from '@/lib/substrate/liquidity-proxy';

import type { AsyncFnWithoutArgs } from '@/types/common';
import { LimitOrderType } from '@/consts';

export type LimitOrderForm = {
  price: string;
  amount: string;
  total: string;
  filled: number;
};

export type OrderBookPriceVolumeAggregated = [FPNumber, FPNumber, FPNumber?];

type FormatOrderRowsOptions = {
  orders: readonly OrderBookPriceVolumeAggregated[];
  tickSize: FPNumber | number;
  stepLotSize: FPNumber | number;
  selectedStep: string;
};

/** Reads the full tick or lot precision from the unlocalized chain increment. */
export const orderBookPrecision = (value?: FPNumber | number): number => {
  return new FPNumber(value ?? 0).value.decimalPlaces() ?? 0;
};

const getAmountProportion = (currentAmount: FPNumber, maxAmount: FPNumber): number => {
  if (!maxAmount || maxAmount.isZero()) return 0;

  return currentAmount.div(maxAmount).mul(FPNumber.HUNDRED).toNumber();
};

/**
 * Normalises raw order book entries into table-friendly rows with formatted strings.
 */
export function formatOrderRows(options: FormatOrderRowsOptions): LimitOrderForm[] {
  const { orders, tickSize, stepLotSize, selectedStep } = options;

  if (!selectedStep) return [];

  const bookPrecision = orderBookPrecision(tickSize);
  const amountPrecision = orderBookPrecision(stepLotSize);
  const aggregated = orders ?? [];
  const amounts = aggregated.map(([, amount]) => amount);
  const maxAmount = amounts.length ? (FPNumber.max(...amounts) as FPNumber) : FPNumber.ZERO;
  const tick = new FPNumber(tickSize);
  const matchesTickSize = FPNumber.eq(new FPNumber(selectedStep), tick);

  return aggregated
    .filter(([, amount]) => !amount.isZero())
    .map(([price, amount, totalAcc]) => {
      // Keep the aggregate display rounding, but preserve totals smaller than one tick.
      const aggregate = !matchesTickSize && totalAcc;
      const total = aggregate ? (aggregate.lt(tick) ? aggregate : aggregate.dp(bookPrecision, 4)) : price.mul(amount);

      return {
        price: price.toFixed(bookPrecision),
        amount: amount.toFixed(amountPrecision),
        total: total.toFixed(Math.max(bookPrecision, orderBookPrecision(total))),
        filled: getAmountProportion(amount, maxAmount),
      };
    });
}

type FillPriceCallbacks = {
  setSide: (side: PriceVariant) => void;
  setQuoteValue: (value: string) => void;
};

/**
 * Creates a click handler that mirrors the slot behaviour from the Options API widget.
 */
export function createFillPriceHandler(limitOrderType: LimitOrderType, callbacks: FillPriceCallbacks) {
  return (price: string, side: PriceVariant) => {
    if (limitOrderType === LimitOrderType.market) return;

    callbacks.setSide(side);
    callbacks.setQuoteValue(new FPNumber(price).toString());
  };
}

type SubscriptionOptions = {
  withLoading: (handler: AsyncFnWithoutArgs) => Promise<void>;
  withParentLoading: (handler: AsyncFnWithoutArgs) => Promise<void>;
  subscribe: AsyncFnWithoutArgs;
};

/**
 * Wraps the order book subscription call with both widget-level and parent-level loaders.
 */
export async function runOrderBookSubscription(options: SubscriptionOptions): Promise<void> {
  const { withLoading, withParentLoading, subscribe } = options;

  await withLoading(async () => {
    await withParentLoading(async () => {
      await subscribe();
    });
  });
}

export type { OrderBookPriceVolume };
