import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import SelectCurrencyDialog from '@/components/App/Settings/Currency/SelectCurrencyDialog.vue';
import { SRadio, SRadioGroup } from '@/lib/soramitsu-ui/components/Radio';
import FormattedAmount from '@/lib/soraneo-wallet/src/components/FormattedAmount.vue';
import { getCurrenciesState } from '@/lib/soraneo-wallet/src/consts/currencies';
import { settingsStorage } from '@/lib/soraneo-wallet/src/util/storage';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';

// Vitest aliases the UI subpaths to a shared stub. Keep the radio group's real model.
vi.mock('@soramitsu-ui/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  ...(await import('@/lib/soramitsu-ui/composables/passive-model')),
  ...(await import('@/lib/soramitsu-ui/composables/prop-type-filter')),
}));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/soraneo-wallet/src/services/currency', () => ({
  CurrencyExchangeRateService: {
    createExchangeRatesSubscription: (onRates: (rates: Record<string, number>) => void) => {
      onRates({ dai: 1, usd: 1.01, jpy: 150, vnd: 25000 });
      return vi.fn();
    },
  },
}));

/** Exercise the production radio group and currency list without the modal shell. */
function mountCurrencyPicker() {
  useSettingsStore().setSelectCurrencyDialogVisibility(true);
  return mount(SelectCurrencyDialog, {
    global: {
      components: { SRadioGroup, SRadio },
      stubs: {
        DialogBase: { template: '<div><slot /></div>' },
        SScrollbar: { template: '<div><slot /></div>' },
        SearchInput: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
        },
      },
    },
  });
}

describe('display currency selection', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('gives every radio a distinct lowercase rate key', () => {
    const keys = getCurrenciesState(true).map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z]{3}$/);
  });

  it('keeps the selected dot on the saved currency when filtering and clearing the list', async () => {
    settingsStorage.set('currency', 'vnd');
    await useWalletStore().subscribeOnExchangeRatesApi();
    const picker = mountCurrencyPicker();
    const search = picker.get('input');

    expect(picker.get('[aria-checked="true"]').text()).toContain('Vietnamese dong');
    await search.setValue('USD');
    expect(picker.get('[role="radio"]').text()).toContain('US Dollar');
    expect(picker.findAll('.s-radio-atom_checked')).toHaveLength(0);
    expect(picker.findAll('[aria-checked="true"]')).toHaveLength(0);

    await search.setValue('');
    expect(picker.findAll('.s-radio-atom_checked')).toHaveLength(1);
    expect(picker.get('[aria-checked="true"]:has(.s-radio-atom_checked)').text()).toContain('Vietnamese dong');
  });

  it('moves the dot to Dai when the wallet resets the display currency', async () => {
    settingsStorage.set('currency', 'XOR');
    const wallet = useWalletStore();
    await wallet.subscribeOnExchangeRatesApi();
    const picker = mountCurrencyPicker();
    expect(picker.get('[aria-checked="true"]').text()).toContain('SORA');

    wallet.setFiatCurrency();
    await nextTick();

    expect(picker.findAll('[aria-checked="true"]')).toHaveLength(1);
    expect(picker.findAll('.s-radio-atom_checked')).toHaveLength(1);
    expect(picker.get('[aria-checked="true"]:has(.s-radio-atom_checked)').text()).toContain('Dai');
    expect(settingsStorage.get('currency')).toBe('dai');
  });

  it('selects one currency, persists it and converts a mounted fiat balance on each click', async () => {
    const wallet = useWalletStore();
    await wallet.subscribeOnExchangeRatesApi();
    wallet.accountState.fiatPriceObject = { [XOR.address]: '2000000000000000000' };
    const settings = useSettingsStore();
    const balance = mount(FormattedAmount, { props: { isFiatValue: true, value: '2' } });
    const picker = mountCurrencyPicker();

    expect(picker.get('[aria-checked="true"]').text()).toContain('Dai');
    expect(balance.text()).toBe('$2.00');
    for (const [name, key, symbol, amount] of [
      ['Vietnamese dong', 'vnd', '₫', '50,000.00'],
      ['Japanese Yen', 'jpy', '¥', '300.00'],
      ['SORA', 'xor', 'XOR', '1.00'],
      ['US Dollar', 'usd', '$', '2.02'],
    ]) {
      const row = picker.findAll('[role="radio"]').find((radio) => radio.text().includes(name));
      expect(row).toBeDefined();
      await row!.trigger('click');
      expect(picker.findAll('[aria-checked="true"]')).toHaveLength(1);
      expect(picker.findAll('.s-radio-atom_checked')).toHaveLength(1);
      expect(row!.find('.s-radio-atom_checked').exists()).toBe(true);
      expect(row!.attributes('aria-checked')).toBe('true');
      expect(settings.currency).toBe(key);
      expect(settingsStorage.get('currency')).toBe(key);
      expect(wallet.currencySymbol).toBe(symbol);
      expect(balance.text()).toBe(symbol + amount);
    }
  });
});
