import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';

import STooltip from '@/lib/soramitsu-ui/components/Tooltip/STooltip.vue';
import Tokens from '@/features/explore/pages/ExploreTokensPage.vue';
import { FPNumber } from '@/lib/substrate/math';
import { ETH, KnownAssets, VAL, VXOR, XOR } from '@/lib/substrate/sdk/assets/consts';
import en from '@/lang/en.json';

// The shared stub uses symbols as addresses, which reverses XOR and VAL.
vi.unmock('@/lib/substrate/sdk/assets/consts');
vi.mock('@/lib/substrate/sdk', () => import('@/lib/substrate/math'));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    whitelistAssets: [VXOR, VAL, ETH, XOR],
    assetDataByAddress: (address: string) => KnownAssets.get(address),
  }),
}));
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ indexerType: 'main', indexers: { main: { endpoint: 'https://example.invalid' } } }),
}));
const messages = new Map(Object.entries(en.tokens).map(([name, value]) => [`tokens.${name}`, value]));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => messages.get(key) ?? key,
    TranslationConsts: { TVL: 'TVL' },
  }),
}));
vi.mock('@/utils', async () => ({
  sortAssets: (await import('@/utils/asset-sort')).sortAssets,
  formatAmountWithSuffix: () => ({ amount: '0', suffix: '' }),
}));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ getAssetsSubset: (items: unknown[]) => items }));
vi.mock('@/lib/soraneo-wallet/src/consts', () => ({ FontWeightRate: { MEDIUM: 'medium' } }));
vi.mock('@/lib/soraneo-wallet/src/components/shared/AssetsFilter.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/HistoryPagination.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenAddress.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', async () => ({
  default: (await import('@tests/stubs/walletComponents')).tokenLogoStub,
}));
vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({ default: {} }));
vi.mock('@/indexer/queries/asset/assets', () => ({
  fetchTokensData: async () => ({
    [VAL.address]: market('2', '40'),
    [VXOR.address]: market('1', '20'),
    [ETH.address]: market('1000', '10'),
    [XOR.address]: market('4', '30'),
  }),
}));

/** Give price, TVL and asset order different leaders. */
function market(price: string, tvl: string) {
  return {
    priceUSD: new FPNumber(price),
    tvlUSD: new FPNumber(tvl),
    priceChangeDay: FPNumber.ZERO,
    priceChangeWeek: FPNumber.ZERO,
    volumeDayUSD: FPNumber.ZERO,
    velocity: FPNumber.ZERO,
  };
}

it('explains # and shows the native-first order only while it is selected', async () => {
  const wrapper = mount(Tokens, {
    global: {
      components: { STooltip },
      stubs: {
        's-tooltip': false,
        's-popover-panel': false,
        's-table': { props: ['data'], template: '<div><slot /></div>' },
        's-table-column': {
          props: ['label'],
          template: `<div>
            <slot name="header" />
            <template v-if="label === '#'">
              <slot v-for="(row, index) in $parent.data" :row="row" :index="index" />
            </template>
          </div>`,
        },
      },
    },
  });
  await flushPromises();
  const header = wrapper.get('button.explore-table-item-index--head');
  const price = wrapper.get('.sort-button');
  const symbols = () => wrapper.findAll('.explore-table-item-name').map((item) => item.text());
  const positions = () => wrapper.findAll('.explore-table-item-index--body').map((item) => item.text());

  expect(symbols()[0]).toBe('VAL');
  expect(header.attributes('aria-label')).toBe(en.tokens.rowOrderHint);
  expect(header.attributes('aria-pressed')).toBe('false');
  expect(wrapper.text()).not.toContain(en.tokens.assetOrder);

  await price.trigger('click');
  expect(symbols()[0]).toBe('ETH');
  expect(positions()).toEqual(['1', '2', '3', '4']);

  await header.trigger('focusin');
  await vi.waitFor(() => expect(document.body.textContent).toContain(en.tokens.rowOrderHint));
  await header.trigger('click');
  expect(document.body.textContent).not.toContain(en.tokens.rowOrderHint);
  expect(symbols()).toEqual(['XOR', 'VAL', 'ETH', 'VXOR']);
  expect(positions()).toEqual(['1', '2', '3', '4']);
  expect(header.attributes('aria-pressed')).toBe('true');
  expect(wrapper.text()).toContain(en.tokens.assetOrder);

  await price.trigger('click');
  expect(symbols()[0]).toBe('ETH');
  expect(header.attributes('aria-pressed')).toBe('false');
  expect(wrapper.text()).not.toContain(en.tokens.assetOrder);
});
