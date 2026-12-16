import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import { Operation } from '@/lib/substrate/sdk';
import { MAX_TIMESTAMP as LIMIT_ORDER_LIFESPAN_MS } from '@/lib/substrate/sdk/orderBook/consts';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    networkFees: {
      [Operation.OrderBookPlaceLimitOrder]: '11',
      [Operation.Swap]: '22',
    },
  }),
}));

vi.mock('@/composables/useFormattedAmount', async () => {
  const { FPNumber } = await vi.importActual<typeof import('@/lib/substrate/sdk')>('@/lib/substrate/sdk');

  return {
    useFormattedAmount: () => ({
      getFPNumber: (value: string, decimals?: number) => new FPNumber(value || '0', decimals),
      formatCodecNumber: (value: string) => `formatted-${value}`,
      getFiatAmountByCodecString: (value: string) => `fiat-${value}`,
    }),
  };
});

vi.mock('@/composables/useSwapAmounts', async () => {
  const { ref } = await vi.importActual<typeof import('vue')>('vue');
  return { useSwapAmounts: () => ({ fromValue: ref('6.000000000000000001'), toValue: ref('2') }) };
});

vi.mock('@/composables/useOrderBook', async () => {
  const { ref } = await vi.importActual<typeof import('vue')>('vue');

  return {
    useOrderBook: () => ({
      baseValue: ref('2'),
      quoteValue: ref('3'),
      side: ref(PriceVariant.Buy),
      baseAsset: ref({ address: 'base', symbol: 'BASE', decimals: 18 }),
      quoteAsset: ref({ address: 'quote', symbol: 'QUOTE', decimals: 18 }),
    }),
  };
});

const language = ref('en');
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, language }),
}));

vi.mock('@/components/shared/TransactionDetails.vue', () => ({
  default: { template: '<div class="transaction-details-stub"><slot /></div>' },
}));

vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: {
    name: 'InfoLineStub',
    props: ['value'],
    template: '<div class="info-line-stub">{{ value }}</div>',
  },
}));

import TransactionDetails from '@/features/misc/components/order-book/TransactionDetails.vue';

describe('OrderBook TransactionDetails', () => {
  const expiryRow = '[label="orderBook.txDetails.expiryDate"]';

  afterEach(() => {
    vi.useRealTimers();
    language.value = 'en';
  });

  it('shows the localized 30-day limit expiry across a short month and updates when the language changes', async () => {
    vi.setSystemTime(new Date(2026, 0, 31, 12));
    const wrapper = mount(TransactionDetails, { props: { infoOnly: false } });

    expect(wrapper.get(expiryRow).text()).toBe('March 2, 2026');
    language.value = 'fr';
    await nextTick();
    expect(wrapper.get(expiryRow).text()).toBe('2 mars 2026');
  });

  it('omits expiry for market orders and shows it when switching to a limit order', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 12));
    const wrapper = mount(TransactionDetails, { props: { isMarketType: true } });

    expect(wrapper.find(expiryRow).exists()).toBe(false);
    await wrapper.setProps({ isMarketType: false });
    expect(wrapper.get(expiryRow).text()).toBe('January 13, 2027');
    await wrapper.setProps({ isMarketType: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes an open preview when the projected expiry crosses midnight and stops on unmount', async () => {
    vi.useFakeTimers();
    const midnight = new Date(2026, 2, 15).getTime();
    vi.setSystemTime(midnight - LIMIT_ORDER_LIFESPAN_MS - 1_000);
    const wrapper = mount(TransactionDetails);

    expect(wrapper.get(expiryRow).text()).toBe('March 14, 2026');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(wrapper.get(expiryRow).text()).toBe('March 15, 2026');
    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('denominates the fiat conversion in the locked token on both sides', () => {
    const limit = mount(TransactionDetails);
    limit.vm.quoteAsset.decimals = 6;
    limit.vm.baseAsset.decimals = 8;
    expect(limit.vm.lockedCodec).toBe('6000000');
    limit.vm.side = PriceVariant.Sell;
    expect(limit.vm.lockedCodec).toBe('200000000');
  });

  it('keeps the quoted market input separate from the limit price calculation', () => {
    const market = mount(TransactionDetails, { props: { isMarketType: true } });
    const limit = mount(TransactionDetails);
    expect(market.vm.locked).toBe('6.000000000000000001');
    expect(market.vm.lockedCodec).toBe('6000000000000000001');
    expect(limit.vm.locked).toBe('6');
    expect(limit.vm.lockedCodec).toBe('6000000000000000000');
    market.unmount();
    limit.unmount();
  });

  it('formats the swap fee for market orders and the place-limit-order fee for limit orders', () => {
    const marketWrapper = mount(TransactionDetails, { props: { isMarketType: true } });
    const limitWrapper = mount(TransactionDetails, { props: { isMarketType: false } });

    expect(marketWrapper.vm.networkFee).toBe('22');
    expect(marketWrapper.vm.formattedNetworkFee).toBe('formatted-22');
    expect(marketWrapper.text()).toContain('formatted-22');
    expect(limitWrapper.vm.networkFee).toBe('11');
    expect(limitWrapper.vm.formattedNetworkFee).toBe('formatted-11');
    expect(limitWrapper.text()).toContain('formatted-11');

    marketWrapper.unmount();
    limitWrapper.unmount();
  });
});
