import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/sdk';
import { KnownAssets } from '@/lib/substrate/sdk/assets/consts';
import Books from '@/features/explore/pages/ExploreBooksPage.vue';
import Pools from '@/features/explore/pages/ExplorePoolsPage.vue';
import Tokens from '@/features/explore/pages/ExploreTokensPage.vue';

const { readMarket, delay, formatTvl } = vi.hoisted(() => ({
  readMarket: vi.fn(),
  delay: vi.fn(),
  formatTvl: vi.fn(() => ({ amount: '0', suffix: '' })),
}));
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
const poolStore = reactive({ accountLiquidity: [] as { firstAddress: string; secondAddress: string }[] });
vi.mock('@/stores/pool', () => ({ usePoolStore: () => poolStore }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useFormattedAmount', () => ({ useFormattedAmount: () => ({ getAssetFiatPrice: () => null }) }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ getAssetsSubset: (items: unknown[]) => items, delay }));
vi.mock('@/utils', () => ({
  sortPools: () => 0,
  formatAmountWithSuffix: formatTvl,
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
    delay.mockReset();
    indexer.endpoint = 'https://first.example/graphql';
    assets.whitelistAssets = [asset('base')];
  });

  /** Only render the row count passed to the real market table. */
  const mountMarket = (parentLoading = false) => {
    const wrapper = mount(page, {
      props: { parentLoading },
      global: {
        stubs: {
          's-table': { props: ['data'], template: '<div class="market" :data-count="data.length" />' },
          's-table-column': true,
        },
        directives: { loading: () => undefined },
      },
    });
    return { wrapper, count: () => wrapper.get('.market').attributes('data-count') };
  };

  it('uses known assets until the whitelist arrives and only refreshes on address changes', async () => {
    assets.whitelistAssets = [];
    readMarket.mockResolvedValue(rows);
    mountMarket();
    await flushPromises();
    expect(readMarket).toHaveBeenCalledWith([...KnownAssets]);

    assets.whitelistAssets = [asset('base')];
    await flushPromises();
    expect(readMarket).toHaveBeenLastCalledWith([asset('base')]);
    assets.whitelistAssets = [{ ...asset('base'), name: 'Renamed' }];
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(2);
  });

  it('waits for the parent and reads once when both source inputs change together', async () => {
    const parent = Promise.withResolvers<void>();
    delay.mockReturnValueOnce(parent.promise);
    readMarket.mockResolvedValue(rows);
    const { wrapper } = mountMarket(true);
    assets.whitelistAssets = [asset('new')];
    await flushPromises();
    expect(readMarket).not.toHaveBeenCalled();
    await wrapper.setProps({ parentLoading: false });
    parent.resolve();
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(1);
    expect(readMarket).toHaveBeenCalledWith([asset('new')]);

    indexer.endpoint = 'https://second.example/graphql';
    assets.whitelistAssets = [asset('replacement')];
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(2);
    expect(readMarket).toHaveBeenLastCalledWith([asset('replacement')]);
  });

  it('stops waiting for a busy parent when the page unmounts', async () => {
    const wait = Promise.withResolvers<void>();
    delay.mockReturnValueOnce(wait.promise).mockReturnValue(new Promise(() => {}));
    const { wrapper } = mountMarket(true);
    wrapper.unmount();
    wait.resolve();
    await flushPromises();
    expect(delay).toHaveBeenCalledTimes(1);
    expect(readMarket).not.toHaveBeenCalled();
  });

  it('skips a queued refresh after leaving the page', async () => {
    const pending = Promise.withResolvers<unknown>();
    readMarket.mockReturnValueOnce(pending.promise);
    const { wrapper } = mountMarket();
    assets.whitelistAssets = [asset('replacement')];
    await nextTick();
    wrapper.unmount();
    pending.resolve(rows);
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(1);
  });

  it('discards pending results from the previous endpoint and clears rows when disabled', async () => {
    const oldRead = Promise.withResolvers<unknown>();
    const newRead = Promise.withResolvers<unknown>();
    readMarket.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
    const { count } = mountMarket();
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
    const { count } = mountMarket();
    await flushPromises();
    expect(readMarket).not.toHaveBeenCalled();

    indexer.endpoint = 'https://first.example/graphql';
    await flushPromises();
    expect(count()).toBe('1');

    assets.whitelistAssets = [asset('interim')];
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(2);
    expect(count()).toBe('0');

    assets.whitelistAssets = [asset('superseded')];
    await nextTick();
    assets.whitelistAssets = [asset('replacement')];
    await nextTick();
    expect(readMarket).toHaveBeenCalledTimes(2);
    pending.resolve(rows);
    await flushPromises();
    expect(readMarket).toHaveBeenCalledTimes(3);
    expect(readMarket).toHaveBeenLastCalledWith([asset('replacement')]);
    expect(count()).toBe('0');
  });
});

it('formats only visible pools and ranks the filtered page after navigation, search or account changes', async () => {
  indexer.endpoint = 'https://first.example/graphql';
  readMarket.mockReset().mockResolvedValue(
    Array.from({ length: 12 }, (_, index) => ({
      baseAssetId: 'base',
      targetAssetId: `quote-${index}`,
      apy: FPNumber.ZERO,
      tvlUSD: new FPNumber(index),
    }))
  );
  formatTvl.mockClear();

  const wrapper = mount(Pools, {
    global: {
      stubs: {
        's-table': {
          props: ['data'],
          template: '<div><span v-for="row in data">{{ row.rank }} {{ row.targetAsset.symbol }}</span></div>',
        },
        's-table-column': true,
        HistoryPagination: { template: `<button @click="$emit('pagination-click', 'next')"></button>` },
      },
      directives: { loading: () => undefined },
    },
  });
  await flushPromises();
  const labels = () => wrapper.findAll('span').map((node) => node.text());
  expect(labels()[0]).toBe('1 quote-11');
  expect(formatTvl).toHaveBeenCalledTimes(10);

  await wrapper.get('button').trigger('click');
  expect(labels()).toEqual(['11 quote-1', '12 quote-0']);
  expect(formatTvl).toHaveBeenCalledTimes(12);

  await wrapper.setProps({ exploreQuery: 'quote-2' });
  expect(labels()).toEqual(['1 quote-2']);
  expect(formatTvl).toHaveBeenCalledTimes(13);

  poolStore.accountLiquidity = [{ firstAddress: 'base', secondAddress: 'quote-5' }];
  await wrapper.setProps({ exploreQuery: '', isAccountItemsOnly: true });
  expect(labels()).toEqual(['1 quote-5']);
  poolStore.accountLiquidity = [];
  await nextTick();
  expect(labels()).toEqual([]);
  expect(readMarket).toHaveBeenCalledTimes(1);
});
