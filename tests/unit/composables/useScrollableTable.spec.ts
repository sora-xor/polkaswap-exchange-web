import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { useScrollableTable } from '@/composables/useScrollableTable';

const createHarness = () => {
  const items = ref([{ id: 'first' }]);
  let api!: ReturnType<typeof useScrollableTable>;

  const Harness = defineComponent({
    setup() {
      api = useScrollableTable({ tableItems: items });
      return () => null;
    },
  });

  const wrapper = mount(Harness);

  const attachTable = () => {
    const bodyWrapper = document.createElement('div');
    const headerWrapper = document.createElement('div');
    const table = { $refs: { bodyWrapper, headerWrapper }, scrollPosition: '' };
    api.tableRef.value = { $refs: { table } };
    return { table, bodyWrapper, headerWrapper };
  };

  return { api, items, wrapper, attachTable };
};

describe('useScrollableTable', () => {
  it('synchronizes table header scroll position from the body wrapper', () => {
    const { api, wrapper, attachTable } = createHarness();
    const { table, bodyWrapper, headerWrapper } = attachTable();
    const addEventListenerSpy = vi.spyOn(bodyWrapper, 'addEventListener');

    bodyWrapper.scrollLeft = 25;
    api.initScrollbarSync();

    expect(addEventListenerSpy).toHaveBeenCalledWith('scroll', expect.any(Function), { passive: true });
    expect(headerWrapper.scrollLeft).toBe(25);
    expect(table.scrollPosition).toBe('right');

    bodyWrapper.scrollLeft = 0;
    bodyWrapper.dispatchEvent(new Event('scroll'));

    expect(headerWrapper.scrollLeft).toBe(0);
    expect(table.scrollPosition).toBe('left');

    wrapper.unmount();
  });

  it('tears down the previous body listener before reinitializing', () => {
    const { api, wrapper, attachTable } = createHarness();
    const original = attachTable();
    api.initScrollbarSync();

    const replacement = attachTable();
    api.initScrollbarSync();
    original.bodyWrapper.scrollLeft = 20;
    original.bodyWrapper.dispatchEvent(new Event('scroll'));
    expect(original.headerWrapper.scrollLeft).toBe(0);

    replacement.bodyWrapper.scrollLeft = 35;
    replacement.bodyWrapper.dispatchEvent(new Event('scroll'));
    expect(replacement.headerWrapper.scrollLeft).toBe(35);
    wrapper.unmount();
  });

  it('binds the newly rendered wrappers after table items change', async () => {
    const { items, wrapper, attachTable } = createHarness();
    attachTable();
    await nextTick();

    items.value = [{ id: 'next' }];
    const { bodyWrapper, headerWrapper } = attachTable();
    bodyWrapper.scrollLeft = 10;
    expect(headerWrapper.scrollLeft).toBe(0);
    await nextTick();
    await nextTick();
    expect(headerWrapper.scrollLeft).toBe(10);
    wrapper.unmount();
  });

  it('cannot reattach a queued listener after the table unmounts', async () => {
    const { api, wrapper, attachTable } = createHarness();
    const { bodyWrapper, headerWrapper } = attachTable();
    api.initScrollbarSync();
    wrapper.unmount();
    await nextTick();
    bodyWrapper.scrollLeft = 15;
    bodyWrapper.dispatchEvent(new Event('scroll'));
    expect(headerWrapper.scrollLeft).toBe(0);
  });

  it('does nothing when table wrapper refs are unavailable', () => {
    const { api, wrapper } = createHarness();

    api.tableRef.value = { $refs: { table: { $refs: {}, scrollPosition: '' } } };

    expect(() => api.initScrollbarSync()).not.toThrow();

    wrapper.unmount();
  });
});
