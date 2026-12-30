import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import CustomiseWidget from '@/components/shared/Widget/Customise.vue';
import SButton from '@/lib/soramitsu-ui/components/Button/SButton.vue';
import SSwitch from '@/lib/soramitsu-ui/components/Switch/SSwitch.vue';

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

/** Exercise the real button and switch while rendering the popover content inline. */
function mountPreferences(compact = false) {
  return mount(CustomiseWidget, {
    props: {
      compact,
      modelValue: true,
      widgets: { chart: true },
      options: { lines: false, compact: true },
      labels: { chart: 'Chart', lines: 'Lines' },
      'onUpdate:widgets': vi.fn(),
      'onUpdate:options': vi.fn(),
    },
    slots: { default: '<button class="reset">Reset</button>' },
    global: {
      stubs: {
        BaseWidget: { template: '<div class="base-widget-stub"><slot name="filters" /></div>' },
        's-popover-panel': { template: '<div><slot name="reference" /><slot /></div>' },
        's-button': SButton,
        's-divider': true,
        's-switch': SSwitch,
      },
    },
  });
}

describe('CustomiseWidget', () => {
  it('renders the same preferences in compact mode without a separate widget card', async () => {
    const wrapper = mountPreferences(true);
    expect(wrapper.find('.base-widget-stub').exists()).toBe(false);
    const trigger = wrapper.get('button.customise-button');
    expect(trigger.attributes('aria-label')).toBe('customisePageText');
    expect(trigger.attributes('title')).toBe('customisePageText');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(trigger.find('.s-button__icon').exists()).toBe(true);
    expect(trigger.text()).toBe('');
    await wrapper.setProps({ modelValue: false });
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('.reset').exists()).toBe(true);
    await wrapper.get('.customise-option__label').trigger('click');
    expect(wrapper.emitted('update:widgets')?.[0]?.[0]).toEqual({ chart: false });
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('toggles only the card background and leaves the button to the popover', async () => {
    const wrapper = mountPreferences();
    await wrapper.get('.customise-button').trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    await wrapper.get('.customise-widget-wrapper').trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
  });

  it.each(['[role="switch"]', '.customise-option__label'])(
    'updates one preference per click on %s',
    async (selector) => {
      const wrapper = mountPreferences();
      const [chart, lines] = wrapper.findAll(selector);
      await chart.trigger('click');
      expect(wrapper.emitted('update:widgets')).toEqual([[{ chart: false }]]);
      expect(wrapper.emitted('update:options')).toBeUndefined();
      await lines.trigger('click');
      expect(wrapper.emitted('update:options')).toEqual([[{ lines: true, compact: true }]]);
      expect(wrapper.props('widgets')).toEqual({ chart: true });
    }
  );
});
