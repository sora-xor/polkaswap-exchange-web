import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

import { api } from '@/lib/soraneo-wallet/src/api';
import AddAsset from '@/lib/soraneo-wallet/src/components/AddAsset/AddAsset.vue';
import { AddAssetTabs, RouteNames } from '@/lib/soraneo-wallet/src/consts';
import { navigateWallet } from '@/platform/wallet/navigation';
import { FilterOptions } from '@/types/common';

vi.mock('@/platform/wallet/navigation', () => ({ navigateWallet: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => ({ t: (key: string) => key, TranslationConsts: { NFT: 'NFT' } }),
}));
vi.mock('@/lib/soraneo-wallet/src/composables/useNotification', () => ({
  useNotification: () => ({ t: (key: string) => key }),
}));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

const token = { address: 'asset-1', symbol: 'XOR', name: 'SORA', decimals: 18, isMintable: true };
const nft = { ...token, address: 'asset-2', symbol: 'ART', name: 'Artwork', content: 'art', description: 'Art' };
const other = { ...token, address: '0x0312', symbol: 'XYZ', name: 'Other' };
const wallet = reactive({
  assetsFilter: FilterOptions.All,
  assets: [token, nft, other],
  accountAssets: [] as (typeof token)[],
  accountAssetsAddressTable: {},
  whitelist: {},
  getWhitelist: vi.fn(),
});

/** Keep both real tab instances mounted so switching tabs exercises Vue's cache. */
function mountPicker() {
  return mount(AddAsset, {
    global: {
      directives: { loading: {} },
      stubs: {
        WalletBase: { template: '<div><button class="back" @click="$emit(\'back\')" /><slot /></div>' },
        STabs: { name: 'STabs', template: '<div><slot /></div>' },
        STab: true,
        SearchInput: { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
        AssetsFilter: true,
        AssetList: {
          name: 'AssetList',
          props: ['assets', 'selected'],
          emits: ['click'],
          template: `<div>
            <button v-for="asset in assets" :key="asset.address" @click="$emit('click', asset)">{{ asset.symbol }}</button>
            <slot v-if="!assets.length" name="list-empty" />
          </div>`,
        },
        AddAssetDetailsCard: true,
        SButton: { template: '<button><slot /></button>' },
      },
    },
  });
}

describe('Wallet AddAsset tabs', () => {
  beforeEach(() => {
    vi.spyOn(api.assets, 'isNft').mockImplementation((asset) => !!asset.content);
    vi.spyOn(api.assets, 'isWhitelist').mockImplementation(
      ({ address }, whitelist) => !!address && !!whitelist[address]
    );
    wallet.assetsFilter = FilterOptions.All;
    wallet.whitelist = {};
    wallet.accountAssets = [];
    wallet.accountAssetsAddressTable = {};
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps token and NFT selections independent when switching tabs', async () => {
    const wrapper = mountPicker();
    const tabs = wrapper.getComponent({ name: 'STabs' });
    expect(wrapper.get('.asset-search-list button').text()).toBe(token.symbol);
    await wrapper.get('.asset-search-list button').trigger('click');
    expect(wrapper.find('.add-assets-button').exists()).toBe(true);

    tabs.vm.$emit('update:modelValue', AddAssetTabs.NFT);
    await nextTick();
    expect(wrapper.get('.asset-search-list button').text()).toBe(nft.symbol);
    expect(wrapper.find('.add-nfts-button').exists()).toBe(false);
    await wrapper.get('.asset-search-list button').trigger('click');

    tabs.vm.$emit('update:modelValue', AddAssetTabs.Token);
    await nextTick();
    await wrapper.get('.add-assets-button').trigger('click');
    expect(wrapper.getComponent({ name: 'AddAssetDetailsCard' }).props('selectAssets')).toEqual([token]);
  });

  it.each([
    ['token', token],
    ['nft', nft],
  ] as const)('keeps the %s selection through review and back', async (type, asset) => {
    const wrapper = mountPicker();
    expect(wallet.getWhitelist).toHaveBeenCalledOnce();
    if (type === 'nft') {
      wrapper.getComponent({ name: 'STabs' }).vm.$emit('update:modelValue', AddAssetTabs.NFT);
      await nextTick();
    }
    expect(wrapper.findComponent({ name: 'AssetsFilter' }).exists()).toBe(type === 'token');
    expect(wrapper.text()).not.toContain('addAsset.add');
    await wrapper.get('.asset-search-list button').trigger('click');
    await wrapper.get(type === 'token' ? '.add-assets-button' : '.add-nfts-button').trigger('click');
    expect(wrapper.find('.add-asset-tabs').exists()).toBe(false);
    expect(wrapper.getComponent({ name: 'AddAssetDetailsCard' }).props()).toMatchObject({
      selectAssets: [asset],
      assetTypeKey: type,
    });

    await wrapper.get('.back').trigger('click');
    expect(wrapper.find('.add-asset-tabs').exists()).toBe(true);
    expect(wrapper.getComponent({ name: 'AssetList' }).props('selected')).toEqual([asset]);
    expect(navigateWallet).not.toHaveBeenCalled();

    await wrapper.get('.back').trigger('click');
    expect(navigateWallet).toHaveBeenCalledExactlyOnceWith({ name: RouteNames.Wallet });
  });

  it('keeps tokens visible until verification data arrives and applies the wallet filter independently', async () => {
    const wrapper = mountPicker();
    const list = wrapper.get('.asset-search-list');
    expect(list.text()).toBe('XORXYZ');
    wallet.whitelist = { [token.address]: token };
    await nextTick();
    expect(list.text()).toBe('XOR');
    wrapper.getComponent({ name: 'AssetsFilter' }).vm.$emit('update:modelValue', false);
    await nextTick();
    expect(list.text()).toBe('XORXYZ');
    wallet.assetsFilter = FilterOptions.Synthetics;
    await nextTick();
    expect(list.text()).toBe('XYZ');
  });

  it('excludes attached assets and only reports exact matches in the applicable tab', async () => {
    wallet.accountAssets = [token, nft];
    wallet.accountAssetsAddressTable = { [token.address]: token, [nft.address]: nft };
    const wrapper = mountPicker();
    expect(wrapper.text()).toBe('XYZ');
    await wrapper.get('input').setValue(' xo ');
    expect(wrapper.text()).toBe('addAsset.empty');
    await wrapper.get('input').setValue(' xor ');
    expect(wrapper.text()).toBe('addAsset.alreadyAttached');
    await wrapper.get('input').setValue('ARTWORK');
    expect(wrapper.text()).toBe('addAsset.alreadyAttached');

    wrapper.getComponent({ name: 'STabs' }).vm.$emit('update:modelValue', AddAssetTabs.NFT);
    await nextTick();
    expect(wrapper.text()).toBe('addAsset.empty');
    await wrapper.get('input').setValue('xor');
    expect(wrapper.text()).toBe('addAsset.empty');
    await wrapper.get('input').setValue('ARTWORK');
    expect(wrapper.text()).toBe('addAsset.alreadyAttached');
  });
});
