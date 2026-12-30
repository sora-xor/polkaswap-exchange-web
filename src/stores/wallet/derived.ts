import { FPNumber } from '@/lib/substrate/math';
import { XOR } from '@/lib/substrate/sdk/assets/consts';

import { TransactionStatus } from '@/lib/substrate/sdk/types';
import { transactionOutcome } from '@/lib/soraneo-wallet/src/composables/transactionHistory';
import { Currency, type CurrencyFields } from '@/lib/soraneo-wallet/src/types/currency';

import type { HistoryItem, NetworkFeesObject } from '@/lib/substrate/sdk/types';
import type { AccountState } from '@/stores/wallet/account/types';
import type { SettingsState } from '@/stores/wallet/settings/types';
import type { TransactionsState } from '@/stores/wallet/transactions/types';
import type { Nullable } from '@/types/common';

const DEFAULT_CURRENCY_SYMBOL = '$';
export const DAI_CURRENCY_KEY = Currency.DAI;

/**
 * Indexes address-bearing wallet records by address.
 */
export const mapByAddress = <T extends { address: string }>(items: ReadonlyArray<T> = []): Record<string, T> => {
  return items.reduce<Record<string, T>>((buffer, item) => {
    if (item?.address) {
      buffer[item.address] = item;
    }

    return buffer;
  }, {});
};

/**
 * Resolves the display symbol for the selected fiat currency.
 */
export const resolveCurrencySymbol = (currency: Nullable<string>, currencies: CurrencyFields[] = []): string => {
  if (!currency) {
    return DEFAULT_CURRENCY_SYMBOL;
  }

  const currencyKey = currency.toLowerCase();
  const configuredCurrency = currencies.find((entry) => String(entry.key).toLowerCase() === currencyKey);

  if (configuredCurrency?.symbol) {
    return configuredCurrency.symbol;
  }

  if (currencyKey === Currency.XOR) {
    return 'XOR';
  }

  try {
    const parts = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: currencyKey.toUpperCase(),
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).formatToParts(1);

    return parts.find((part) => part.type === 'currency')?.value ?? DEFAULT_CURRENCY_SYMBOL;
  } catch {
    return DEFAULT_CURRENCY_SYMBOL;
  }
};

/**
 * Resolves the active fiat exchange rate, including XOR inverse pricing.
 */
export const resolveExchangeRate = (
  settings: Pick<SettingsState, 'currency' | 'fiatExchangeRateObject'>,
  account: Pick<AccountState, 'fiatPriceObject'>
): number => {
  if (String(settings.currency).toLowerCase() === Currency.XOR) {
    const xorPriceCodec = account.fiatPriceObject?.[XOR.address];
    const xorPrice = FPNumber.fromCodecValue(xorPriceCodec ?? 0);

    if (xorPrice.isGtZero()) {
      return FPNumber.ONE.div(xorPrice).toNumber();
    }

    return 1;
  }

  return settings.fiatExchangeRateObject?.[settings.currency] ?? 1;
};

/**
 * Checks whether persisted network fees match the current API fee shape.
 */
export const areLocalNetworkFeesOkay = (
  localFees: NetworkFeesObject = {} as NetworkFeesObject,
  apiFees: NetworkFeesObject = {} as NetworkFeesObject
): boolean => {
  const localFeeKeys = Object.keys(localFees);
  const apiFeeKeys = Object.keys(apiFees);

  if (!localFeeKeys.length) {
    return false;
  }

  if (!Number(localFees.Swap ?? 0)) {
    return false;
  }

  if (localFeeKeys.length !== apiFeeKeys.length) {
    return false;
  }

  localFeeKeys.sort();
  apiFeeKeys.sort();

  return localFeeKeys.every((key, index) => key === apiFeeKeys[index]);
};

/**
 * Drain completed transactions in order before exposing an inclusion still awaiting finality.
 */
export const resolveFirstReadyTransaction = (
  state: Pick<TransactionsState, 'activeTxsIds' | 'history'>
): Nullable<HistoryItem> => {
  let included: HistoryItem | undefined;
  for (const id of state.activeTxsIds) {
    const transaction = state.history[id];
    if (!transaction) continue;
    if (transactionOutcome(transaction.status) !== 'pending') return transaction;
    if (transaction.status === TransactionStatus.InBlock) included ??= transaction;
  }
  return included;
};

/**
 * Resolves the currently selected transaction across internal and external history buckets.
 */
export const resolveSelectedTransaction = (
  state: Pick<TransactionsState, 'selectedTxId' | 'history' | 'externalHistory' | 'externalHistoryUpdates'>
): Nullable<HistoryItem> => {
  if (!state.selectedTxId) {
    return null;
  }

  return (
    state.history[state.selectedTxId] ||
    state.externalHistory[state.selectedTxId] ||
    state.externalHistoryUpdates[state.selectedTxId]
  );
};
