import { FPNumber } from '@/lib/substrate/math';
import { getFiatPriceByAddress, type FiatPriceObjectLike } from '@/utils/fiatPrice';

import type { EditableAlertObject } from '@/consts';
import type { Alert } from '@/lib/soraneo-wallet/src/types/common';

/** Only a reported unsigned codec value can drive a price alert. A real zero is valid. */
export function getAlertPrice(prices?: FiatPriceObjectLike, address?: string): FPNumber | null {
  const codec = getFiatPriceByAddress(prices, address);
  return typeof codec === 'string' && /^\d+$/.test(codec) ? FPNumber.fromCodecValue(codec) : null;
}

/** Parse a natural USD threshold without silently truncating sub-atomic digits. */
export function getAlertThreshold(value: string): FPNumber | null {
  if (typeof value !== 'string' || !/^\d+(?:\.\d*)?$/.test(value)) return null;
  if ((value.split('.')[1]?.length ?? 0) > FPNumber.DEFAULT_PRECISION) return null;
  return FPNumber.fromNatural(value);
}

/**
 * Adds a new price alert to the front of the list and enforces the alert cap.
 */
export function prependPriceAlert(alerts: readonly Alert[], alert: Alert, maxAlerts: number): Alert[] {
  return [alert, ...alerts].slice(0, maxAlerts);
}

/**
 * Replaces one price alert entry by its UI position.
 */
export function replacePriceAlert(alerts: readonly Alert[], payload: EditableAlertObject): Alert[] {
  const nextAlerts = [...alerts];
  nextAlerts[payload.position] = payload.alert;
  return nextAlerts;
}

/**
 * Removes one price alert entry by its UI position.
 */
export function removePriceAlertAt(alerts: readonly Alert[], position: number): Alert[] {
  return alerts.filter((_alert, index) => index !== position);
}

/**
 * Updates the notified flag for one existing price alert entry.
 */
export function setPriceAlertNotified(
  alerts: readonly Alert[],
  payload: { position: number; value: boolean }
): Alert[] {
  const nextAlert = alerts[payload.position];

  if (!nextAlert) {
    return [...alerts];
  }

  const nextAlerts = [...alerts];
  nextAlerts[payload.position] = {
    ...nextAlert,
    wasNotified: payload.value,
  };

  return nextAlerts;
}
