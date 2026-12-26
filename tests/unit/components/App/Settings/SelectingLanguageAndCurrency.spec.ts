import { flushPromises, shallowMount } from '@vue/test-utils';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pinia } from 'pinia';
import { defineComponent } from 'vue';

const walletApiStub = vi.hoisted(() => ({
  swap: { isALT: false },
}));
const storageStub = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
const settingsStorageStub = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
const walletConstsStub = vi.hoisted(() => ({
  TranslationConsts: {},
  IndexerType: {
    POLKASWAP: 'polkaswap',
  },
  SoraNetwork: {
    Test: 'test',
    Prod: 'prod',
  },
  LogoSize: {
    SMALL: 'small',
  },
  FontWeightRate: {
    MEDIUM: 'medium',
  },
  FontSizeRate: {
    MEDIUM: 'medium',
  },
}));
const walletTypesStub = vi.hoisted(() => ({
  FilterOptions: {},
}));
const connectionStub = vi.hoisted(() => ({
  nodeIsConnected: false,
}));
const walletStoreState = vi.hoisted(() => ({
  currency: 'usd' as Currency,
  currencies: [] as Array<{ key: string; symbol: string; name: string }>,
  setFiatCurrency: vi.fn((currency?: Currency) => {
    walletStoreState.currency = (currency ?? 'dai') as Currency;
    settingsStorageStub.set('currency', walletStoreState.currency);
  }),
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  return createWalletMock({
    api: walletApiStub,
    storage: storageStub,
    settingsStorage: settingsStorageStub,
    WALLET_CONSTS: walletConstsStub,
    WALLET_TYPES: walletTypesStub,
    connection: connectionStub,
  });
});
vi.mock('@/lib/soraneo-wallet/src/core', () => ({
  api: walletApiStub,
}));
vi.mock('@/lang', () => {
  const getLocale = () => 'en';
  const getSupportedLocale = (value: string) => value;
  const setDayJsLocale = vi.fn().mockResolvedValue(undefined);
  const setI18nLocale = vi.fn().mockResolvedValue(undefined);
  const i18n = {
    global: {
      t: vi.fn((key: string) => key),
      locale: {
        value: 'en',
      },
    },
  };
  return {
    __esModule: true,
    default: i18n,
    getLocale,
    getSupportedLocale,
    setDayJsLocale,
    setI18nLocale,
  };
});
vi.mock('@/utils/documentTitle', () => ({
  __esModule: true,
  updateDocumentTitle: vi.fn(),
}));
vi.mock('@/utils/fp-locale', () => ({
  __esModule: true,
  updateFpNumberLocale: vi.fn(),
}));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreState,
}));

let createPiniaInstance: (() => Pinia) | null = null;
let setActivePiniaInstance: ((pinia: Pinia) => void) | null = null;

beforeAll(async () => {
  const pinia = await import('pinia');
  createPiniaInstance = pinia.createPinia;
  setActivePiniaInstance = pinia.setActivePinia;
});

import selectLanguageDialogSource from '@/components/App/Settings/Language/SelectLanguageDialog.vue?raw';
import selectCurrencyDialogSource from '@/components/App/Settings/Currency/SelectCurrencyDialog.vue?raw';
import SelectLanguageDialog from '@/components/App/Settings/Language/SelectLanguageDialog.vue';
import SelectCurrencyDialog from '@/components/App/Settings/Currency/SelectCurrencyDialog.vue';
import { useSettingsStore } from '@/stores/settings';

import type { Currency } from '@/lib/soraneo-wallet/src/types/currency';

vi.mock('@/utils/staticAssets', () => ({
  resolveStaticAssetUrl: (value: string) => value,
  resolveVersionedStaticAssetUrl: (value: string) => value,
}));

const makeSettingsStore = () => {
  if (!createPiniaInstance || !setActivePiniaInstance) {
    throw new Error('Pinia was not initialized');
  }
  setActivePiniaInstance(createPiniaInstance());
  walletStoreState.currency = 'usd' as Currency;
  walletStoreState.currencies = [
    { key: 'usd', symbol: '$', name: 'US Dollar' },
    { key: 'eur', symbol: 'EUR', name: 'Euro' },
  ];

  return {
    store: useSettingsStore(),
    walletStore: walletStoreState,
  };
};

describe('settings dialogs (BVT)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    walletStoreState.currency = 'usd' as Currency;
    walletStoreState.currencies = [];
  });

  it('selects a language and persists via settings store', async () => {
    const { store } = makeSettingsStore();
    store.setSelectLanguageDialogVisibility(true);

    const wrapper = shallowMount(SelectLanguageDialog, {
      global: {
        stubs: {
          DialogBase: defineComponent({
            name: 'DialogBase',
            props: ['blurOverlay'],
            template: '<div><slot /><slot name="title" /></div>',
          }),
          SearchInput: defineComponent({
            name: 'SearchInputStub',
            template: '<input class="search-input-stub" />',
          }),
          SScrollbar: defineComponent({
            name: 'SScrollbar',
            template: '<div><slot /></div>',
          }),
          SRadioGroup: defineComponent({
            name: 'SRadioGroup',
            props: ['modelValue'],
            emits: ['update:modelValue'],
            template: '<div><slot /></div>',
          }),
          SRadio: defineComponent({
            name: 'SRadio',
            props: ['label'],
            emits: ['update:modelValue'],
            template: '<div class="radio" @click="$emit(\'update:modelValue\', label)"><slot /></div>',
          }),
        },
      },
    });

    expect(store.selectLanguageDialogVisibility).toBe(true);
    expect(wrapper.getComponent({ name: 'DialogBase' }).props('blurOverlay')).toBe(false);
    const scrollContainer = wrapper.get('.select-language-scrollbar').element;

    const vm = wrapper.vm as {
      query: string;
      selectedLang: string;
      entries: Array<{ key: string; value: string; name: string }>;
      filteredEntries: Array<{ key: string; value: string; name: string }>;
    };
    expect(vm.entries[0]).toMatchObject({
      key: 'en',
      value: 'English',
      name: 'English (UK)',
    });

    vm.query = 'fr';
    await flushPromises();

    expect(wrapper.get('.select-language-scrollbar').element).toBe(scrollContainer);
    expect(wrapper.get('.select-language-list__item').attributes('size')).toBe('lg');
    expect(vm.filteredEntries).toHaveLength(1);
    expect(vm.filteredEntries[0]).toMatchObject({
      key: 'fr',
      value: 'French',
      name: 'Français',
    });

    await store.setLanguage('ru' as any);
    await flushPromises();

    expect(store.language).toBe('ru');
    expect(store.selectLanguageDialogVisibility).toBe(true);
  });

  it('uses the production dialog class hook and search/filter workflow for language selection', () => {
    expect(selectLanguageDialogSource).toContain('custom-class="select-language-dialog"');
    expect(selectLanguageDialogSource).toContain(
      'const { search, query, searchQuery, handleClearSearch, focusSearchInput } = useSearchInput();'
    );
    expect(selectLanguageDialogSource).toContain(':placeholder="t(\'searchText\')"');
    expect(selectLanguageDialogSource).toContain('const filteredEntries = computed(() => {');
    expect(selectLanguageDialogSource).toContain('.select-language-list {');
    expect(selectLanguageDialogSource).toContain('flex-direction: column;');
    expect(selectLanguageDialogSource).toContain('box-sizing: border-box;');
    expect(selectLanguageDialogSource).toContain('overflow-x: hidden;');
  });

  it('keeps the final language row and its focus indicators clear of the scroll edges', () => {
    const listStyles = selectLanguageDialogSource.match(/\.select-language-list\s*\{([^}]*)\}/)?.[1];
    const rowStyles = selectLanguageDialogSource.match(/\.select-language-list__item\s*\{([\s\S]*?)\n\}/)?.[1];

    expect(selectLanguageDialogSource).toMatch(/\.select-language-scrollbar\.el-scrollbar\s*\{[^}]*flex: 0 1 462px;/);
    expect(listStyles).not.toContain('height:');
    expect(listStyles).toContain('padding: 6px 12px 6px 6px;');
    expect(rowStyles).toContain('--tw-ring-inset: inset;');
    expect(rowStyles).toMatch(/&:focus-visible\s*\{\s*outline-offset: -4px !important;/);
  });

  it('uses the shared search focus helper for currency selection instead of raw autofocus', () => {
    expect(selectCurrencyDialogSource).toContain(
      'const { search, query, handleClearSearch, focusSearchInput } = useSearchInput();'
    );
    expect(selectCurrencyDialogSource).toContain('ref="search"');
    expect(selectCurrencyDialogSource).toContain('void focusSearchInput()');
    expect(selectCurrencyDialogSource).not.toContain('autofocus');
  });

  it('keeps the currency focus ring and keyboard outline inside the row and clear of the scrollbar', () => {
    const rowStyles = selectCurrencyDialogSource.match(/\.select-currency-list__item\s*\{([\s\S]*?)\n\}/)?.[1];

    expect(rowStyles).toContain('--tw-ring-inset: inset;');
    expect(rowStyles).toContain('margin-right: 10px;');
    expect(rowStyles).toContain('flex-shrink: 0;');
    expect(rowStyles).toContain('min-height: 66px;');
    expect(rowStyles).toMatch(/&:focus-visible\s*\{\s*outline-offset: -4px !important;/);
  });

  it('filters and selects a currency', async () => {
    const { store, walletStore } = makeSettingsStore();
    store.setSelectCurrencyDialogVisibility(true);

    const wrapper = shallowMount(SelectCurrencyDialog, {
      global: {
        stubs: {
          DialogBase: defineComponent({
            name: 'DialogBase',
            template: '<div><slot /><slot name="title" /></div>',
          }),
          SScrollbar: defineComponent({
            name: 'SScrollbar',
            template: '<div><slot /></div>',
          }),
          SRadioGroup: defineComponent({
            name: 'SRadioGroup',
            props: ['modelValue'],
            emits: ['update:modelValue'],
            template: '<div><slot /></div>',
          }),
          SRadio: defineComponent({
            name: 'SRadio',
            props: ['label'],
            emits: ['update:modelValue'],
            template: '<div class="radio" @click="$emit(\'update:modelValue\', label)"><slot /></div>',
          }),
          SearchInput: defineComponent({
            name: 'SearchInputStub',
            template: '<input class="search-input-stub" />',
          }),
        },
      },
    });

    const vm = wrapper.vm as { selectedCurrency: string; filteredCurrencies: Array<unknown> };
    expect(vm.filteredCurrencies).toHaveLength(2);

    vm.selectedCurrency = 'eur';
    await flushPromises();

    expect(walletStore.currency).toBe('eur');
    expect(settingsStorageStub.set).toHaveBeenCalledWith('currency', 'eur');
  });

  it('ignores malformed currency entries when filtering on extra narrow mobile flows', async () => {
    const { store, walletStore } = makeSettingsStore();
    store.setSelectCurrencyDialogVisibility(true);
    walletStore.currencies = [
      { key: 'usd', symbol: '$', name: 'US Dollar' },
      { key: 'broken', symbol: undefined as unknown as string, name: undefined as unknown as string },
    ];

    const wrapper = shallowMount(SelectCurrencyDialog, {
      global: {
        stubs: {
          DialogBase: defineComponent({
            name: 'DialogBase',
            template: '<div><slot /><slot name="title" /></div>',
          }),
          SScrollbar: defineComponent({
            name: 'SScrollbar',
            template: '<div><slot /></div>',
          }),
          SRadioGroup: defineComponent({
            name: 'SRadioGroup',
            props: ['modelValue'],
            emits: ['update:modelValue'],
            template: '<div><slot /></div>',
          }),
          SRadio: defineComponent({
            name: 'SRadio',
            props: ['label'],
            emits: ['update:modelValue'],
            template: '<div class="radio" @click="$emit(\'update:modelValue\', label)"><slot /></div>',
          }),
          SearchInput: defineComponent({
            name: 'SearchInputStub',
            template: '<input class="search-input-stub" />',
          }),
        },
      },
    });

    const vm = wrapper.vm as { query: string; filteredCurrencies: Array<{ key: string }> };
    vm.query = 'us';
    await flushPromises();

    expect(vm.filteredCurrencies).toEqual([{ key: 'usd', symbol: '$', name: 'US Dollar' }]);
  });
});
