import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AssetOwnerDetails from '@/features/dashboard/pages/AssetOwnerDetailsPage.vue';
import type { OwnedAsset } from '@/features/dashboard/types';

const balanceSubscribe = vi.fn((emit: (value: { transferable: string }) => void) => ({ emit, unsubscribe: vi.fn() }));
const supplySubscribe = vi.fn((emit: (value: string) => void) => ({ emit, unsubscribe: vi.fn() }));
const assets = ref<OwnedAsset[]>([]);
const loggedIn = ref(true);
const address = ref('account-1');
const push = vi.fn();
const back = vi.fn();

vi.mock('@/lib/soraneo-wallet/src/api', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const { api } = createWalletMock();
  return {
    api: {
      ...api,
      assets: { ...api.assets, getAssetBalanceObservable: () => ({ subscribe: balanceSubscribe }) },
      apiRx: { query: { tokens: { totalIssuance: () => ({ subscribe: supplySubscribe }) } } },
    },
  };
});

vi.mock('@/composables/useInternalConnect', () => ({
  useInternalConnect: () => ({ isLoggedIn: loggedIn, soraAddress: address }),
}));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({
    get address() {
      return address.value;
    },
  }),
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ screenBreakpointClass: 'desktop' }) }));
vi.mock('@/stores/dashboard', () => ({
  useDashboardStore: () => ({
    get ownedAssets() {
      return assets.value;
    },
  }),
}));
vi.mock('@/composables/useLoading', () => ({
  useLoading: () => {
    const run = async (handler: () => unknown) => handler();
    return { withApi: run, withParentLoading: run, loading: ref(false) };
  },
}));
vi.mock('@/utils', () => ({ waitUntil: async (ready: () => boolean) => ready() }));
vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
  useRoute: () => ({ params: { asset: '0x01' } }),
  useRouter: () => ({ push, back }),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({ formatCodecNumber: (value: string) => value, getFiatAmountByCodecString: () => '10' }),
}));

vi.mock('@/components/shared/Widget/SupplyChart.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/shared/ui/async', () => ({ createAsyncComponent: () => ({ template: '<div />' }) }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenLogo.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/TokenAddress.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/FormattedAmount.vue', () => ({
  default: { props: ['value'], template: '<span>{{ value }}</span>' },
}));
vi.mock('@/modules/dashboard/components/BurnDialog.vue', () => ({
  default: { name: 'BurnDialog', props: ['visible'], template: '<div />' },
}));
vi.mock('@/modules/dashboard/components/MintDialog.vue', () => ({
  default: { name: 'MintDialog', props: ['visible'], template: '<div />' },
}));
vi.mock('@/modules/dashboard/components/SendTokenDialog.vue', () => ({
  default: { name: 'SendDialog', props: ['visible'], template: '<div />' },
}));

/** Mount the actual subscription lifecycle with controllable wallet emissions. */
const mountPage = () =>
  mount(AssetOwnerDetails, { global: { stubs: { 's-card': { template: '<section><slot /></section>' } } } });

describe('AssetOwnerDetails.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assets.value = [{ address: '0x01', name: 'Token', symbol: 'TKN', decimals: 18, isMintable: true, fiat: null }];
    loggedIn.value = true;
    address.value = 'account-1';
  });

  it('renders all six unavailable metrics in their original order with a tooltip on each', () => {
    const wrapper = mountPage();
    const titles = wrapper.findAll('.asset-stats-card__title');
    expect(titles.map((title) => title.text())).toEqual([
      'HOLDERS',
      'TOTAL TXNS',
      'MINTED',
      'MINT TXNS',
      'BURNED',
      'BURN TXNS',
    ]);
    for (const title of titles) {
      expect(title.get('[content="COMING SOON..."]').attributes('placement')).toBe('top');
    }
    expect(wrapper.findAll('.asset-stats-card__value').map((cell) => cell.text())).toEqual(Array(6).fill('N/A'));
  });

  it('clears dialogs and amounts on account change and ignores replaced callbacks', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const send = wrapper.get('.asset-balance button');
    const dialog = wrapper.getComponent({ name: 'SendDialog' });
    const oldBalance = balanceSubscribe.mock.results.at(-1)!.value;
    const oldSupply = supplySubscribe.mock.results.at(-1)!.value;
    expect(send.attributes('disabled')).toBeDefined();
    oldBalance.emit({ transferable: '100' });
    oldSupply.emit('200');
    await nextTick();
    expect(wrapper.get('.asset-balance .asset__value').text()).toBe('100');
    expect(wrapper.get('.asset-supply .asset__value').text()).toBe('200');
    await send.trigger('click');
    expect(dialog.props('visible')).toBe(true);

    address.value = 'account-2';
    expect(oldBalance.unsubscribe).toHaveBeenCalledOnce();
    expect(oldSupply.unsubscribe).toHaveBeenCalledOnce();
    await flushPromises();
    expect(dialog.props('visible')).toBe(false);
    expect(wrapper.get('.asset-balance .asset__value').text()).toBe('—');
    expect(wrapper.get('.asset-balance__info').text()).not.toContain('10');
    expect(wrapper.get('.asset-supply .asset__value').text()).toBe('—');

    const currentBalance = balanceSubscribe.mock.results.at(-1)!.value;
    const currentSupply = supplySubscribe.mock.results.at(-1)!.value;
    currentBalance.emit({ transferable: '300' });
    currentSupply.emit('400');
    oldBalance.emit({ transferable: '999' });
    oldSupply.emit('999');
    await nextTick();
    expect(wrapper.get('.asset-balance .asset__value').text()).toBe('300');
    expect(wrapper.get('.asset-supply .asset__value').text()).toBe('400');

    wrapper.unmount();
    expect(currentBalance.unsubscribe).toHaveBeenCalledOnce();
    expect(currentSupply.unsubscribe).toHaveBeenCalledOnce();
  });

  it.each(['logged out', 'missing asset'])('redirects to the asset list when %s', async (reason) => {
    if (reason === 'logged out') loggedIn.value = false;
    else assets.value = [];
    mountPage();
    await flushPromises();
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'AssetOwner' });
    expect(balanceSubscribe).not.toHaveBeenCalled();
    expect(supplySubscribe).not.toHaveBeenCalled();
  });

  it('keeps minting and liquidity disabled on a fixed non-divisible asset while allowing burns', async () => {
    assets.value[0].decimals = 0;
    assets.value[0].isMintable = false;
    const wrapper = mountPage();
    await flushPromises();
    const [mint, burn] = wrapper.findAll('.asset-supply-actions button');
    expect(mint.attributes('disabled')).toBeDefined();
    expect(wrapper.get('.asset-supply button').attributes('disabled')).toBeDefined();
    await burn.trigger('click');
    expect(wrapper.getComponent({ name: 'BurnDialog' }).props('visible')).toBe(true);
  });

  it('allows minting, navigation back and adding liquidity with XOR first', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('.asset-supply-actions button').trigger('click');
    expect(wrapper.getComponent({ name: 'MintDialog' }).props('visible')).toBe(true);
    await wrapper.get('.asset-owner-details-back').trigger('click');
    expect(back).toHaveBeenCalledOnce();
    await wrapper.get('.asset-supply button').trigger('click');
    expect(push).toHaveBeenCalledExactlyOnceWith({
      name: 'AddLiquidity',
      params: { first: 'XOR', second: '0x01' },
    });
  });
});
