import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removePriceAlertAt, setPriceAlertNotified } from '@/stores/wallet/alerts';
import type { Alert } from '@/lib/soraneo-wallet/src/types/common';

const { getWalletPiniaStoreMock, useWalletStoreMock, resolveGlobalPiniaMock, sharedPinia } = vi.hoisted(() => ({
  getWalletPiniaStoreMock: vi.fn(),
  useWalletStoreMock: vi.fn(),
  resolveGlobalPiniaMock: vi.fn(),
  sharedPinia: { id: 'shared-pinia' },
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: useWalletStoreMock,
}));

vi.mock('@/plugins/pinia', () => ({
  resolveGlobalPinia: resolveGlobalPiniaMock,
}));

describe('wallet lib AlertsApiService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    resolveGlobalPiniaMock.mockReturnValue(sharedPinia);
    useWalletStoreMock.mockImplementation(() => getWalletPiniaStoreMock());
  });

  /** Apply the wallet's immutable list updates so removing an alert shifts later positions. */
  const subscribe = async (alerts: Alert[]) => {
    const wallet = {
      alerts,
      whitelistIdsBySymbol: { XOR: '0xAb', VAL: 'val', RETH: 'reth' },
      whitelist: {
        '0xAb': { address: '0xAb', symbol: 'XOR' },
        val: { address: 'val', symbol: 'VAL' },
        reth: { address: 'reth', symbol: 'rETH' },
      },
      removePriceAlert(position: number) {
        this.alerts = removePriceAlertAt(this.alerts, position);
      },
      setPriceAlertAsNotified(payload: { position: number; value: boolean }) {
        this.alerts = setPriceAlertNotified(this.alerts, payload);
      },
    };
    getWalletPiniaStoreMock.mockReturnValue(wallet);
    const { AlertsApiService } = await import('@/lib/soraneo-wallet/src/services/alerts');
    const service = new AlertsApiService();
    const push = vi.spyOn(service, 'pushNotification').mockResolvedValue(true);
    return { wallet, push, stream: service.createPriceAlertSubscription() };
  };

  it('leaves missing prices untouched and treats a reported zero as a real price', async () => {
    const { wallet, push, stream } = await subscribe([
      { token: 'XOR', price: '1', type: 'drop', once: true },
      { token: 'VAL', price: '2', type: 'raise', once: false, wasNotified: true },
    ]);
    stream.next({});
    stream.next({ '0xAb': '' });
    expect(push).not.toHaveBeenCalled();
    expect(wallet.alerts).toHaveLength(2);
    expect(wallet.alerts[1].wasNotified).toBe(true);
    stream.next({ '0xab': '0' });
    await flushPromises();
    expect(push).toHaveBeenCalledOnce();
    expect(wallet.alerts).toEqual([expect.objectContaining({ token: 'VAL', wasNotified: true })]);
  });

  it('resolves a mixed-case token through the uppercase whitelist and skips invalid thresholds', async () => {
    const { push, stream } = await subscribe([
      { token: 'rETH', price: '1', type: 'raise', once: true },
      { token: 'rETH', price: '', type: 'raise', once: true },
    ]);
    stream.next({ reth: '1000000000000000000' });
    expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ symbol: 'rETH' }), expect.any(String));
  });

  it('removes both matching one-time alerts without deleting an unrelated alert', async () => {
    const keep: Alert = { token: 'VAL', price: '10', type: 'raise', once: true };
    const { wallet, push, stream } = await subscribe([
      { token: 'XOR', price: '1', type: 'raise', once: true },
      { token: 'XOR', price: '2', type: 'raise', once: true },
      keep,
    ]);
    stream.next({ '0xAb': '2000000000000000000', val: '3000000000000000000' });
    await flushPromises();
    expect(wallet.alerts).toEqual([keep]);
    stream.next({ '0xAb': '2000000000000000000' });
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('rearms a repeating alert only when a known price crosses back over the threshold', async () => {
    const { push, stream } = await subscribe([{ token: 'XOR', price: '1', type: 'raise', once: false }]);
    const hit = { '0xab': '1000000000000000000' };
    stream.next(hit);
    await flushPromises();
    stream.next({});
    stream.next(hit);
    expect(push).toHaveBeenCalledOnce();
    stream.next({ '0xab': '999999999999999999' });
    stream.next(hit);
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('keeps one-time alerts when the browser denies or cannot create a notification', async () => {
    const alert: Alert = { token: 'XOR', price: '1', once: true, type: 'raise' };
    const { wallet, push, stream } = await subscribe([alert]);
    push.mockRestore();
    const hit = { '0xab': '1000000000000000000' };
    const notification = vi.fn(function (): void {
      throw new Error('not supported');
    });
    vi.stubGlobal('Notification', Object.assign(notification, { permission: 'denied' }));
    stream.next(hit);
    await flushPromises();
    expect(wallet.alerts).toEqual([alert]);
    expect(notification).not.toHaveBeenCalled();
    Object.assign(notification, { permission: 'granted' });
    stream.next(hit);
    await flushPromises();
    expect(notification).toHaveBeenCalledOnce();
    expect(wallet.alerts).toEqual([alert]);
    notification.mockImplementation(function () {});
    stream.next(hit);
    await flushPromises();
    expect(wallet.alerts).toEqual([]);
  });

  it('coalesces in-flight pushes and never consumes an edited alert at the old position', async () => {
    const { wallet, push, stream } = await subscribe([{ token: 'XOR', price: '1', once: true, type: 'raise' }]);
    const delivery = Promise.withResolvers<boolean>();
    push.mockReturnValueOnce(delivery.promise);
    const hit = { '0xab': '1000000000000000000' };
    stream.next(hit);
    stream.next(hit);
    expect(push).toHaveBeenCalledOnce();
    expect(wallet.alerts).toHaveLength(1);
    const replacement: Alert = { token: 'XOR', price: '2', type: 'raise', once: true };
    wallet.alerts = [replacement];
    delivery.resolve(true);
    await flushPromises();
    expect(wallet.alerts).toEqual([replacement]);
  });

  it('leaves a recurring alert armed if the price recovers during delivery', async () => {
    const { push, stream } = await subscribe([{ token: 'XOR', price: '1', once: false, type: 'raise' }]);
    const hit = { '0xab': '1000000000000000000' };
    stream.next(hit);
    stream.next({ '0xab': '0' });
    await flushPromises();
    stream.next(hit);
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('uses the Pinia wallet store to mark matching alerts as notified', async () => {
    const setPriceAlertAsNotified = vi.fn();

    getWalletPiniaStoreMock.mockReturnValue({
      alerts: [{ token: 'XOR', price: '1', type: 'raise', wasNotified: false, once: false }],
      whitelistIdsBySymbol: {
        XOR: 'xor',
      },
      whitelist: {
        xor: { address: 'xor', symbol: 'XOR' },
      },
      removePriceAlert: vi.fn(),
      setPriceAlertAsNotified,
    });

    const alertsService = (await import('@/lib/soraneo-wallet/src/services/alerts')).default;
    vi.spyOn(alertsService, 'pushNotification').mockResolvedValue(true);

    const subscription = alertsService.createPriceAlertSubscription();
    subscription.next({ xor: '2000000000000000000' } as never);

    expect(alertsService.pushNotification).toHaveBeenCalledWith(
      expect.objectContaining({ address: 'xor' }),
      expect.stringContaining('raised')
    );
    await flushPromises();
    expect(setPriceAlertAsNotified).toHaveBeenCalledWith({ position: 0, value: true });
  });
});
