import { mount } from '@vue/test-utils';
import { assert, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import ResponsiveTabs from '@/components/shared/ResponsiveTabs.vue';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import SDropdownItem from '@/lib/soramitsu-ui/components/Select/SDropdownItem.vue';

const TabsStub = {
  name: 'STabsStub',
  props: ['value'],
  emits: ['update:modelValue'],
  template: '<div class="tabs-stub" @click="$emit(\'update:modelValue\', value)"><slot /></div>',
};

const TabStub = {
  name: 'STabStub',
  props: ['name', 'label', 'disabled'],
  template: '<div class="tab-stub" :data-name="name">{{ label }}<slot /></div>',
};

describe('ResponsiveTabs', () => {
  const sampleTabs = [
    { name: 'overview', label: 'Overview' },
    { name: 'details', label: 'Details' },
  ];

  const mountComponent = (props?: Record<string, unknown>) =>
    mount(ResponsiveTabs, {
      props: {
        modelValue: 'overview',
        tabs: sampleTabs,
        ...props,
      },
      global: {
        components: { SDropdown, SDropdownItem },
        stubs: {
          's-popover-panel': false,
          's-tabs': TabsStub,
          's-tab': TabStub,
        },
      },
    });

  it('keeps the menu open while crossing the gap from the trigger to another tab', async () => {
    const wrapper = mountComponent({ isHeader: true, isMobile: true });
    vi.useFakeTimers();
    try {
      const trigger = wrapper.get('.s-dropdown');
      await trigger.trigger('mouseenter');
      await vi.advanceTimersByTimeAsync(0);
      await trigger.trigger('click');
      const menu = document.querySelector('.responsive-tabs__dropdown-menu');
      assert.isNotNull(menu);

      await trigger.trigger('mouseleave');
      await vi.advanceTimersByTimeAsync(500);
      expect(menu.isConnected).toBe(true);

      const item = menu.querySelectorAll<HTMLElement>('[role="menuitem"]')[1];
      expect(item.textContent).toContain('Details');
      item.click();
      await nextTick();
      expect(wrapper.emitted('update:modelValue')).toEqual([['details']]);
      expect(menu.isConnected).toBe(false);

      await wrapper.setProps({ modelValue: 'details' });
      expect(trigger.text()).toContain('Details');
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens without a hover event and dismisses on Escape without changing tabs', async () => {
    const wrapper = mountComponent();
    await wrapper.get('.s-dropdown').trigger('click');
    expect(document.querySelector('.responsive-tabs__dropdown-menu')).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.querySelector('.responsive-tabs__dropdown-menu')).toBeNull();
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('does not open a disabled dropdown', async () => {
    const wrapper = mountComponent({ disabled: true });
    await wrapper.get('.s-dropdown').trigger('click');
    expect(document.querySelector('.responsive-tabs__dropdown-menu')).toBeNull();
  });

  it('renders tabs when not mobile and updates value', async () => {
    const wrapper = mountComponent({ isMobile: false });

    expect(wrapper.find('.tabs-stub').exists()).toBe(true);
    const tabs = wrapper.findAll('.tab-stub');
    expect(tabs).toHaveLength(2);
    expect(wrapper.text()).toContain('Overview');

    wrapper.findComponent(TabsStub).vm.$emit('update:modelValue', 'overview');
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toBe('overview');
  });

  it('reacts to isMobile prop changes after mount', async () => {
    const wrapper = mountComponent({ isMobile: true });

    expect(wrapper.find('.s-dropdown').exists()).toBe(true);
    expect(wrapper.find('.tabs-stub').exists()).toBe(false);

    await wrapper.setProps({ isMobile: false });
    expect(wrapper.find('.s-dropdown').exists()).toBe(false);
    expect(wrapper.find('.tabs-stub').exists()).toBe(true);

    await wrapper.setProps({ isMobile: true });
    expect(wrapper.find('.s-dropdown').exists()).toBe(true);
    expect(wrapper.find('.tabs-stub').exists()).toBe(false);
  });
});
