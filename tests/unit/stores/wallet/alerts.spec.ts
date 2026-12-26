import { describe, expect, it } from 'vitest';

import {
  getAlertPrice,
  getAlertThreshold,
  prependPriceAlert,
  removePriceAlertAt,
  replacePriceAlert,
  setPriceAlertNotified,
} from '@/stores/wallet/alerts';

import type { Alert } from '@/lib/soraneo-wallet/src/types/common';

const alert = (token: string, wasNotified = false): Alert =>
  ({
    token,
    wasNotified,
  }) as Alert;

describe('wallet alert collection helpers', () => {
  it('rejects malformed thresholds and values smaller than one fiat unit of precision', () => {
    for (const value of ['', '.', '-1', 'NaN', '1,5', '0.0000000000000000001']) {
      expect(getAlertThreshold(value)).toBeNull();
    }
    expect(getAlertThreshold('0')?.toString()).toBe('0');
    expect(getAlertThreshold('0.000000000000000001')?.toCodecString()).toBe('1');
  });

  it('distinguishes an absent or invalid price from actual zero and a single atomic unit', () => {
    expect(getAlertPrice({}, 'xor')).toBeNull();
    for (const value of ['', '-1', '1.2', 'NaN', '1e5']) {
      expect(getAlertPrice({ xor: value }, 'xor')).toBeNull();
    }
    expect(getAlertPrice({ xor: '0' }, 'xor')?.toString()).toBe('0');
    expect(getAlertPrice({ '0xab': '1' }, '0xAb')?.toString()).toBe('0.000000000000000001');
  });

  it('prepends price alerts and enforces the configured cap', () => {
    expect(prependPriceAlert([alert('VAL'), alert('PSWAP')], alert('XOR'), 2)).toEqual([alert('XOR'), alert('VAL')]);
  });

  it('replaces and removes price alerts by position without mutating the source list', () => {
    const alerts = Object.freeze([alert('XOR'), alert('VAL'), alert('PSWAP')]);

    expect(replacePriceAlert(alerts, { position: 1, alert: alert('TBCD') })).toEqual([
      alert('XOR'),
      alert('TBCD'),
      alert('PSWAP'),
    ]);
    expect(removePriceAlertAt(alerts, 0)).toEqual([alert('VAL'), alert('PSWAP')]);
    expect(alerts).toEqual([alert('XOR'), alert('VAL'), alert('PSWAP')]);
  });

  it('updates notification state only for existing alert entries', () => {
    const alerts = Object.freeze([alert('XOR'), alert('VAL')]);

    expect(setPriceAlertNotified(alerts, { position: 1, value: true })).toEqual([alert('XOR'), alert('VAL', true)]);
    expect(setPriceAlertNotified(alerts, { position: 4, value: true })).toEqual([alert('XOR'), alert('VAL')]);
  });
});
