import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { FPNumber } from '@/lib/substrate/math';
import type { Alert } from '@/lib/soraneo-wallet/src/types/common';

const xor = { symbol: 'XOR', address: 'xor', decimals: 18 };
const reth = { address: 'reth', symbol: 'rETH', decimals: 18 };
const val = { symbol: 'VAL', address: '0xAb', decimals: 0 };
const wallet = reactive({
  whitelistIdsBySymbol: { XOR: 'xor', VAL: '0xAb', RETH: 'reth' },
  fiatPriceObject: {} as Record<string, string>,
});
const settings = reactive({
  alerts: [] as Alert[],
  alertSettingsVisibility: true,
  isBrowserNotificationApiAvailable: true,
  syncBrowserNotificationPermission: () => 'granted',
  addPriceAlert: vi.fn(),
  editPriceAlert: vi.fn(),
});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    xor,
    assetDataByAddress: (address: string) => [xor, val, reth].find((a) => a.address === address),
  }),
}));
vi.mock('@/composables/useNotification', () => ({ useNotification: () => ({ showAppNotification: vi.fn() }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/app/shell/components', async () => ({
  AlertList: (await import('@/components/App/Alerts/AlertList.vue')).default,
  CreateAlert: (await import('@/components/App/Alerts/CreateAlert.vue')).default,
  AlertsSelectToken: {
    name: 'Picker',
    template: '<div />',
    emits: ['select', 'update:visible'],
    props: { visible: Boolean, appendToBody: Boolean },
  },
}));

import Alerts from '@/components/App/Alerts/Alerts.vue';
import CreateAlert from '@/components/App/Alerts/CreateAlert.vue';

/** Keep the parent, list and editor wired together with real events. */
const global = {
  components: { SFloatInput },
  stubs: {
    DialogBase: { template: '<div><slot /></div>' },
    AccountCard: { template: '<div><slot name="description"/><slot /></div>' },
    TokenLogo: true,
    TokenAddress: true,
    TokenSelectButton: { template: '<button class="choose" />' },
    SScrollbar: { template: '<div><slot /></div>' },
    SPopoverPanel: { template: '<div><slot /></div>' },
    SButton: { template: '<button><slot /></button>' },
    STab: true,
    STabs: { name: 'STabs', props: ['modelValue'], template: '<div class="tab">{{ modelValue }}</div>' },
    SSwitch: true,
    SDivider: true,
    SIcon: true,
    STooltip: true,
  },
  directives: { button: () => undefined },
};

describe('wallet price alert controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settings.alerts = [];
    wallet.fiatPriceObject = {};
  });

  it('saves the selected asset and the correct direction for the first entered threshold', async () => {
    wallet.fiatPriceObject = { xor: new FPNumber('3').toCodecString(), '0xab': new FPNumber('1').toCodecString() };
    const wrapper = mount(Alerts, { global });
    await wrapper.get('.el-dialog__close').trigger('click');
    await wrapper.get('.choose').trigger('click');
    const picker = wrapper.findComponent({ name: 'Picker' });
    expect(picker.props('visible')).toBe(true);
    picker.vm.$emit('select', val);
    await flushPromises();
    await wrapper.get('input').setValue('1.5');
    await wrapper.get('.setup-price-alert__btn').trigger('click');
    expect(settings.addPriceAlert).toHaveBeenCalledWith({
      token: 'VAL',
      price: '1.5',
      type: 'raise',
      once: true,
      wasNotified: false,
    });
    await wrapper.get('.el-dialog__close').trigger('click');
    expect(wrapper.get('.price-input-inner').text()).toContain('XOR');
  });

  it('opens the picker above the editor and preserves input when dismissed', async () => {
    const wrapper = mount(Alerts, { global });
    await wrapper.get('.el-dialog__close').trigger('click');
    await wrapper.get('input').setValue('1.25');
    expect(wrapper.findComponent({ name: 'Picker' }).exists()).toBe(false);
    await wrapper.get('.choose').trigger('click');
    const picker = wrapper.getComponent({ name: 'Picker' });
    expect(picker.props('appendToBody')).toBe(true);
    picker.vm.$emit('update:visible', false);
    await flushPromises();
    expect(wrapper.findComponent({ name: 'Picker' }).exists()).toBe(false);
    expect(wrapper.get('input').element.value).toBe('1.25');
  });

  it('does not treat the absence of a price as a zero or an already-triggered threshold', async () => {
    settings.alerts = [{ token: 'XOR', price: '1', type: 'drop', once: true }];
    const wrapper = mount(Alerts, { global });
    expect(wrapper.get('.current-price').text()).toContain('—');
    expect(wrapper.get('.current-price').text()).not.toContain('$0');
    wallet.fiatPriceObject = { xor: '0' };
    await flushPromises();
    expect(wrapper.get('.current-price').text()).toContain('$0');
    wallet.fiatPriceObject = {};
    await wrapper.get('.el-dialog__close').trigger('click');
    await wrapper.get('input').setValue('1');
    expect(wrapper.find('.delta-percent').exists()).toBe(false);
    await wrapper.get('.setup-price-alert__btn').trigger('click');
    expect(settings.addPriceAlert).toHaveBeenCalledWith(expect.objectContaining({ wasNotified: false }));
  });

  it('compares the original quote without parsing localized display text', async () => {
    const original = { ...FPNumber.DELIMITERS_CONFIG };
    FPNumber.DELIMITERS_CONFIG.decimal = ',';
    FPNumber.DELIMITERS_CONFIG.thousand = '.';
    try {
      wallet.fiatPriceObject = { xor: new FPNumber('1.5').toCodecString() };
      settings.alerts = [{ token: 'XOR', price: '2', type: 'raise', once: false }];
      const wrapper = mount(CreateAlert, {
        global,
        props: {
          alertToEdit: { token: 'XOR', price: '2', type: 'raise', position: 0, once: false },
        },
      });
      await flushPromises();
      await wrapper.get('.setup-price-alert__btn').trigger('click');
      expect(settings.editPriceAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          alert: expect.objectContaining({ type: 'raise', wasNotified: false }),
        })
      );
    } finally {
      Object.assign(FPNumber.DELIMITERS_CONFIG, original);
    }
  });

  it('keeps the comma decimal in the real price input on blur and preserves a manual direction', async () => {
    const original = { ...FPNumber.DELIMITERS_CONFIG };
    Object.assign(FPNumber.DELIMITERS_CONFIG, { decimal: ',', thousand: '.' });
    try {
      wallet.fiatPriceObject = { xor: new FPNumber('2').toCodecString() };
      const wrapper = mount(CreateAlert, { global, props: { alertToEdit: null } });
      wrapper.findAllComponents({ name: 'STabs' })[0].vm.$emit('update:modelValue', 'raise');
      const input = wrapper.get('input');
      await input.trigger('focus');
      await input.setValue('1,25');
      await input.trigger('blur');
      await wrapper.get('.setup-price-alert__btn').trigger('click');
      expect(settings.addPriceAlert).toHaveBeenCalledWith(
        expect.objectContaining({ price: '1.25', type: 'raise', wasNotified: true })
      );
    } finally {
      Object.assign(FPNumber.DELIMITERS_CONFIG, original);
    }
  });

  it('uses the mixed-case symbol when editing and displays the smallest nonzero USD quote', async () => {
    settings.alerts = [{ token: 'rETH', price: '1', type: 'raise', once: false }];
    wallet.fiatPriceObject = { reth: '1' };
    const wrapper = mount(Alerts, { global });
    expect(wrapper.get('.current-price').text()).toContain('$0.000000000000000001');
    await wrapper.get('.settings-alert-option').trigger('click');
    expect(wrapper.get('.price-input-inner').text()).toContain('rETH');
    expect(wrapper.get('.price-input-inner-ratio').text()).toContain('$0.000000000000000001');
  });

  it('edits the same alert after an earlier one-time alert fires', async () => {
    settings.alerts = [
      { token: 'XOR', price: '1', type: 'drop', once: true },
      { token: 'VAL', price: '2', type: 'raise', once: false },
      { token: 'XOR', price: '4', type: 'raise', once: true },
    ];
    const wrapper = mount(Alerts, { global });
    await wrapper.findAll('.settings-alert-option')[2].trigger('click');
    await wrapper.get('input').setValue('3');
    settings.alerts = settings.alerts.slice(1);
    await wrapper.get('.setup-price-alert__btn').trigger('click');
    expect(settings.editPriceAlert).toHaveBeenCalledWith({
      position: 0,
      alert: expect.objectContaining({ token: 'VAL', price: '3' }),
    });
  });

  it('rejects a negative threshold before saving', async () => {
    const wrapper = mount(CreateAlert, { global, props: { alertToEdit: null } });
    await wrapper.get('input').setValue('-1');
    expect(wrapper.get('.setup-price-alert__btn').attributes('disabled')).toBeDefined();
    expect(settings.addPriceAlert).not.toHaveBeenCalled();
  });
});
