import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SelectCurrencyDialog from '@/components/App/Settings/Currency/SelectCurrencyDialog.vue';
import selectCurrencyDialogSource from '@/components/App/Settings/Currency/SelectCurrencyDialog.vue?raw';
import SelectLanguageDialog from '@/components/App/Settings/Language/SelectLanguageDialog.vue';
import selectLanguageDialogSource from '@/components/App/Settings/Language/SelectLanguageDialog.vue?raw';
import { useSettingsStore } from '@/stores/settings';
import { settingsStorage } from '@/utils/storage';

const wallet = vi.hoisted(() => ({
  currency: 'usd',
  currencies: [] as Array<{ key: string; symbol?: string; name?: string }>,
  setFiatCurrency: vi.fn((currency: string) => {
    wallet.currency = currency;
  }),
}));

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/lang', () => ({
  getLocale: () => 'en',
  getSupportedLocale: (value: string) => value,
  setDayJsLocale: vi.fn(),
  setI18nLocale: vi.fn(),
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => (key === 'languages.de' ? 'Translated German' : key) }),
}));
vi.mock('@/utils/documentTitle', () => ({ updateDocumentTitle: vi.fn() }));
vi.mock('@/utils/fp-locale', () => ({ updateFpNumberLocale: vi.fn() }));
vi.mock('@/utils/staticAssets', () => ({
  resolveStaticAssetUrl: (value: string) => value,
  resolveVersionedStaticAssetUrl: (value: string) => value,
}));

const focus = vi.fn();
const stubs = {
  DialogBase: {
    name: 'DialogBase',
    props: ['blurOverlay', 'customClass', 'visible'],
    emits: ['update:visible'],
    template: '<div><slot /></div>',
  },
  SearchInput: {
    name: 'SearchInput',
    props: ['modelValue'],
    emits: ['update:modelValue', 'clear'],
    methods: { focus },
    template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
  },
  SScrollbar: { template: '<div><slot /></div>' },
  SRadioGroup: {
    name: 'SRadioGroup',
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<div><slot /></div>',
  },
  SRadio: { template: '<div class="radio"><slot /></div>' },
};

describe('settings selectors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    wallet.currency = 'usd';
    wallet.currencies = [
      { key: 'usd', symbol: '$', name: 'US Dollar' },
      { key: 'eur', symbol: '€', name: 'Euro' },
    ];
  });

  it('filters translated and fallback names, keeps the scrollbar and persists a language change', async () => {
    const store = useSettingsStore();
    store.setSelectLanguageDialogVisibility(true);
    const wrapper = mount(SelectLanguageDialog, { global: { stubs } });
    const dialog = wrapper.getComponent({ name: 'DialogBase' });
    expect(dialog.props('blurOverlay')).toBe(false);
    expect(dialog.props('customClass')).toBe('select-language-dialog');
    expect(wrapper.get('.select-language-item__value').text()).toBe('English');
    expect(wrapper.get('.select-language-item__name').text()).toBe('English (UK)');

    const scrollContainer = wrapper.get('.select-language-scrollbar').element;
    const search = wrapper.get('input');
    expect(search.attributes('placeholder')).toBe('searchText');
    await search.setValue('Translated');
    expect(wrapper.get('.select-language-item__name').text()).toBe('Translated German');
    await search.setValue('  FR  ');
    expect(wrapper.get('.select-language-scrollbar').element).toBe(scrollContainer);
    expect(wrapper.findAll('.select-language-list__item')).toHaveLength(1);
    expect(wrapper.get('.select-language-list__item').attributes('size')).toBe('lg');
    expect(wrapper.get('.select-language-item__value').text()).toBe('French');
    expect(wrapper.get('.select-language-item__name').text()).toBe('Français');

    wrapper.getComponent({ name: 'SRadioGroup' }).vm.$emit('update:modelValue', 'fr');
    await flushPromises();
    expect(store.language).toBe('fr');
    expect(settingsStorage.get('language')).toBe('fr');
    expect(store.selectLanguageDialogVisibility).toBe(true);
  });

  it('focuses search and reveals the current language on open, then clears search on close', async () => {
    const store = useSettingsStore();
    const wrapper = mount(SelectLanguageDialog, { global: { stubs } });
    const scroll = vi.fn();
    wrapper.get('.select-language-item').element.scrollIntoView = scroll;
    store.setSelectLanguageDialogVisibility(true);
    await flushPromises();
    expect(focus).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth', block: 'nearest' });

    const search = wrapper.get('input');
    await search.setValue('fr');
    wrapper.getComponent({ name: 'DialogBase' }).vm.$emit('update:visible', false);
    await flushPromises();
    expect(store.selectLanguageDialogVisibility).toBe(false);
    expect(search.element.value).toBe('');
  });

  it('focuses and reveals the saved currency on a dialog open event', async () => {
    const wrapper = mount(SelectCurrencyDialog, { global: { stubs } });
    const scroll = vi.fn();
    wrapper.get('.select-currency-item').element.scrollIntoView = scroll;
    expect(wrapper.get('input').attributes('autofocus')).toBeUndefined();
    wrapper.getComponent({ name: 'DialogBase' }).vm.$emit('update:visible', true);
    await flushPromises();
    expect(useSettingsStore().selectCurrencyDialogVisibility).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ behavior: 'smooth' });
  });

  it('filters incomplete currency rows by symbol and code, clears the search and forwards the choice', async () => {
    wallet.currencies.push({ key: 'broken' });
    useSettingsStore().setSelectCurrencyDialogVisibility(true);
    const wrapper = mount(SelectCurrencyDialog, { global: { stubs } });
    const search = wrapper.get('input');
    await search.setValue('  UsD  ');
    expect(wrapper.findAll('.select-currency-item')).toHaveLength(1);
    expect(wrapper.get('.select-currency-item__value').text()).toBe('US Dollar');
    await search.setValue('€');
    expect(wrapper.get('.select-currency-item__value').text()).toBe('Euro');
    wrapper.getComponent({ name: 'SearchInput' }).vm.$emit('clear');
    await flushPromises();
    expect(wrapper.findAll('.select-currency-item')).toHaveLength(3);
    wrapper.getComponent({ name: 'SRadioGroup' }).vm.$emit('update:modelValue', 'eur');
    expect(wallet.setFiatCurrency).toHaveBeenCalledExactlyOnceWith('eur');
    expect(wallet.currency).toBe('eur');
  });

  it('keeps the search field fixed and the language list within the dialog width', () => {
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

  it('keeps the currency focus ring and keyboard outline inside the row and clear of the scrollbar', () => {
    const rowStyles = selectCurrencyDialogSource.match(/\.select-currency-list__item\s*\{([\s\S]*?)\n\}/)?.[1];

    expect(rowStyles).toContain('--tw-ring-inset: inset;');
    expect(rowStyles).toContain('margin-right: 10px;');
    expect(rowStyles).toContain('flex-shrink: 0;');
    expect(rowStyles).toContain('min-height: 66px;');
    expect(rowStyles).toMatch(/&:focus-visible\s*\{\s*outline-offset: -4px !important;/);
  });
});
