import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import slippageToleranceSource from '@/components/shared/Settings/SlippageTolerance.vue?raw';

import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';
import SettingsTabs from '@/components/shared/Settings/Tabs.vue';
import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { STab, STabs } from '@/lib/soramitsu-ui/components/Tabs';

const settings = reactive({
  language: 'en',
  slippageTolerance: '0.5',
  setSlippageTolerance: vi.fn((value: string) => {
    settings.slippageTolerance = value;
  }),
  setTransactionDeadline: vi.fn(),
});
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: { props: ['value'], template: '<div class="info-line-stub">{{ value }}</div>' },
}));

/** Render real tabs and decimal input while keeping the accordion content visible. */
function mountComponent() {
  return mount(SlippageTolerance, {
    global: {
      components: { SFloatInput, STab, STabs },
      stubs: {
        's-collapse': { name: 'SCollapseStub', emits: ['change'], template: '<div><slot /></div>' },
        's-collapse-item': { template: '<div><slot /><slot name="title" /></div>' },
        's-icon': true,
      },
    },
  });
}

describe('SlippageTolerance', () => {
  beforeEach(() => {
    settings.language = 'en';
    settings.slippageTolerance = '0.5';
    settings.setSlippageTolerance.mockClear();
  });
  it('reacts to the collapse event without changing the percentage', async () => {
    const wrapper = mountComponent();
    expect(wrapper.classes()).toContain('is-collapsed');
    wrapper.getComponent({ name: 'SCollapseStub' }).vm.$emit('change');
    await nextTick();
    expect(wrapper.classes()).not.toContain('is-collapsed');
    expect(wrapper.get('.info-line-stub').text()).toBe('0.5%');
    expect(settings.setSlippageTolerance).not.toHaveBeenCalled();
  });

  it.each([
    ['0.01', 'warning', 'warning'],
    ['7', 'frontrun', 'warning'],
    ['10.5', 'error', 'error'],
  ])('shows the expected message and styling for %s', (value, message, style) => {
    settings.slippageTolerance = value;
    const wrapper = mountComponent();
    expect(wrapper.get('.slippage-tolerance_validation').text()).toBe(
      'dexSettings.slippageToleranceValidation.' + message
    );
    expect(wrapper.get('.s-flex').classes()).toContain('slippage-tolerance--' + style);
  });

  it('caps excessive input at ten percent without persisting a percent sign', async () => {
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('10.01');
    await input.trigger('blur');
    expect(settings.slippageTolerance).toBe('10');
    expect(input.element.value).toBe('10%');
  });
  it('names the custom slippage input and requests a decimal keyboard', () => {
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('aria-label')).toContain('dexSettings.slippageTolerance');
    expect(input.attributes('inputmode')).toBe('decimal');
  });

  it.each(['0.1', '0.5', '1'])('shows the range without editing the %s%% preset on focus or blur', async (value) => {
    settings.slippageTolerance = value;
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('placeholder')).toBe('0.01–10%');
    expect(input.element.value).toBe('');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe(`${value}%`);

    await input.trigger('focus');
    expect(input.element.value).toBe('');
    await input.trigger('blur');
    expect(settings.setSlippageTolerance).not.toHaveBeenCalled();
    expect(settings.slippageTolerance).toBe(value);
  });

  it('localizes the range, presets and entered percentage without changing the stored decimal', async () => {
    settings.language = 'de';
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('placeholder')).toBe('0,01–10%');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('0,5%');
    await input.trigger('focus');
    await input.setValue('1,25');
    await input.trigger('blur');
    expect(input.element.value).toBe('1,25%');
    expect(wrapper.get('.info-line-stub').text()).toBe('1,25%');
    expect(settings.slippageTolerance).toBe('1.25');

    settings.language = 'en';
    await nextTick();
    expect(input.element.value).toBe('1.25%');
    expect(input.attributes('placeholder')).toBe('0.01–10%');
    expect(settings.slippageTolerance).toBe('1.25');
  });

  it('keeps partial input visible, then restores the hint when a preset is selected', async () => {
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    const tabs = wrapper.getComponent(SettingsTabs);
    expect(tabs.props('value')).toBe('slippage-0-5');
    expect(tabs.props('tabs').map((tab) => tab.name)).toEqual(['slippage-0-1', 'slippage-0-5', 'slippage-1']);

    await input.trigger('focus');
    await input.setValue('1');
    expect(input.element.value).toBe('1');
    await input.setValue('1.25');
    await input.trigger('blur');
    expect(input.element.value).toBe('1.25%');
    expect(settings.slippageTolerance).toBe('1.25');
    expect(wrapper.find('[aria-selected="true"]').exists()).toBe(false);

    await input.trigger('focus');
    expect(input.element.value).toBe('1.25');
    await input.trigger('blur');
    await wrapper.findAll('[role="tab"]')[2].trigger('click');
    expect(settings.setSlippageTolerance).toHaveBeenLastCalledWith('1');
    expect(input.element.value).toBe('');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('1%');
  });

  it('normalizes custom input below minimum on blur', async () => {
    settings.slippageTolerance = '0.02';
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('0.00');
    expect(settings.slippageTolerance).toBe('0.00');
    await input.trigger('blur');
    expect(settings.slippageTolerance).toBe('0.01');
    expect(input.element.value).toBe('0.01%');
  });

  it('keeps the slippage arrow aligned with the shared collapse icon treatment', () => {
    expect(slippageToleranceSource).toContain('.el-collapse.neumorphic .el-icon-arrow-right {');
    expect(slippageToleranceSource).toContain('background-color: transparent;');
    expect(slippageToleranceSource).toContain('color: var(--s-color-base-content-tertiary) !important;');
    expect(slippageToleranceSource).toContain('box-shadow: none;');
    expect(slippageToleranceSource).not.toContain('box-shadow: var(--s-shadow-element-pressed);');
    expect(slippageToleranceSource).not.toContain('transform: scaleY(-1);');
  });

  it('uses direct settings and wallet UI imports instead of the router lazy registry', () => {
    expect(slippageToleranceSource).not.toContain('lazyComponent(');
    expect(slippageToleranceSource).not.toContain("from '@/router'");
    expect(slippageToleranceSource).toContain("import SettingsTabs from '@/components/shared/Settings/Tabs.vue';");
    expect(slippageToleranceSource).toContain(
      "import WalletInfoLine from '@/lib/soraneo-wallet/src/components/InfoLine.vue';"
    );
  });
});
