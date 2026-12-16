import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/sdk';
import Books from '@/features/explore/pages/ExploreBooksPage.vue';
import Pools from '@/features/explore/pages/ExplorePoolsPage.vue';
import Tokens from '@/features/explore/pages/ExploreTokensPage.vue';

const readMarket = vi.hoisted(() => vi.fn());
vi.mock('@/indexer/queries/asset/assets', () => ({ fetchTokensData: readMarket }));
vi.mock('@/indexer/queries/pool/pools', () => ({ fetchPoolsData: readMarket }));
vi.mock('@/indexer/queries/orderBook/orderBooks', () => ({ fetchOrderBooks: readMarket }));

const indexer = reactive({ endpoint: 'https://first.example/graphql' });
const asset = (address: string) => ({ address, decimals: 18, symbol: address, name: address });
const assets = reactive({ whitelistAssets: [asset('base')], assetDataByAddress: asset });
vi.mock('@/stores/assets', () => ({ useAssetsStore: () => assets }));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ indexerType: 'main', indexers: { main: indexer } }),
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ isLoggedIn: false }) }));
vi.mock('@/stores/pool', () => ({ usePoolStore: () => ({ accountLiquidity: [] }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useFormattedAmount', () => ({ useFormattedAmount: () => ({ getAssetFiatPrice: () => null }) }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ getAssetsSubset: (items: unknown[]) => items }));
vi.mock('@/utils', () => ({
  formatAmountWithSuffix: () => ({ amount: '0', suffix: '' }),
  formatDecimalPlaces: () => '0',
}));
vi.mock('@/lib/soraneo-wallet/src/components/shared/AssetsFilter.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/HistoryPagination.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenAddress.vue', () => ({ default: {} }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({ default: {} }));
vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({ default: {} }));
vi.mock('@/components/shared/PairTokenLogo.vue', () => ({ default: {} }));
vi.mock('@/components/shared/PriceChange.vue', () => ({ default: {} }));
vi.mock('@/components/shared/Button/SortButton.vue', () => ({ default: {} }));

const pages = [
  { name: 'Tokens', page: Tokens, rows: { base: { priceUSD: null, volumeDayUSD: FPNumber.ZERO } } },
  { name: 'Pools', page: Pools, rows: [{ baseAssetId: 'base', targetAssetId: 'quote', apy: FPNumber.ZERO }] },
  { name: 'Books', page: Books, rows: [{ id: { base: 'base', quote: 'quote' }, stats: { volume: FPNumber.ZERO } }] },
];

describe.each(pages)('Explore $name data source changes', ({ page, rows }) => {
  beforeEach(() => {
    readMarket.mockReset();
    indexer.endpoint = 'https://first.example/graphql';
    assets.whitelistAssets = [asset('base')];
  });

  /** Only render the row count passed to the real market table. */
  const mountMarket = () => {
    const wrapper = mount(page, {
      global: {
        stubs: {
          's-table': { props: ['data'], template: '<div class="market" :data-count="data.length" />' },
          's-table-column': true,
        },
        directives: { loading: () => undefined },
      },
    });
    return () => wrapper.get('.market').attributes('data-count');
  };

  it('discards pending results from the previous endpoint and clears rows when disabled', async () => {
    const oldRead = Promise.withResolvers<unknown>();
    const newRead = Promise.withResolvers<unknown>();
    readMarket.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
    const count = mountMarket();
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(1);
    indexer.endpoint = 'https://second.example/graphql';
    await nextTick();
    oldRead.resolve(rows);
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(2);
    expect(count()).toBe('0');

    newRead.resolve(rows);
    await flushPromises();
    expect(count()).toBe('1');
    indexer.endpoint = '';
    await flushPromises();
    expect(count()).toBe('0');
    expect(readMarket).toHaveBeenCalledTimes(2);
  });

  it('withdraws previously displayed data and ignores a stale whitelist response if the new read fails', async () => {
    indexer.endpoint = '';
    const pending = Promise.withResolvers<unknown>();
    readMarket
      .mockResolvedValueOnce(rows)
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('offline'));
    const count = mountMarket();
    await flushPromises();
    expect(readMarket).not.toHaveBeenCalled();

    indexer.endpoint = 'https://first.example/graphql';
    await flushPromises();
    expect(count()).toBe('1');

    assets.whitelistAssets = [asset('interim')];
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(2);
    expect(count()).toBe('0');

    assets.whitelistAssets = [asset('replacement')];
    await nextTick();
    pending.resolve(rows);
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(3);
    expect(readMarket).toHaveBeenLastCalledWith([asset('replacement')]);
    expect(count()).toBe('0');
  });
});
