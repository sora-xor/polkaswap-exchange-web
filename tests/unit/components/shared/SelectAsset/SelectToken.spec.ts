import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import selectTokenSource from '@/components/shared/SelectAsset/SelectToken.vue?raw';
import button from '@/directives/button';
import { FilterOptions } from '@/lib/soraneo-wallet/src/types/common';
import SPopoverPanel from '@/lib/soramitsu-ui/components/Popover/SPopoverPanel';
import { SRadio, SRadioGroup } from '@/lib/soramitsu-ui/components/Radio';
import { KUSD, XOR } from '@/lib/substrate/sdk/assets/consts';

import type { AccountAsset, Asset, RegisteredAccountAsset, Whitelist } from '@/lib/substrate/sdk/assets/types';

const searchFocusSpy = vi.hoisted(() => vi.fn());

const assets: Asset[] = [
  { address: 'xor-address', symbol: 'XOR', name: 'SORA', decimals: 18, isMintable: true },
  { address: 'val-address', symbol: 'VAL', name: 'Validator', decimals: 18, isMintable: true },
  { address: 'custom-address', symbol: 'CUS', name: 'Custom', decimals: 18, isMintable: true },
];

/** Build a complete balance for a fixture with all funds transferable. */
const availableBalance = (transferable: string): AccountAsset['balance'] => ({
  free: transferable,
  total: transferable,
  transferable,
  reserved: '0',
  frozen: '0',
  bonded: '0',
  locked: '0',
});

const accountAssets: AccountAsset[] = [
  { ...assets[0], balance: availableBalance('1000000000000000000') },
  { ...assets[1], balance: availableBalance('2000000000000000000') },
  { ...assets[2], balance: availableBalance('3000000000000000000') },
];

const assetLookup = new Map<string, RegisteredAccountAsset>(
  accountAssets.map((asset) => [
    asset.address,
    {
      ...asset,
      externalAddress: asset.address,
      externalDecimals: asset.decimals,
      externalBalance: '0',
    },
  ])
);

const whitelist: Whitelist = Object.fromEntries(
  accountAssets
    .filter((asset) => asset.address !== 'custom-address')
    .map((asset) => [
      asset.address,
      {
        symbol: asset.symbol,
        name: asset.name,
        decimals: asset.decimals,
        icon: '',
      },
    ])
);

const assetsStoreMock = {
  assetDataByAddress: vi.fn((address?: string) => (address ? (assetLookup.get(address) ?? null) : null)),
};

const walletStoreMock = {
  whitelist,
  whitelistIdsBySymbol: {},
  isLoggedIn: false,
  assets,
  accountAssets,
  pinnedAssets: [] as string[],
  addAsset: vi.fn(),
};

const settingsStoreMock = reactive({
  shouldBalanceBeHidden: false,
  libraryTheme: 'light',
  assetsFilter: FilterOptions.All,
  setAssetsFilter(value: FilterOptions) {
    this.assetsFilter = value;
  },
});

const DialogBaseStub = defineComponent({
  name: 'DialogBase',
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
    title: {
      type: String,
      default: '',
    },
    customClass: {
      type: String,
      default: '',
    },
    wrapperClass: {
      type: String,
      default: '',
    },
  },
  emits: ['update:visible', 'after-open'],
  template:
    '<div class="dialog-base-stub s-modal__modal" role="dialog" :data-custom-class="customClass" :data-wrapper-class="wrapperClass"><slot /></div>',
});

const SearchInputStub = defineComponent({
  name: 'SearchInput',
  inheritAttrs: false,
  props: {
    modelValue: {
      type: String,
      default: '',
    },
    placeholder: {
      type: String,
      default: '',
    },
  },
  emits: ['update:modelValue', 'clear'],
  setup(props, { attrs, expose }) {
    expose({
      focus: searchFocusSpy,
    });

    return () =>
      h('div', { class: ['search-input-stub', attrs.class] }, [
        h('input', {
          class: 'search-input-inner',
          value: props.modelValue,
          placeholder: props.placeholder,
        }),
      ]);
  },
});

const SelectAssetListStub = defineComponent({
  name: 'SelectAssetList',
  props: {
    assets: {
      type: Array,
      default: () => [],
    },
  },
  emits: ['click'],
  template: '<div class="select-asset-list-stub"></div>',
});

const getRenderedAssetAddresses = (wrapper: ReturnType<typeof mountComponent>): string[] => {
  const list = wrapper.getComponent(SelectAssetListStub);
  return ((list.props('assets') as RegisteredAccountAsset[] | undefined) ?? []).map((asset) => asset.address);
};

const waitForAssetsListHydration = async (): Promise<void> => {
  await nextTick();
  await new Promise<void>((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => setTimeout(resolve, 0));
      return;
    }

    setTimeout(resolve, 0);
  });
  await nextTick();
};

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    TranslationConsts: { Kensetsu: 'Kensetsu', Ceres: 'Ceres' },
  }),
}));

vi.mock('@/composables/useLoading', () => ({
  useLoading: () => ({
    loading: ref(false),
    withLoading: async <T>(callback: () => Promise<T> | T) => await callback(),
  }),
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => assetsStoreMock,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => settingsStoreMock,
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreMock,
}));

vi.mock('@/components/shared/SelectAsset/List.vue', () => ({
  default: SelectAssetListStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', () => ({
  default: DialogBaseStub,
}));

vi.mock('@/lib/soraneo-wallet/src/components/Input/SearchInput.vue', () => ({
  default: SearchInputStub,
}));

// Vitest aliases the UI composables to the same stub. Use the real radio model and prop handling.
vi.mock('@soramitsu-ui/ui/composables/passive-model', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...(await import('@/lib/soramitsu-ui/composables/passive-model')),
  ...(await import('@/lib/soramitsu-ui/composables/prop-type-filter')),
}));

vi.mock('@/lib/soraneo-wallet/src/components/AddAsset/AddAssetDetailsCard.vue', () => ({
  default: defineComponent({
    name: 'AddAssetDetailsCardStub',
    props: ['asset', 'theme', 'whitelist', 'whitelistIdsBySymbol', 'loading'],
    emits: ['add'],
    template: '<div class="add-asset-details-card-stub"></div>',
  }),
}));

vi.mock('@/components/shared/SelectAsset/utils', () => ({
  isSelectableAsset: (value: unknown) => Boolean(value && typeof value === 'object' && 'address' in value),
}));

vi.mock('@/utils', () => ({
  sortAssets: (a: { symbol?: string }, b: { symbol?: string }) => (a.symbol ?? '').localeCompare(b.symbol ?? ''),
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');

  const wallet = createWalletMock({
    components: {
      DialogBase: DialogBaseStub,
      SearchInput: SearchInputStub,
      TokenAddress: defineComponent({
        name: 'TokenAddress',
        template: '<div class="token-address-stub"></div>',
      }),
      AddAssetDetailsCard: defineComponent({
        name: 'AddAssetDetailsCard',
        template: '<div class="add-asset-details-card-stub"></div>',
      }),
    },
  });
  const api = {
    ...wallet.api,
    assets: {
      ...wallet.api.assets,
      isWhitelist: (asset: Asset, whitelistValue: Whitelist | Asset[] | string[] | undefined) => {
        if (Array.isArray(whitelistValue)) {
          return whitelistValue.some((item) =>
            typeof item === 'string' ? item === asset.address : item.address === asset.address
          );
        }

        return Boolean(whitelistValue?.[asset.address]);
      },
    },
    dex: { ...wallet.api.dex, poolBaseAssetsIds: [XOR.address, KUSD.address] },
  };
  return { ...wallet, api, default: { ...wallet.default, api } };
});

let SelectToken: typeof import('@/components/shared/SelectAsset/SelectToken.vue').default;
let STabs: typeof import('@/lib/soramitsu-ui/components/Tabs/STabsPanel.vue').default;
let STab: typeof import('@/lib/soramitsu-ui/components/Tabs/STab.vue').default;

const mountComponent = (props: Record<string, unknown> = {}) =>
  mount(SelectToken, {
    props: {
      visible: true,
      ...props,
    },
    global: {
      directives: { button },
      stubs: { 's-popover-panel': SPopoverPanel },
      components: {
        STabs,
        STab,
        SRadioGroup,
        SRadio,
      },
    },
  });

describe('SelectToken', () => {
  beforeEach(async () => {
    settingsStoreMock.assetsFilter = FilterOptions.All;
    searchFocusSpy.mockClear();
    assetsStoreMock.assetDataByAddress.mockReset();
    walletStoreMock.addAsset.mockClear();
    walletStoreMock.assets = assets;
    walletStoreMock.accountAssets = accountAssets;
    walletStoreMock.whitelist = whitelist;
    walletStoreMock.pinnedAssets = [];

    ({ default: SelectToken } = await import('@/components/shared/SelectAsset/SelectToken.vue'));
    ({ default: STabs } = await import('@/lib/soramitsu-ui/components/Tabs/STabsPanel.vue'));
    ({ default: STab } = await import('@/lib/soramitsu-ui/components/Tabs/STab.vue'));
  });

  it('renders the modal styling hooks used by the token selector theme overrides', () => {
    const wrapper = mountComponent();

    expect(wrapper.find('.dialog-base-stub').attributes('data-custom-class')).toBe('asset-select');
    expect(wrapper.find('.dialog-base-stub').attributes('data-wrapper-class')).toBe('asset-select-wrapper');
    expect(wrapper.find('.s-tabs--exchange').exists()).toBe(true);
    expect(wrapper.find('.token-search').exists()).toBe(true);
    expect(wrapper.find('.search-input-inner').attributes('placeholder')).toBe('selectToken.searchPlaceholder');
  });

  it('locks the tab tray to the same horizontal gutters as the production token modal', () => {
    expect(selectTokenSource).toContain('.s-tabs--exchange .el-tabs__header {');
    expect(selectTokenSource).toContain('width: calc(100% - 2 * #{$inner-spacing-big}) !important;');
    expect(selectTokenSource).toContain('.s-tabs--exchange .el-tabs__nav-wrap,');
    expect(selectTokenSource).toContain('.s-tabs--exchange .el-tabs__nav-scroll {');
    expect(selectTokenSource).toContain('width: 100%;');
  });

  it('loads the component through direct shared imports instead of the router lazy registry', () => {
    expect(selectTokenSource).not.toContain('lazyComponent(');
    expect(selectTokenSource).not.toContain("from '@/router'");
    expect(selectTokenSource).toContain("from '@/lib/soraneo-wallet/src/components/DialogBase.vue'");
  });

  it('keeps the custom asset details card out of the default selector bundle', () => {
    expect(selectTokenSource).toContain(
      "const AddAssetDetailsCard = createAsyncComponent(\n  () => import('@/lib/soraneo-wallet/src/components/AddAsset/AddAssetDetailsCard.vue')"
    );
    expect(selectTokenSource).not.toContain(
      "import WalletAddAssetDetailsCard from '@/lib/soraneo-wallet/src/components/AddAsset/AddAssetDetailsCard.vue'"
    );
  });

  it('defers asset list hydration until after the modal shell renders', async () => {
    const wrapper = mountComponent();

    expect(wrapper.find('.token-search').exists()).toBe(true);
    expect(wrapper.findComponent(SelectAssetListStub).exists()).toBe(false);

    await waitForAssetsListHydration();

    expect(wrapper.findComponent(SelectAssetListStub).exists()).toBe(true);
  });

  it('clears and focuses the search input when the selector opens', async () => {
    const wrapper = mountComponent({ visible: false });
    const vm = wrapper.vm as unknown as { query: string };

    vm.query = 'val';
    await nextTick();

    expect(searchFocusSpy).not.toHaveBeenCalled();

    await wrapper.setProps({ visible: true });
    await nextTick();
    await nextTick();

    expect(vm.query).toBe('');
    expect(searchFocusSpy).toHaveBeenCalledTimes(1);
  });

  it('refocuses the search input after the modal focus trap finishes opening without clearing input', async () => {
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as { query: string };

    await nextTick();
    await nextTick();
    searchFocusSpy.mockClear();
    vm.query = 'xor';

    wrapper.getComponent(DialogBaseStub).vm.$emit('after-open');
    await nextTick();

    expect(vm.query).toBe('xor');
    expect(searchFocusSpy).toHaveBeenCalledTimes(1);
  });

  it('skips balance hydration for disconnected selectors', async () => {
    const wrapper = mountComponent({ connected: false });

    await waitForAssetsListHydration();

    expect(assetsStoreMock.assetDataByAddress).not.toHaveBeenCalled();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(expect.arrayContaining(['xor-address', 'val-address']));
  });

  it('switches the search placeholder when the custom tab is selected', async () => {
    const wrapper = mountComponent();
    const tabs = wrapper.findAll('.el-tabs__item');

    expect(tabs).toHaveLength(2);

    await tabs[1]?.trigger('click');
    await nextTick();

    expect(wrapper.find('.search-input-inner').attributes('placeholder')).toBe('selectToken.custom.search');
    expect(searchFocusSpy).toHaveBeenCalled();
  });

  it('opens Show All in the Pool picker and filters and resets only eligible base assets', async () => {
    walletStoreMock.assets = [...assets, XOR, KUSD];
    walletStoreMock.whitelist = {
      ...whitelist,
      [XOR.address]: { ...XOR, icon: '' },
      [KUSD.address]: { ...KUSD, icon: '' },
    };
    const wrapper = mountComponent({ isAddLiquidity: true, isFirstTokenSelected: true, disabledCustom: true });
    await waitForAssetsListHydration();
    expect(getRenderedAssetAddresses(wrapper)).toEqual([KUSD.address, XOR.address]);

    const dialog = wrapper.get('[role="dialog"]');
    const trigger = dialog.get('.assets-filter__button');
    const openMenu = async () => {
      await trigger.trigger('click');
      expect(trigger.attributes('aria-expanded')).toBe('true');
      return dialog.get('.token-filter-options .assets-filter');
    };
    const chooseCategory = async (name: string) => {
      const menu = await openMenu();
      const option = menu.findAll('[role="radio"]').find((item) => item.text() === name);
      expect(option).toBeDefined();
      await option!.trigger('click');
      await nextTick();
      expect(trigger.attributes('aria-expanded')).toBe('false');
      expect(dialog.find('.assets-filter').exists()).toBe(false);
    };

    await chooseCategory('Kensetsu');
    expect(trigger.text()).toContain('KENSETSU');
    expect(getRenderedAssetAddresses(wrapper)).toEqual([KUSD.address]);

    await chooseCategory('Ceres');
    expect(getRenderedAssetAddresses(wrapper)).toEqual([]);
    const menu = await openMenu();
    await menu.get('.assets-filter__text--reset').trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(getRenderedAssetAddresses(wrapper)).toEqual([KUSD.address, XOR.address]);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('keeps Custom disabled for the Pool base and available for the second token', async () => {
    const wrapper = mountComponent({ isAddLiquidity: true, isFirstTokenSelected: true, disabledCustom: true });
    const custom = wrapper.findAll('[role="tab"]')[1];
    expect(custom.attributes('aria-disabled')).toBe('true');
    await custom.trigger('click');
    expect(custom.attributes('aria-selected')).toBe('false');

    await wrapper.setProps({ isFirstTokenSelected: false, disabledCustom: false });
    await custom.trigger('click');
    expect(custom.attributes('aria-selected')).toBe('true');
    expect(wrapper.get('.search-input-inner').attributes('placeholder')).toBe('selectToken.custom.search');
  });

  it('renders the missing-token message inside the padded Custom tab content', async () => {
    const wrapper = mountComponent();
    await wrapper.findAll('.el-tabs__item')[1].trigger('click');

    wrapper.getComponent(SearchInputStub).vm.$emit('update:modelValue', '8');
    await nextTick();

    expect(wrapper.get('.asset-select__info').text()).toBe('selectToken.custom.notFound');
  });

  it('shows only whitelisted tokens in the assets tab and leaves non-whitelist assets in custom', async () => {
    const wrapper = mountComponent();
    const tabs = wrapper.findAll('.el-tabs__item');

    await waitForAssetsListHydration();

    expect(getRenderedAssetAddresses(wrapper)).toEqual(expect.arrayContaining(['xor-address', 'val-address']));
    expect(getRenderedAssetAddresses(wrapper)).not.toContain('custom-address');

    await tabs[1]?.trigger('click');
    await nextTick();

    expect(getRenderedAssetAddresses(wrapper)).toEqual(['custom-address']);
  });

  it('reads each transferable balance once per list and keeps the result while typing', async () => {
    let reads = 0;
    const tokens = Array.from({ length: 256 }, (_, i) => ({
      ...assets[0],
      address: `asset-${i}`,
      symbol: `TOKEN${(i * 67) % 256}`,
    }));
    walletStoreMock.assets = tokens;
    walletStoreMock.whitelist = Object.fromEntries(tokens.map((asset) => [asset.address, whitelist['xor-address']]));
    for (const [i, token] of tokens.entries()) {
      assetsStoreMock.assetDataByAddress.mockImplementationOnce(() => ({
        ...assetLookup.get('xor-address')!,
        ...token,
        balance: {
          ...accountAssets[0].balance,
          get transferable() {
            reads++;
            return i % 2 ? '1' : '0';
          },
        },
      }));
    }
    const wrapper = mountComponent({ connected: true });
    await waitForAssetsListHydration();

    expect(getRenderedAssetAddresses(wrapper)).toHaveLength(tokens.length);
    wrapper.getComponent(SearchInputStub).vm.$emit('update:modelValue', 'token1');
    await nextTick();
    const matches = tokens.filter((token) => token.symbol.startsWith('TOKEN1'));
    expect(getRenderedAssetAddresses(wrapper)).toHaveLength(matches.length);
    expect(assetsStoreMock.assetDataByAddress).toHaveBeenCalledTimes(tokens.length);
    expect(reads).toBe(tokens.length);
    wrapper.unmount();
  });

  it('prioritizes positive codec balances and refreshes on a balance change', async () => {
    const balance = reactive({ ...accountAssets[0].balance, transferable: '340282366920938463463374607431768211455' });
    const xor = { ...assetLookup.get('xor-address')!, balance };
    const val = {
      ...assetLookup.get('val-address')!,
      balance: { ...accountAssets[1].balance, transferable: '340282366920938463463374607431768211456' },
    };
    assetsStoreMock.assetDataByAddress.mockImplementation((address) => (address === xor.address ? xor : val));
    const wrapper = mountComponent({ connected: true });
    await waitForAssetsListHydration();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['xor-address', 'val-address']);

    balance.transferable = '0';
    await nextTick();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['val-address', 'xor-address']);
    wrapper.unmount();
  });

  it('preserves pin order across searches and reorders when the pins change', async () => {
    const pins = reactive(['xor-address']);
    walletStoreMock.pinnedAssets = pins;
    const wrapper = mountComponent();

    await waitForAssetsListHydration();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['xor-address', 'val-address']);
    const search = wrapper.getComponent(SearchInputStub);
    search.vm.$emit('update:modelValue', ' a ');
    await nextTick();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['xor-address', 'val-address']);
    pins.unshift('val-address');
    await nextTick();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['val-address', 'xor-address']);
    search.vm.$emit('update:modelValue', 'XOR-ADDRESS');
    await nextTick();
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['xor-address']);
    wrapper.unmount();
  });

  it('excludes the paired asset before lookup and applies the caller filter on both tabs', async () => {
    const filter = vi.fn((token: AccountAsset) => token.address !== 'val-address');
    const wrapper = mountComponent({ connected: true, asset: assets[0], filter });
    await waitForAssetsListHydration();
    expect(assetsStoreMock.assetDataByAddress).not.toHaveBeenCalledWith('xor-address');
    expect(getRenderedAssetAddresses(wrapper)).toEqual([]);
    await wrapper.findAll('.el-tabs__item')[1].trigger('click');
    expect(getRenderedAssetAddresses(wrapper)).toEqual(['custom-address']);
    expect(filter).toHaveBeenCalledWith(expect.objectContaining({ address: 'custom-address' }));
    wrapper.unmount();
  });

  it('does not render the empty asset list until whitelist-backed assets are ready', async () => {
    walletStoreMock.whitelist = {};

    const wrapper = mountComponent();

    await waitForAssetsListHydration();

    expect(wrapper.findComponent(SelectAssetListStub).exists()).toBe(false);
    expect(wrapper.text()).not.toContain('selectToken.emptyListMessage');
  });
});
