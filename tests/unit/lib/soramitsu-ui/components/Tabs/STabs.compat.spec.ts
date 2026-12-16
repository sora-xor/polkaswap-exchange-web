import { mount } from '@vue/test-utils';
import { h, inject } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { STab, STabs } from '@/lib/soramitsu-ui/components/Tabs';

vi.mock('@soramitsu-ui/ui/util', () => ({
  forceInject: (key: symbol) => {
    const injected = inject(key, null);

    if (!injected) {
      throw new Error(`Injection of "${String(key)}" failed`);
    }

    return injected;
  },
}));

const createTabsSlots = () => ({
  default: () => [
    h(STab, { name: 'one' }, { default: () => 'One' }),
    h(STab, { name: 'two' }, { default: () => 'Two' }),
  ],
});

describe('STabs compatibility', () => {
  it('moves the rounded highlight across unequal RTL tabs and hides it on a custom value', async () => {
    const frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    const wrapper = mount(STabs, {
      props: { value: 'one', type: 'rounded', allowEmpty: true },
      slots: createTabsSlots(),
    });
    try {
      const nav = wrapper.get('.el-tabs__nav').element;
      const [right, left] = wrapper.findAll('[role="tab"]');
      (right.element as HTMLElement).style.padding = '0 12px';
      vi.spyOn(nav, 'getBoundingClientRect').mockReturnValue(new DOMRect(34, 0, 183, 28));
      vi.spyOn(right.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(135, 0, 82, 28));
      vi.spyOn(left.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(34, 0, 101, 28));
      await wrapper.vm.$nextTick();
      frames.splice(0).forEach((callback) => callback(0));
      await wrapper.vm.$nextTick();
      const bar = wrapper.get<HTMLElement>('.el-tabs__active-bar');
      expect(bar.element.style.width).toBe('82px');
      expect(bar.element.style.transform).toBe('translateX(101px)');
      expect(bar.classes()).toContain('is-ready');

      await wrapper.setProps({ value: 'two' });
      await wrapper.vm.$nextTick();
      expect(bar.classes()).toContain('is-ready');
      expect(bar.element.style.width).toBe('101px');
      expect(bar.element.style.transform).toBe('translateX(0px)');

      await wrapper.setProps({ value: '' });
      expect(bar.classes()).not.toContain('is-ready');
      expect(bar.element.style.width).toBe('0px');
    } finally {
      wrapper.unmount();
      frame.mockRestore();
    }
  });

  it('only skips the first-tab fallback when an empty selection is allowed', async () => {
    const wrapper = mount(STabs, { slots: createTabsSlots() });
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('One');

    await wrapper.setProps({ allowEmpty: true });
    expect(wrapper.find('[aria-selected="true"]').exists()).toBe(false);
    expect(wrapper.get('.el-tabs__active-bar').attributes('style')).toContain('width: 0px');
    await wrapper.setProps({ value: 'two' });
    expect(wrapper.get('[aria-selected="true"]').text()).toBe('Two');
    wrapper.unmount();
  });

  it('supports legacy value prop for the initial active tab', () => {
    const wrapper = mount(STabs, {
      props: {
        value: 'one',
      },
      slots: createTabsSlots(),
    });

    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs[0]?.attributes('aria-selected')).toBe('true');
    expect(tabs[1]?.attributes('aria-selected')).toBe('false');
  });

  it('emits update:modelValue for v-model bindings', async () => {
    const onUpdate = vi.fn();
    const wrapper = mount(STabs, {
      props: {
        modelValue: 'one',
        'onUpdate:modelValue': onUpdate,
      },
      slots: createTabsSlots(),
    });

    await wrapper.findAll('[role="tab"]')[1]?.trigger('click');

    expect(onUpdate).toHaveBeenCalledWith('two');
  });
});
