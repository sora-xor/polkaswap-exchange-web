import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import slippageToleranceSource from '@/components/shared/Settings/SlippageTolerance.vue?raw';

const setSlippageMock = vi.hoisted(() => vi.fn());
const setDeadlineMock = vi.hoisted(() => vi.fn());

const storeState = reactive({
  settings: {
    language: 'en',
    slippageTolerance: '0.5',
    transactionDeadline: 20,
  },
});

const infoLineComponentStub = vi.hoisted(() => ({
  name: 'InfoLineStub',
  props: ['label', 'labelTooltip', 'value'],
  template: '<div class="info-line-stub"><slot /></div>',
}));

vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: infoLineComponentStub,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    get language() {
      return storeState.settings.language;
    },
    get slippageTolerance() {
      return storeState.settings.slippageTolerance;
    },
    get transactionDeadline() {
      return storeState.settings.transactionDeadline;
    },
    setSlippageTolerance: setSlippageMock,
    setTransactionDeadline: setDeadlineMock,
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

import SlippageTolerance from '@/components/shared/Settings/SlippageTolerance.vue';
import SettingsTabs from '@/components/shared/Settings/Tabs.vue';
import SFloatInput from '@/lib/soramitsu-ui/components/Input/SFloatInput.vue';
import { STab, STabs } from '@/lib/soramitsu-ui/components/Tabs';

const CollapseStub = {
  name: 'SCollapseStub',
  emits: ['change'],
  template: '<div class="collapse-stub"><slot /></div>',
};

const CollapseItemStub = {
  name: 'SCollapseItemStub',
  template: '<div class="collapse-item-stub"><slot /><slot name="title" /></div>',
};

const IconStub = {
  name: 'SIconStub',
  template: '<i class="s-icon-stub"></i>',
};

describe('SlippageTolerance', () => {
  beforeEach(() => {
    storeState.settings.language = 'en';
    storeState.settings.slippageTolerance = '0.5';
    storeState.settings.transactionDeadline = 20;

    setSlippageMock.mockReset();
    setDeadlineMock.mockReset();

    setSlippageMock.mockImplementation((value: string) => {
      storeState.settings.slippageTolerance = value;
    });
    setDeadlineMock.mockImplementation((value: number) => {
      storeState.settings.transactionDeadline = value;
    });
  });

  afterEach(() => {
    storeState.settings.slippageTolerance = '0.5';
    storeState.settings.transactionDeadline = 20;
  });

  const mountComponent = () =>
    mount(SlippageTolerance, {
      global: {
        components: { SFloatInput, STab, STabs },
        stubs: {
          InfoLine: infoLineComponentStub,
          's-collapse': CollapseStub,
          's-collapse-item': CollapseItemStub,
          's-icon': IconStub,
        },
      },
    });

  it('names the custom slippage input and requests a decimal keyboard', () => {
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('aria-label')).toContain('dexSettings.slippageTolerance');
    expect(input.attributes('inputmode')).toBe('decimal');
    wrapper.unmount();
  });

  it.each(['0.1', '0.5', '1'])('shows the range without editing the %s%% preset on focus or blur', async (value) => {
    storeState.settings.slippageTolerance = value;
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('placeholder')).toBe('0.01–10%');
    expect(input.element.value).toBe('');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe(`${value}%`);

    await input.trigger('focus');
    expect(input.element.value).toBe('');
    await input.trigger('blur');
    expect(setSlippageMock).not.toHaveBeenCalled();
    expect(storeState.settings.slippageTolerance).toBe(value);
    wrapper.unmount();
  });

  it('localizes the range, presets and entered percentage without changing the stored decimal', async () => {
    storeState.settings.language = 'de';
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    expect(input.attributes('placeholder')).toBe('0,01–10%');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('0,5%');
    await input.trigger('focus');
    await input.setValue('1,25');
    await input.trigger('blur');
    expect(input.element.value).toBe('1,25%');
    expect(storeState.settings.slippageTolerance).toBe('1.25');

    storeState.settings.language = 'en';
    await nextTick();
    expect(input.element.value).toBe('1.25%');
    expect(input.attributes('placeholder')).toBe('0.01–10%');
    expect(storeState.settings.slippageTolerance).toBe('1.25');
    wrapper.unmount();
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
    expect(storeState.settings.slippageTolerance).toBe('1.25');
    expect(wrapper.find('[aria-selected="true"]').exists()).toBe(false);

    await input.trigger('focus');
    expect(input.element.value).toBe('1.25');
    await input.trigger('blur');
    await wrapper.findAll('[role="tab"]')[2].trigger('click');
    expect(setSlippageMock).toHaveBeenLastCalledWith('1');
    expect(input.element.value).toBe('');
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('1%');
    wrapper.unmount();
  });

  it('normalizes custom input below minimum on blur', async () => {
    storeState.settings.slippageTolerance = '0.02';
    const wrapper = mountComponent();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('0.00');
    expect(storeState.settings.slippageTolerance).toBe('0.00');
    await input.trigger('blur');
    expect(storeState.settings.slippageTolerance).toBe('0.01');
    expect(input.element.value).toBe('0.01%');
    wrapper.unmount();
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
