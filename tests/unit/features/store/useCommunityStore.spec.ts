import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { encodeAddress } from '@polkadot/util-crypto';

vi.mock('@polkadot/util-crypto', async (original) => await original());
const runtime = vi.hoisted(() => ({
  connected: true,
  address: '',
  connect: vi.fn(),
  notifications: vi.fn(),
  adapter: vi.fn((hooks: { onPending(): void }) => hooks),
  mount: vi.fn(),
}));
vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({
    isLoggedIn: {
      get value() {
        return runtime.connected;
      },
    },
    soraAddress: {
      get value() {
        return runtime.address;
      },
    },
    connectSoraWallet: runtime.connect,
  }),
}));
vi.mock('@/composables/useTransaction', () => ({
  useTransaction: () => ({ withNotifications: runtime.notifications }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/store/walletAdapter', () => ({ createStoreWalletAdapter: runtime.adapter }));
vi.mock('@sora/sora-pay/widget', () => ({ DEFAULT_MESSAGES: {}, mountSoraPay: runtime.mount }));
import { useCommunityStore } from '@/features/store/useCommunityStore';
import { STORE_MAINNET_GENESIS } from '@/features/store/client';

const recipient = encodeAddress(new Uint8Array(32).fill(3), 69);
const payer = encodeAddress(new Uint8Array(32).fill(2), 69);
const publicConfig = { version: 1, relayUrl: 'https://relay.example', merchantId: 'polkaswap-community', recipient };
const catalog = {
  enabled: true,
  version: 'v1',
  merchant: {
    id: 'polkaswap-community',
    name: 'Store',
    operatorName: 'Volunteers',
    supportEmail: 'support@example.test',
    dispatchPolicy: 'On demand',
    customsPolicy: 'Review before dispatch',
    privacyPolicy: 'Private',
    cancellationPolicy: 'Full XOR refund',
  },
  pricing: {
    kind: 'exact-xor',
    version: 'v1',
  },
  product: {
    id: 'sencha',
    name: 'Sencha',
    grams: 100,
    priceXor: '1.759225',
    packedGrams: 120,
    packagingGrams: 80,
    stockAvailable: null,
    fulfillmentMode: 'on-demand',
  },
  shipping: [{ id: 'ems500', countries: ['TW'], maxGrams: 500, priceXor: '1', label: 'EMS' }],
  chain: {
    genesisHash: STORE_MAINNET_GENESIS,
    assetId: '0x0200000000000000000000000000000000000000000000000000000000000000',
    decimals: 18,
    denomination: '1000000',
    recipient,
  },
};
const input = {
  quantity: 1,
  shipping: {
    name: 'Private Customer',
    country: 'TW',
    address1: 'Private Street',
    address2: '',
    city: 'Taipei',
    region: '',
    postalCode: '100',
  },
  contact: { kind: 'email' as const, value: 'customer@example.test' },
};
const storageKey = 'polkaswap:community-store:recovery:v1';
/** Frozen private-order fixture returned by the trusted relay. */
function savedOrder() {
  return {
    orderId: 'order_12345678',
    recoveryToken: 'a'.repeat(64),
    status: 'awaiting_payment',
    notificationStatus: 'pending',
    paymentRequest: {
      version: 1,
      merchant: { id: publicConfig.merchantId, name: 'Store' },
      chainGenesisHash: STORE_MAINNET_GENESIS,
      assetId: catalog.chain.assetId,
      decimals: 18,
      denomination: '1000000',
      payer,
      recipient,
      amountCodec: '2759225000000000000',
      reference: `sp_${'b'.repeat(32)}`,
      expiresAt: new Date(Date.now() + 1800000).toISOString(),
    },
  };
}
/** Mount a real owner scope so polling is cleaned up exactly as it is during navigation. */
function host() {
  let state!: ReturnType<typeof useCommunityStore>;
  const wrapper = mount(
    defineComponent({
      setup() {
        state = useCommunityStore();
        return () => h('div');
      },
    })
  );
  return { state, wrapper };
}
/** Mock network boundaries, preserving the real parsers and POST body construction. */
function transport(orderResponse: () => unknown = savedOrder) {
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('community-store.json')) return new Response(JSON.stringify(publicConfig));
    if (url.endsWith('/catalog')) return new Response(JSON.stringify(catalog));
    return new Response(JSON.stringify(orderResponse()));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
/** Simulate quota failure while leaving the existing recovery readable and removable. */
function blockStorageWrites() {
  vi.stubGlobal('sessionStorage', {
    getItem: sessionStorage.getItem.bind(sessionStorage),
    setItem: () => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    },
    removeItem: sessionStorage.removeItem.bind(sessionStorage),
  });
}
beforeEach(() => {
  sessionStorage.clear();
  runtime.connected = true;
  runtime.address = payer;
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('private store checkout lifecycle', () => {
  it('saves a durable order before payment and persists no shipping or contact data in recovery storage', async () => {
    const fetch = transport();
    const { state, wrapper } = host();
    await state.refreshCatalog();
    expect(state.isAvailable.value).toBe(true);
    await expect(state.createPayment(document.createElement('div'))).rejects.toThrow();
    await state.createOrder(input);
    expect(state.order.value?.status).toBe('awaiting_payment');
    const call = fetch.mock.calls.find(([url]) => url.endsWith('/orders'))!;
    const body = JSON.parse(String(call[1].body));
    expect(body.address).not.toHaveProperty('line2');
    expect(body.address).not.toHaveProperty('region');
    expect(body.address.name).toBe(input.shipping.name);
    expect(body).not.toHaveProperty('personalUseAccepted');
    const stored = sessionStorage.getItem(storageKey)!;
    expect(stored).toContain('recoveryToken');
    for (const privateText of ['Private Customer', 'Private Street', 'customer@example.test'])
      expect(stored).not.toContain(privateText);
    expect(runtime.notifications).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('restores an order after the create response was lost without reposting private details', async () => {
    let fail = true;
    const fetch = transport(() => {
      if (fail) throw new Error('offline');
      return savedOrder();
    });
    const first = host();
    await first.state.refreshCatalog();
    await first.state.createOrder(input);
    expect(first.state.order.value).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toContain('creationKey');
    first.wrapper.unmount();
    fail = false;
    const next = host();
    await next.state.refreshCatalog();
    expect(next.state.order.value?.orderId).toBe('order_12345678');
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/orders'))).toHaveLength(1);
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/recover-create'))).toBe(true);
    next.wrapper.unmount();
  });
  it.each(['awaiting_payment', 'shipped'])(
    'keeps only the creation key when a new %s order cannot be persisted',
    async (status) => {
      transport(() => ({ ...savedOrder(), status }));
      vi.stubGlobal('sessionStorage', {
        getItem: sessionStorage.getItem.bind(sessionStorage),
        setItem: vi
          .fn()
          .mockImplementationOnce(sessionStorage.setItem.bind(sessionStorage))
          .mockImplementationOnce(() => {
            throw new DOMException('Storage unavailable', 'QuotaExceededError');
          }),
      });
      const { state, wrapper } = host();
      await state.refreshCatalog();
      await state.createOrder(input);
      expect(state.error.value).toBe('communityStore.saveFailed');
      expect(sessionStorage.getItem(storageKey)).toContain('creationKey');
      expect(state.order.value).toBeNull();
      await expect(state.createPayment(document.createElement('div'))).rejects.toThrow('payment_unavailable');
      wrapper.unmount();
    }
  );
  it.each([
    ['789798', 'mistyped'],
    ['789798', 'a'.repeat(64)],
    ['order_12345678', 'mistyped'],
    ['order/12345678', 'a'.repeat(64)],
  ])('rejects malformed recovery details for %s before contacting the relay', async (id, token) => {
    const fetch = transport();
    const { state, wrapper } = host();
    await state.refreshCatalog();
    fetch.mockClear();
    expect(await state.recoverOrder(id, token)).toEqual({ ok: false, message: 'communityStore.recoverFailed' });
    expect(fetch).not.toHaveBeenCalled();
    expect(state.error.value).toBe('');
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    wrapper.unmount();
  });
  it('returns a private lookup failure to the form and accepts a corrected code', async () => {
    const fetch = transport();
    const { state, wrapper } = host();
    const { orderId, recoveryToken } = savedOrder();
    expect(await state.recoverOrder(orderId, recoveryToken)).toEqual({
      ok: false,
      message: 'communityStore.serviceUnavailable',
    });
    await state.refreshCatalog();
    fetch.mockResolvedValueOnce(new Response('private relay error', { status: 404 }));
    expect(await state.recoverOrder(orderId, 'b'.repeat(64))).toEqual({
      ok: false,
      message: 'communityStore.recoverFailed',
    });
    expect(state.error.value).toBe('');
    expect(state.order.value).toBeNull();
    expect(await state.recoverOrder(orderId, recoveryToken)).toEqual({ ok: true });
    expect(state.order.value?.orderId).toBe(orderId);
    wrapper.unmount();
  });
  it('keeps automatic session recovery errors on the page without a form submission', async () => {
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({ ...publicConfig, orderId: 'previous_order', recoveryToken: 'c'.repeat(64) })
    );
    transport();
    const { state, wrapper } = host();
    await state.refreshCatalog();
    expect(state.error.value).toBe('communityStore.recoverFailed');
    expect(state.order.value).toBeNull();
    wrapper.unmount();
  });
  it('preserves pending payments during recovery and rejects attempts to reset or pay again', async () => {
    transport(() => ({ ...savedOrder(), paymentPending: true }));
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.recoverOrder('order_12345678', 'a'.repeat(64));
    expect(state.order.value?.status).toBe('payment_pending');
    state.resetOrder();
    expect(state.order.value).not.toBeNull();
    await expect(state.createPayment(document.createElement('div'))).rejects.toThrow();
    wrapper.unmount();
  });
  it.each(['shipped', 'refunded'])('keeps a %s receipt viewable when storage is full', async (status) => {
    const original = savedOrder();
    const details =
      status === 'shipped'
        ? { tracking: 'parcel-123' }
        : { refund: { amountCodec: original.paymentRequest.amountCodec } };
    const fetch = transport(() => ({ ...original, status, ...details }));
    const saved = JSON.stringify({ ...publicConfig, orderId: 'previous_order', recoveryToken: 'c'.repeat(64) });
    sessionStorage.setItem(storageKey, saved);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    expect(state.order.value).toBeNull();
    blockStorageWrites();
    await state.recoverOrder(original.orderId, original.recoveryToken);
    expect(state.error.value).toBe('');
    expect(state.order.value).toMatchObject({ status, ...details });
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(original)));
    await state.refreshOrder();
    expect(state.status.value).toBe(status);
    await expect(state.createPayment(document.createElement('div'))).rejects.toThrow('payment_unavailable');
    state.resetOrder();
    expect(state.order.value).toBeNull();
    vi.unstubAllGlobals();
    transport(() => ({ ...original, orderId: 'previous_order' }));
    await state.createOrder(input);
    expect(sessionStorage.getItem(storageKey)).toBe(saved);
    await state.refreshCatalog();
    expect(state.order.value?.orderId).toBe('previous_order');
    expect(state.isAvailable.value).toBe(true);
    wrapper.unmount();
  });
  it('allows only completed receipts if the existing recovery cannot be read', async () => {
    const original = savedOrder();
    const fetch = transport(() => original);
    const setItem = vi.fn();
    const removeItem = vi.fn();
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
      setItem,
      removeItem,
    });
    const { state, wrapper } = host();
    await state.refreshCatalog();
    expect(state.isAvailable.value).toBe(false);
    await state.createOrder(input);
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/orders'))).toBe(false);
    const result = await state.recoverOrder(original.orderId, original.recoveryToken);
    expect(state.order.value).toBeNull();
    expect(result).toEqual({ ok: false, message: 'communityStore.recoverFailed' });
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...original, status: 'shipped' })));
    await state.recoverOrder(original.orderId, original.recoveryToken);
    expect(state.status.value).toBe('shipped');
    expect(state.error.value).toBe('');
    state.resetOrder();
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it.each(['awaiting_payment', 'payment_pending', 'paid', 'shipping_review', 'refund_pending', 'expired', 'review'])(
    'requires durable storage when recovering a %s order',
    async (status) => {
      const original = savedOrder();
      transport(() => ({ ...original, status }));
      const { state, wrapper } = host();
      await state.refreshCatalog();
      blockStorageWrites();
      const result = await state.recoverOrder(original.orderId, original.recoveryToken);
      expect(state.order.value).toBeNull();
      expect(result).toEqual({ ok: false, message: 'communityStore.recoverFailed' });
      await expect(state.createPayment(document.createElement('div'))).rejects.toThrow('payment_unavailable');
      wrapper.unmount();
    }
  );
  it('retains the current pending receipt when a different completed receipt cannot be persisted', async () => {
    const original = { ...savedOrder(), paymentPending: true };
    const fetch = transport(() => original);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.recoverOrder(original.orderId, original.recoveryToken);
    const saved = sessionStorage.getItem(storageKey);
    blockStorageWrites();
    fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...savedOrder(), orderId: 'other_order', status: 'shipped' }))
    );
    await state.recoverOrder('other_order', 'b'.repeat(64));
    expect(state.order.value?.orderId).toBe(original.orderId);
    expect(state.status.value).toBe('payment_pending');
    expect(sessionStorage.getItem(storageKey)).toBe(saved);
    wrapper.unmount();
  });
  it('keeps the saved receipt if storage access is revoked before clearing it', async () => {
    const original = { ...savedOrder(), status: 'refunded' };
    transport(() => original);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.recoverOrder(original.orderId, original.recoveryToken);
    vi.stubGlobal('sessionStorage', {
      removeItem: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
    state.resetOrder();
    expect(state.status.value).toBe('refunded');
    expect(state.error.value).toBe('communityStore.serviceUnavailable');
    wrapper.unmount();
  });
  it('waits for automatic recovery before accepting new order or recovery requests', async () => {
    sessionStorage.setItem(storageKey, JSON.stringify({ ...publicConfig, creationKey: crypto.randomUUID() }));
    const recovery = Promise.withResolvers<Response>();
    const fetch = transport()
      .mockResolvedValueOnce(new Response(JSON.stringify(publicConfig)))
      .mockResolvedValueOnce(new Response(JSON.stringify(catalog)))
      .mockReturnValueOnce(recovery.promise);
    const { state, wrapper } = host();
    const loading = state.refreshCatalog();
    await flushPromises();
    expect(fetch.mock.calls.at(-1)?.[0]).toMatch(/\/recover-create$/);
    await state.createOrder(input);
    await state.recoverOrder('another_order', 'b'.repeat(64));
    recovery.resolve(new Response(JSON.stringify(savedOrder())));
    await loading;
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(state.order.value?.orderId).toBe('order_12345678');
    expect(state.busy.value).toBe(false);
    wrapper.unmount();
  });
  it.each(['awaiting payment', 'offline'])('ignores a late poll (%s) after a newer payment update', async (result) => {
    const original = savedOrder();
    const fetch = transport(() => original);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    const poll = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(poll.promise);
    const pendingPoll = state.refreshOrder(false);
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...original, paymentPending: true })));
    await state.refreshOrder();
    expect(state.status.value).toBe('payment_pending');
    if (result === 'offline') poll.reject(new Error('offline'));
    else poll.resolve(new Response(JSON.stringify(original)));
    await pendingPoll;
    expect(state.status.value).toBe('payment_pending');
    expect(state.error.value).toBe('');
    await expect(state.createPayment(document.createElement('div'))).rejects.toThrow();
    wrapper.unmount();
  });
  it.each(['poll', 'recovery'])('ignores an outdated %s and a late wallet callback after payment', async (source) => {
    vi.useFakeTimers();
    const original = savedOrder();
    const fetch = transport(() => original);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    runtime.mount.mockReturnValueOnce(document.createElement('div'));
    const cleanup = await state.createPayment(document.createElement('div'));
    const { onPending } = runtime.adapter.mock.calls[0][0];
    const poll = Promise.withResolvers<Response>();
    fetch.mockReturnValueOnce(poll.promise);
    const pendingPoll =
      source === 'poll' ? state.refreshOrder(false) : state.recoverOrder(original.orderId, original.recoveryToken);
    onPending();
    if (source === 'recovery') await vi.advanceTimersByTimeAsync(8100);
    poll.resolve(new Response(JSON.stringify(original)));
    await pendingPoll;
    expect.soft(state.status.value).toBe('payment_pending');
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...original, status: 'paid' })));
    await vi.advanceTimersByTimeAsync(8000);
    onPending();
    expect(state.status.value).toBe('paid');
    cleanup();
    wrapper.unmount();
  });
  it('does not mount a payment control when confirmation starts during widget loading', async () => {
    transport();
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    const mounting = state.createPayment(document.createElement('div'));
    state.order.value = { ...state.order.value!, status: 'payment_pending' };
    await expect(mounting).rejects.toThrow('order_changed');
    expect(runtime.mount).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('keeps the original receipt when a status or recovery response identifies a different order', async () => {
    const original = savedOrder();
    const fetch = transport(() => original);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    const saved = sessionStorage.getItem(storageKey);
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...original, orderId: 'another_order' })));
    await state.refreshOrder();
    expect.soft(state.order.value?.orderId).toBe(original.orderId);
    expect.soft(state.error.value).toBe('communityStore.statusUnavailable');
    const result = await state.recoverOrder('another_order', 'b'.repeat(64));
    expect(result).toEqual({ ok: false, message: 'communityStore.recoverFailed' });
    expect(sessionStorage.getItem(storageKey)).toBe(saved);
    wrapper.unmount();
  });
  it('keeps browsing but disables new orders during relay outages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('community-store.json')) return new Response(JSON.stringify(publicConfig));
        throw new Error('offline');
      })
    );
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    expect(state.isAvailable.value).toBe(false);
    expect(state.order.value).toBeNull();
    expect(runtime.notifications).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('retains uncertain expired payments but allows a genuinely terminal order to be replaced', async () => {
    let response = { ...savedOrder(), status: 'expired', paymentPending: true };
    transport(() => response);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.recoverOrder('order_12345678', 'a'.repeat(64));
    state.resetOrder();
    expect(state.order.value).not.toBeNull();
    expect(sessionStorage.getItem(storageKey)).toContain('recoveryToken');
    response = { ...response, paymentPending: false };
    await state.refreshOrder();
    state.resetOrder();
    expect(state.order.value).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    wrapper.unmount();
  });
  it('refuses changed payment instructions returned by a status refresh', async () => {
    const original = savedOrder();
    let response = original;
    transport(() => response);
    const { state, wrapper } = host();
    await state.refreshCatalog();
    await state.createOrder(input);
    response = { ...original, paymentRequest: { ...original.paymentRequest, amountCodec: '1' } };
    await state.refreshOrder();
    expect(state.order.value?.paymentRequest.amountCodec).toBe(original.paymentRequest.amountCodec);
    expect(state.error.value).toBe('communityStore.statusUnavailable');
    wrapper.unmount();
  });
});
