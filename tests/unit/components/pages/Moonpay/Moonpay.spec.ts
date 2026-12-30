import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bridge, createWidgetUrl, moonpay, stopPolling, wallet } from './moonpayFixture';
import { MoonpayNotifications } from '@/features/deposit/components/moonpay/consts';
import Moonpay from '@/features/deposit/components/moonpay/Moonpay.vue';
import type { MoonpayTransaction } from '@/utils/moonpay';

/** Mount the dialog without starting a real payment or polling request. */
const mountComponent = (
  props: {
    currencyCode?: 'eth';
    baseCurrencyAmount?: string;
    receivingAddress?: string;
    autoPrepareBridge?: boolean;
    addressHint?: string;
  } = {}
) => mount(Moonpay, { props });

const guidedProps = {
  currencyCode: 'eth' as const,
  baseCurrencyAmount: '25',
  receivingAddress: '0x' + '1'.repeat(40),
  autoPrepareBridge: false,
};

/** Build a matching provider record, allowing each test to remove one piece of evidence. */
function guidedTransaction(overrides: Record<string, unknown> = {}): MoonpayTransaction {
  return {
    id: 'guided-new',
    createdAt: new Date(Date.now() + 1000).toISOString(),
    status: 'completed',
    currency: { code: 'eth', type: 'crypto' },
    baseCurrency: { code: 'usd', type: 'fiat' },
    baseCurrencyAmount: 25,
    areFeesIncluded: true,
    externalTransactionId: '5FAKEADDRESS',
    walletAddress: guidedProps.receivingAddress,
    ...overrides,
  } as unknown as MoonpayTransaction;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Moonpay.vue', () => {
  it('rebuilds a closed guided checkout for the newly reviewed budget before reopening', async () => {
    moonpay.dialogVisibility = false;
    createWidgetUrl.mockImplementation((params) => `https://widget.example?amount=${params.baseCurrencyAmount}`);
    const wrapper = mountComponent({ currencyCode: 'eth', baseCurrencyAmount: '25', autoPrepareBridge: false });
    await vi.runAllTimersAsync();
    moonpay.dialogVisibility = true;
    await wrapper.vm.$nextTick();
    moonpay.pollingTimestamp = Date.now();
    moonpay.dialogVisibility = false;
    await wrapper.vm.$nextTick();
    await wrapper.setProps({ baseCurrencyAmount: '30' });
    await vi.runAllTimersAsync();
    moonpay.dialogVisibility = true;
    await vi.runAllTimersAsync();

    expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('https://widget.example?amount=30');
    expect(stopPolling).toHaveBeenCalled();
  });

  it('resumes the same hidden checkout without replacing its iframe or polling window', async () => {
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    createWidgetUrl.mockClear();
    moonpay.dialogVisibility = false;
    await wrapper.vm.$nextTick();
    await wrapper.setProps({ baseCurrencyAmount: '25.00' });
    moonpay.dialogVisibility = true;
    await vi.runAllTimersAsync();
    expect(bridge.createTransactionsPolling).toHaveBeenCalledTimes(1);
    expect(stopPolling).not.toHaveBeenCalled();
    expect(createWidgetUrl).not.toHaveBeenCalled();
  });

  it('does not reload a visible checkout or complete a changed plan with its old purchase', async () => {
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    createWidgetUrl.mockClear();
    await wrapper.setProps({ baseCurrencyAmount: '30' });
    moonpay.transactions = [guidedTransaction()];
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).not.toHaveBeenCalled();
    expect(moonpay.dialogVisibility).toBe(true);
    expect(wrapper.emitted('completed')).toBeUndefined();
    moonpay.dialogVisibility = false;
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).toHaveBeenLastCalledWith(expect.objectContaining({ baseCurrencyAmount: '30' }));
  });

  it('ignores delayed old-budget and old-window completions after a different budget is reopened', async () => {
    vi.setSystemTime(Date.parse('2026-09-25T00:00:00Z'));
    const originalCreatedAt = new Date().toISOString();
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    moonpay.dialogVisibility = false;
    await wrapper.vm.$nextTick();
    vi.setSystemTime(Date.now() + 10_000);
    await wrapper.setProps({ baseCurrencyAmount: '30' });
    moonpay.dialogVisibility = true;
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    moonpay.transactions = [
      guidedTransaction({ id: 'old-budget' }),
      guidedTransaction({ id: 'old-window', baseCurrencyAmount: 30, createdAt: originalCreatedAt }),
    ];
    await vi.runAllTimersAsync();
    expect(wrapper.emitted('completed')).toBeUndefined();
    const current = guidedTransaction({ id: 'new-budget', baseCurrencyAmount: 30 });
    moonpay.transactions = [current];
    await vi.runAllTimersAsync();
    expect(wrapper.emitted('completed')).toEqual([[current]]);
  });

  it.each([
    { currency: { code: 'eth_base', type: 'crypto' } },
    { currency: undefined },
    { baseCurrency: { code: 'eur', type: 'fiat' } },
    { baseCurrency: undefined },
    { baseCurrencyAmount: 30 },
    { baseCurrencyAmount: undefined },
    { areFeesIncluded: undefined },
    { areFeesIncluded: false },
    { areFeesIncluded: false, feeAmount: -1, extraFeeAmount: 0, networkFeeAmount: 1 },
    { externalTransactionId: 'another-sora-account' },
    { walletAddress: '0x' + '2'.repeat(40) },
    { walletAddress: undefined },
  ])('does not claim guided completion with mismatched or incomplete provider evidence (%j)', async (override) => {
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    moonpay.transactions = [guidedTransaction(override)];
    await vi.runAllTimersAsync();
    expect(wrapper.emitted('completed')).toBeUndefined();
    expect(moonpay.dialogVisibility).toBe(true);
  });

  it('matches the exact all-in USD budget when provider amounts exclude separate fees', async () => {
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    const transaction = guidedTransaction({
      areFeesIncluded: false,
      baseCurrencyAmount: 21.21,
      feeAmount: 2.99,
      extraFeeAmount: 0.21,
      networkFeeAmount: 0.59,
    });
    moonpay.transactions = [transaction];
    await vi.runAllTimersAsync();
    expect(wrapper.emitted('completed')).toEqual([[transaction]]);
  });

  it.each(['sora', 'ethereum'])('revokes and closes the old checkout when its %s account changes', async (kind) => {
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    if (kind === 'sora') wallet.account = { address: '5OTHERACCOUNT' };
    else await wrapper.setProps({ receivingAddress: '0x' + '2'.repeat(40) });
    moonpay.transactions = [guidedTransaction()];
    await vi.runAllTimersAsync();
    expect(moonpay.dialogVisibility).toBe(false);
    expect(stopPolling).toHaveBeenCalled();
    expect(wrapper.emitted('completed')).toBeUndefined();
  });

  it('stops a late-created polling handle after unmount rather than leaking it', async () => {
    const pending = Promise.withResolvers<typeof stopPolling>();
    bridge.createTransactionsPolling.mockReturnValueOnce(pending.promise);
    const stop = vi.fn();
    const wrapper = mountComponent(guidedProps);
    wrapper.unmount();
    pending.resolve(stop);
    await vi.runAllTimersAsync();
    expect(stop).toHaveBeenCalledOnce();
    expect(bridge.createTransactionsPolling).toHaveBeenCalledOnce();
  });

  it.each(['resolved', 'rejected'])(
    'waits for a stale poll to settle (%s) before starting its replacement',
    async (result) => {
      const pending = Promise.withResolvers<typeof stopPolling>();
      bridge.createTransactionsPolling.mockReturnValueOnce(pending.promise);
      const wrapper = mountComponent(guidedProps);
      moonpay.dialogVisibility = false;
      await wrapper.vm.$nextTick();
      await wrapper.setProps({ baseCurrencyAmount: '30' });
      moonpay.dialogVisibility = true;
      await wrapper.vm.$nextTick();
      expect(bridge.createTransactionsPolling).toHaveBeenCalledOnce();

      const stopPrevious = vi.fn();
      if (result === 'resolved') pending.resolve(stopPrevious);
      else pending.reject(new Error('previous polling request failed'));
      await vi.runAllTimersAsync();

      expect(stopPrevious).toHaveBeenCalledTimes(result === 'resolved' ? 1 : 0);
      expect(bridge.createTransactionsPolling).toHaveBeenCalledTimes(2);
      expect(stopPolling).not.toHaveBeenCalled();
      wrapper.unmount();
      expect(stopPolling).toHaveBeenCalledOnce();
    }
  );

  it('keeps a valid long widget budget separate from the provider evidence limit', async () => {
    const budget = '9'.repeat(32);
    const wrapper = mountComponent({ ...guidedProps, baseCurrencyAmount: budget });
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).toHaveBeenCalledWith(expect.objectContaining({ baseCurrencyAmount: budget }));
    moonpay.pollingTimestamp = Date.now();
    moonpay.transactions = [guidedTransaction({ baseCurrencyAmount: budget })];
    await vi.runAllTimersAsync();
    expect(wrapper.emitted('completed')).toBeUndefined();
    expect(moonpay.dialogVisibility).toBe(true);
  });

  it('initialises the widget URL via Moonpay API', async () => {
    const wrapper = mountComponent();

    await vi.runAllTimersAsync();
    await wrapper.vm.$nextTick();

    expect(bridge.withApi).toHaveBeenCalledTimes(1);
    expect(bridge.initMoonpayApi).toHaveBeenCalled();
    expect(createWidgetUrl).toHaveBeenCalledWith({
      colorCode: '#112233',
      externalTransactionId: '5FAKEADDRESS',
      language: 'en',
    });
    expect(wrapper.vm.widgetUrl).toBe('https://widget.example');
    expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('https://widget.example');
  });

  it('matches the guided preview payment method and native Ethereum without unsigned address prefilling', async () => {
    const wrapper = mountComponent({ currencyCode: 'eth' });

    await vi.runAllTimersAsync();

    expect(createWidgetUrl).toHaveBeenCalledWith({
      colorCode: '#112233',
      externalTransactionId: '5FAKEADDRESS',
      language: 'en',
      currencyCode: 'eth',
      paymentMethod: 'credit_debit_card',
    });
    const params = createWidgetUrl.mock.calls[0]?.[0];
    expect(params).not.toHaveProperty('walletAddress');
    expect(params).not.toHaveProperty('walletAddresses');
    expect(params).not.toHaveProperty('defaultCurrencyCode');
    expect(params).not.toHaveProperty('lockAmount');
    expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('https://widget.example');
  });

  it('shows the receiving address above the checkout with a copy button, without sending it to MoonPay', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = mountComponent({ ...guidedProps, addressHint: guidedProps.receivingAddress });

    await vi.runAllTimersAsync();

    const hint = wrapper.get('[data-test-name="moonpayAddressHint"]');
    expect(hint.text()).toContain('getTs.cardDestination');
    expect(hint.get('code').text()).toBe(guidedProps.receivingAddress);
    expect(createWidgetUrl.mock.calls[0]?.[0]).not.toHaveProperty('walletAddress');
    await hint.get('button').trigger('click');
    await vi.runAllTimersAsync();
    expect(writeText).toHaveBeenCalledWith(guidedProps.receivingAddress);
    expect(hint.get('button').text()).toBe('assets.copied');

    await wrapper.setProps({ addressHint: '0x' + '2'.repeat(40) });
    expect(wrapper.get('[data-test-name="moonpayAddressHint"] button').text()).toBe('getTs.copyAddress');
    await wrapper.setProps({ addressHint: 'not-an-address' });
    expect(wrapper.find('[data-test-name="moonpayAddressHint"]').exists()).toBe(false);
  });

  it.each(['xor', 'eth_base', 'ETH', '', 'eth&walletAddress=unexpected'])(
    'does not open an unrestricted purchase when the requested currency is invalid: %s',
    async (currencyCode) => {
      const wrapper = mountComponent({ currencyCode: currencyCode as 'eth' });

      await vi.runAllTimersAsync();

      expect(createWidgetUrl).not.toHaveBeenCalled();
      expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('');
    }
  );

  it('updates the currency lock while no purchase is being polled', async () => {
    moonpay.dialogVisibility = false;
    const wrapper = mountComponent();
    await vi.runAllTimersAsync();

    await wrapper.setProps({ currencyCode: 'eth' });
    await vi.runAllTimersAsync();

    expect(createWidgetUrl).toHaveBeenLastCalledWith({
      colorCode: '#112233',
      externalTransactionId: '5FAKEADDRESS',
      language: 'en',
      currencyCode: 'eth',
      paymentMethod: 'credit_debit_card',
    });
  });

  it.each(['50', '50.25', '0.01'])(
    'carries the exact USD budget into the ETH widget: %s',
    async (baseCurrencyAmount) => {
      const wrapper = mountComponent({ currencyCode: 'eth', baseCurrencyAmount });
      await vi.runAllTimersAsync();
      const params = createWidgetUrl.mock.calls[0]?.[0];
      expect(params).toMatchObject({
        currencyCode: 'eth',
        paymentMethod: 'credit_debit_card',
        baseCurrencyCode: 'usd',
        baseCurrencyAmount,
        lockAmount: true,
      });
      expect(params).not.toHaveProperty('walletAddress');
      expect(params).not.toHaveProperty('walletAddresses');
      expect(params).not.toHaveProperty('quoteCurrencyAmount');
    }
  );

  it.each([
    '0',
    '0.00',
    '-1',
    '+1',
    '01',
    '.5',
    '5.',
    '1e2',
    'NaN',
    ' 20',
    '10.001',
    '',
    '9'.repeat(33),
    '20&walletAddress=bad',
  ])(
    'rejects a noncanonical or nonpositive USD budget without opening an unrestricted widget: %s',
    async (baseCurrencyAmount) => {
      const wrapper = mountComponent({ currencyCode: 'eth', baseCurrencyAmount });
      await vi.runAllTimersAsync();
      expect(createWidgetUrl).not.toHaveBeenCalled();
      expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('');
    }
  );

  it('requires an exact ETH lock when a USD budget is supplied', async () => {
    mountComponent({ baseCurrencyAmount: '20' });
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).not.toHaveBeenCalled();
  });

  it('updates the budget before purchase while preserving a widget already polling a purchase', async () => {
    moonpay.dialogVisibility = false;
    const wrapper = mountComponent({ currencyCode: 'eth', baseCurrencyAmount: '20' });
    await vi.runAllTimersAsync();
    await wrapper.setProps({ baseCurrencyAmount: '25.50' });
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).toHaveBeenLastCalledWith(expect.objectContaining({ baseCurrencyAmount: '25.50' }));
    moonpay.dialogVisibility = true;
    await wrapper.vm.$nextTick();
    moonpay.pollingTimestamp = Date.now();
    createWidgetUrl.mockClear();
    await wrapper.setProps({ baseCurrencyAmount: '30' });
    await vi.runAllTimersAsync();
    expect(createWidgetUrl).not.toHaveBeenCalled();
  });

  it('keeps the current widget during an active purchase when the currency prop changes', async () => {
    const wrapper = mountComponent({ currencyCode: 'eth' });
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.parse('2026-09-25T00:00:00.000Z');
    createWidgetUrl.mockClear();

    await wrapper.setProps({ currencyCode: undefined });
    await vi.runAllTimersAsync();

    expect(createWidgetUrl).not.toHaveBeenCalled();
    expect(wrapper.find('.iframe-widget').attributes('data-src')).toBe('https://widget.example');
  });

  it('stops polling when the wallet disconnects', async () => {
    mountComponent();

    expect(bridge.createTransactionsPolling).toHaveBeenCalledTimes(1);

    bridge.internalWallet.isLoggedIn.value = false;
    await vi.runAllTimersAsync();

    expect(stopPolling).toHaveBeenCalled();
  });

  it('prepares bridge transfer when a new completed transaction appears', async () => {
    vi.setSystemTime(Date.parse('2025-01-01T00:00:00.000Z'));
    mountComponent();

    moonpay.pollingTimestamp = Date.parse('2025-01-01T00:00:00.000Z');
    moonpay.transactions = [
      {
        id: 'tx-1',
        createdAt: '2025-01-01T00:00:01.000Z',
        status: 'completed',
      } as MoonpayTransaction,
    ];

    await vi.runAllTimersAsync();

    expect(bridge.setDialogVisibility).toHaveBeenCalledWith(false);
    expect(bridge.showNotification).toHaveBeenCalledWith(MoonpayNotifications.Success);
    expect(bridge.prepareMoonpayTxForBridgeTransfer).toHaveBeenCalledWith(moonpay.transactions[0], true);
  });

  it('emits a provider-completed purchase without starting an ETH bridge in the guided flow', async () => {
    vi.setSystemTime(Date.parse('2025-01-01T00:00:00.000Z'));
    const wrapper = mountComponent(guidedProps);
    await vi.runAllTimersAsync();
    moonpay.pollingTimestamp = Date.now();
    const transaction = guidedTransaction({ id: 'guided-tx' });
    moonpay.transactions = [transaction];
    await vi.runAllTimersAsync();

    expect(wrapper.emitted('completed')).toEqual([[transaction]]);
    expect(bridge.setDialogVisibility).toHaveBeenCalledWith(false);
    expect(stopPolling).toHaveBeenCalled();
    expect(bridge.prepareMoonpayTxForBridgeTransfer).not.toHaveBeenCalled();
    expect(bridge.showNotification).not.toHaveBeenCalled();
  });
});
